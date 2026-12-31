// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { Plugin } from 'vite';
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { authoredSource, projectSource } from './authored-source.js';
import {
  loadConfigFromDisk,
  sourceSyntax,
  detectProjectAdapters,
  type ProjectAdapters,
  DEFAULT_CONFIG,
  buildBridgeScript,
  type TenaoshiConfig,
} from '@tenaoshi/core';
import { TenaoshiServer } from '@tenaoshi/server';
import { stampSource } from './stamp-source.js';
import { isSolidStartPage } from './solid-start.js';
import { injectPageBridge, injectAstroBridge } from './bridge-output.js';

export { buildBridgeScript } from '@tenaoshi/core';

/**
 * `editor: false` skips serving the editor at /__tenaoshi/, for projects that run
 * the tenaoshi command instead.
 */
export function tenaoshiSourceStamping(
  options: {
    editor?: boolean;
    /** Absolute source root shared with the CLI when Nuxt serves a nested srcDir. */
    projectRoot?: string;
    /** Match SolidStart's appRoot when the routes directory moves with it. */
    solidStartAppRoot?: string;
  } = {},
): Plugin {
  let isDev = false;
  let serving = false;
  let tanstackSplitter = false;
  let configReady: Promise<void> = Promise.resolve();
  let rootDir = process.cwd();
  const solidRoot = options.solidStartAppRoot ?? 'src';
  if (!/^[\w-]+(?:\/[\w-]+)*$/.test(solidRoot))
    throw new Error('Tenaoshi solidStartAppRoot must be a relative directory inside the project.');
  let project: ProjectAdapters;
  /** Stops the attached editor once; set while one is running. */
  let stopEditor: (() => Promise<void>) | null = null;
  let tenaoshiConfig: TenaoshiConfig = DEFAULT_CONFIG;
  let bridgeScript: string = buildBridgeScript(
    DEFAULT_CONFIG.sourceAttribute,
    DEFAULT_CONFIG.hoverAttribute,
    DEFAULT_CONFIG.selectedAttribute,
    DEFAULT_CONFIG.snapThresholdPx,
  );

  const stamp = (code: string, file: string, target: 'page' | 'module') => {
    if (serving ? !authoredSource(rootDir, file, code) : !projectSource(rootDir, file)) return null;
    return stampSource(code, file, { rootDir, project, config: tenaoshiConfig }, target);
  };

  return {
    name: 'vite-plugin-tenaoshi-source-stamping',
    enforce: 'pre',
    apply: 'serve',

    // Remove X-Frame-Options so Tenaoshi can embed the app in an iframe.
    // Different ports = different origins; browsers refuse the iframe if this header is set.
    config() {
      return {
        server: {
          headers: {
            'X-Frame-Options': '', // empty = header not sent
            'Content-Security-Policy': '', // Tenaoshi doesn't need CSP on dev server
          },
          // Vite's default CORS policy already admits localhost origins such as the editor on port 7777.
          // `cors: true` would let any website read the project's source from the dev server.
        },
      };
    },

    configResolved(config) {
      isDev = config.command === 'serve';
      rootDir = config.root || process.cwd();
      if (options.projectRoot !== undefined) {
        if (!isAbsolute(options.projectRoot))
          throw new Error('Tenaoshi projectRoot must be absolute.');
        const root = realpathSync(options.projectRoot);
        const local = relative(root, realpathSync(rootDir));
        if (isAbsolute(local) || local.split(sep)[0] === '..')
          throw new Error('Tenaoshi projectRoot must contain the Vite root.');
        rootDir = root;
      }
      project = detectProjectAdapters(rootDir);
      tanstackSplitter = config.plugins?.some(
        (plugin) => plugin.name === 'tanstack-router:code-splitter:compile-virtual-file',
      );
      // Vite must await explicit JSX settings before the first transform.
      try {
        configReady = loadConfigFromDisk(rootDir)
          .then((cfg) => {
            tenaoshiConfig = cfg;
            bridgeScript = buildBridgeScript(
              cfg.sourceAttribute,
              cfg.hoverAttribute,
              cfg.selectedAttribute,
              cfg.snapThresholdPx,
            );
          })
          .catch(() => {
            /* use defaults */
          });
      } catch {
        /* use defaults */
      }
      return configReady;
    },

    configureServer(server) {
      if (!isDev) return;
      serving = true;
      // ── EDITOR AT /__tenaoshi/ ──────────────────────────────────────────────
      // Tenaoshi's server attaches to this dev server: the editor, its assets and
      // its socket share the app's origin, so the preview needs no proxy and
      // Vite's HMR socket works as it does without Tenaoshi.
      if (options.editor !== false && server.httpServer) {
        const httpServer = server.httpServer as import('http').Server;
        let handle: ((req: any, res: any, next: () => void) => void) | null = null;
        const tenaoshi = configReady.then(() => {
          const port = Number(server.config.server.port) || 5173;
          return new TenaoshiServer(port, port, tenaoshiConfig, rootDir);
        });
        tenaoshi
          .then((instance) => instance.attach(httpServer))
          .then((middleware) => {
            handle = middleware;
          })
          .catch((error) =>
            server.config.logger.error(
              `[Tenaoshi] Editor failed to start: ${error?.message ?? error}`,
            ),
          );
        server.middlewares.use((req, res, next) => (handle ? handle(req, res, next) : next()));
        httpServer.once('listening', () => {
          const address = httpServer.address();
          const port =
            address && typeof address === 'object' ? address.port : server.config.server.port;
          // The editor answers on the loopback IP, a different origin than the app on "localhost".
          const host = tenaoshiConfig.remoteAccess
            ? 'localhost'
            : address && typeof address === 'object' && address.address === '::1'
              ? '[::1]'
              : '127.0.0.1';
          const scheme = server.config.server.https ? 'https' : 'http';
          server.config.logger.info(`  [Tenaoshi] Editor: ${scheme}://${host}:${port}/__tenaoshi/`);
        });
        // Vite's server.close() does not always emit 'close' on the HTTP server (for example
        // when it never listened), so closeBundle below stops the editor as well.
        let stopped: Promise<void> | null = null;
        const stop = () =>
          (stopped ??= tenaoshi.then((instance) => instance.stop()).catch(() => {}));
        stopEditor = stop;
        httpServer.once('close', stop);
      }

      // ── IFRAME EMBEDDING FIX ─────────────────────────────────────────────
      // Tenaoshi embeds the user's app in an iframe from a different origin
      // (localhost:7777 vs localhost:5173). Browsers block this by default
      // when the embedded page sends X-Frame-Options: SAMEORIGIN or a
      // Content-Security-Policy with a restrictive frame-ancestors directive.
      // Strip those headers so Tenaoshi can embed the app without connection errors.
      server.middlewares.use((_req, res, next) => {
        const originalSetHeader = res.setHeader.bind(res);
        const originalWriteHead = res.writeHead.bind(res);

        // Intercept setHeader to strip framing-related headers
        res.setHeader = function (name: string, value: any) {
          const lower = name.toLowerCase();
          if (lower === 'x-frame-options') return res; // drop
          if (
            lower === 'content-security-policy' ||
            lower === 'content-security-policy-report-only'
          ) {
            // Strip frame-ancestors directive only, preserve rest of CSP
            if (typeof value === 'string') {
              value = value
                .split(';')
                .map((d: string) => d.trim())
                .filter((d: string) => !d.toLowerCase().startsWith('frame-ancestors'))
                .join('; ');
            }
          }
          return originalSetHeader(name, value);
        } as typeof res.setHeader;

        // Also intercept writeHead (some middleware sets headers there)
        res.writeHead = function (statusCode: number, ...args: any[]) {
          // Remove x-frame-options from the headers object if provided
          if (
            args.length > 0 &&
            typeof args[args.length - 1] === 'object' &&
            args[args.length - 1] !== null
          ) {
            const headers = args[args.length - 1] as Record<string, any>;
            delete headers['x-frame-options'];
            delete headers['X-Frame-Options'];
            if (headers['content-security-policy']) {
              headers['content-security-policy'] = String(headers['content-security-policy'])
                .split(';')
                .map((d: string) => d.trim())
                .filter((d: string) => !d.toLowerCase().startsWith('frame-ancestors'))
                .join('; ');
            }
          }
          return originalWriteHead(statusCode, ...args);
        } as typeof res.writeHead;

        next();
      });
    },

    /** Vite runs this when the dev server closes; stop the editor's watchers with it. */
    async closeBundle() {
      const stop = stopEditor;
      stopEditor = null;
      await stop?.();
    },

    transformIndexHtml: {
      // 'pre' gives the page as it is on disk, so stamped positions match the source file.
      order: 'pre',
      handler(html: string, ctx?: { filename?: string }) {
        if (!isDev || html.includes(bridgeScript)) return html;
        // Stamp before the bridge goes in: the bridge script would move every later line.
        const page = ctx?.filename ? (stamp(html, ctx.filename, 'page')?.code ?? html) : html;
        return injectPageBridge(page, bridgeScript, !project.frameworks.length);
      },
    },

    transform: {
      // 'pre' runs this before other plugins compile the file. Astro's own plugin comes first in
      // the plugin list; without this, the stamper saw compiled JavaScript and wrote wrong positions.
      order: 'pre',
      handler(code: string, id: string, options) {
        if (!isDev || id.includes('\0') || !isAbsolute(id)) return null;
        // Vite cache keys preserve source bytes. Other queries can denote
        // virtual scripts, styles, raw assets or compiled template fragments.
        const [cleanId, query, extra] = id.split('?', 3);
        if (extra !== undefined) return null;
        if (query && !/^(?:t=\d+|v=[\da-f]+)(?:&(?:t=\d+|v=[\da-f]+))*$/i.test(query)) {
          // Both compilers re-read the route before tree shaking. Only stamp
          // the exact on-disk JSX verified by authoredSource in the dev server.
          if (!serving || !project.frameworks.includes('solid')) return null;
          const startPage =
            project.metaFramework === 'solidstart' &&
            isSolidStartPage(rootDir, cleanId, query, solidRoot);
          const splitPage =
            tanstackSplitter &&
            query === 'tsr-split=component' &&
            /\.[jt]sx$/.test(cleanId) &&
            projectSource(rootDir, cleanId)?.startsWith('src/routes/');
          if (!startPage && !splitPage) return null;
        }
        const grammar = sourceSyntax(cleanId);
        if (!grammar || (grammar === 'jsx' && !/\.[jt]sx$/i.test(cleanId))) return null;
        if (grammar === 'astro' && code.includes(bridgeScript)) return { code, map: null };
        const result = stamp(code, cleanId, 'module');
        if (!result) return null;
        const { syntax, projectFile, map } = result;
        let output = result.code;
        if (syntax === 'jsx') {
          if (query === 'tsr-split=component' && result.adapter !== 'solid') return null;
          if (output === code) return null;
          if (!options?.ssr) output += hmrInjection;
        }
        if (syntax === 'astro' && result.page)
          output = injectAstroBridge(output, projectFile, bridgeScript, result.page);
        return { code: output, map };
      },
    },
  };
}

const hmrInjection = `
  if (import.meta.hot && typeof window !== 'undefined' && window !== window.top) {
    const __tenaoshiAfterUpdate = function() {
      if (window.__tenaoshi_refresh_pending__) return;
      window.__tenaoshi_refresh_pending__ = true;
      window.__tenaoshi_hot_update_attempted__ = true;
      var raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function(cb) { setTimeout(cb, 16); };
      raf(function() {
        raf(function() {
          window.__tenaoshi_refresh_pending__ = false;
          if (typeof window.__tenaoshi_update_selection_node__ === 'function') {
            window.__tenaoshi_update_selection_node__();
          }
          if (typeof window.__tenaoshi_refresh_selection__ === 'function') {
            window.__tenaoshi_refresh_selection__();
          }
        });
      });
    };
    import.meta.hot.on('vite:afterUpdate', __tenaoshiAfterUpdate);
    import.meta.hot.dispose(function() {
      import.meta.hot.off('vite:afterUpdate', __tenaoshiAfterUpdate);
    });
  }
  `;
