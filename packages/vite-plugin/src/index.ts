// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { Plugin } from 'vite';
import * as path from 'path';
import {
  loadConfigFromDisk,
  detectProjectMeta,
  DEFAULT_CONFIG,
  buildBridgeScript,
  stampHTMLTemplate as stampTemplate,
  type TenaoshiConfig,
} from '@tenaoshi/core';
import { TenaoshiServer } from '@tenaoshi/server';
import { stampJSX } from './stamp-jsx.js';

function normalizePath(filePath: string, rootDir: string): string {
  const relativePath = path.relative(rootDir, filePath);
  return relativePath.replace(/\\/g, '/');
}

export { buildBridgeScript } from '@tenaoshi/core';

/**
 * `editor: false` skips serving the editor at /__tenaoshi/, for projects that run
 * the tenaoshi command instead.
 */
export function tenaoshiSourceStamping(options: { editor?: boolean } = {}): Plugin {
  let isDev = false;
  let configReady: Promise<unknown> = Promise.resolve();
  let rootDir = process.cwd();
  let stampPages = false;
  /** Stops the attached editor once; set while one is running. */
  let stopEditor: (() => Promise<void>) | null = null;
  let tenaoshiConfig: TenaoshiConfig = DEFAULT_CONFIG;
  let bridgeScript: string = buildBridgeScript(
    DEFAULT_CONFIG.sourceAttribute,
    DEFAULT_CONFIG.hoverAttribute,
    DEFAULT_CONFIG.selectedAttribute,
    DEFAULT_CONFIG.snapThresholdPx,
  );

  const stampHTMLTemplate = (code: string, filepath: string) =>
    stampTemplate(code, filepath, tenaoshiConfig.sourceAttribute, true);

  /**
   * Stamp the authored elements of a page, but not <html>, <head> or <body>. Scripts add
   * elements to those at runtime; with a stamp there, each such element would look like
   * an authored one and the editor could not tell the user that it has no source.
   */
  function stampPage(html: string, filepath: string): string {
    const stamped = stampHTMLTemplate(html, filepath);
    const end = (pattern: RegExp) => {
      const match = pattern.exec(stamped);
      return match ? match.index + match[0].length : 0;
    };
    const scaffold = end(/<body\b[^>]*>/i) || end(/<\/head\s*>/i) || end(/<html\b[^>]*>/i);
    const sourceAttribute = tenaoshiConfig.sourceAttribute.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const stamp = new RegExp(
      ` ${sourceAttribute}="[^"]*:\\d+:\\d+"(?: ${sourceAttribute}-revision="[a-f0-9]{64}")?`,
      'g',
    );
    return stamped.slice(0, scaffold).replace(stamp, '') + stamped.slice(scaffold);
  }

  return {
    name: 'vite-plugin-tenaoshi-source-stamping',
    enforce: 'pre',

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
      // In a project with no UI framework the HTML pages are the source, so their elements get stamps.
      // With a framework, index.html is only a mount point and stays unmapped.
      try {
        stampPages = detectProjectMeta(rootDir).framework === 'unknown';
      } catch {
        stampPages = false;
      }
      // Load tenaoshi.config.ts from the user's project root synchronously.
      // jiti is used under the hood by loadConfigFromDisk — no await needed at plugin init time.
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
    },

    configureServer(server) {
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
        stopEditor = () =>
          (stopped ??= tenaoshi.then((instance) => instance.stop()).catch(() => {}));
        httpServer.once('close', () => {
          stopEditor?.();
        });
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

    /**
     * Inject the development bridge. Layout is persisted in authored source.
     * This runs entirely in the browser with no Node.js imports.
     */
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
        if (!isDev) return html;
        // Stamp before the bridge goes in: the bridge script would move every later line.
        const page =
          stampPages && ctx?.filename
            ? stampPage(html, normalizePath(ctx.filename, rootDir))
            : html;
        // A replacer function inserts the script literally; a replacement string would expand `$'` and `$&`.
        const head = /<head(\s[^>]*)?>/i;
        if (stampPages && !head.test(page)) {
          // A fragment can omit head. Keep the doctype before any injected script.
          return page.replace(
            /^\s*(?:<!doctype\s+html>\s*)?(?:<html(?:\s[^>]*)?>)?/i,
            (prefix) => prefix + '<script>' + bridgeScript + '</script>',
          );
        }
        return page.replace(head, (tag) => `${tag}<script>${bridgeScript}</script>`);
      },
    },

    transform: {
      // 'pre' runs this before other plugins compile the file. Astro's own plugin comes first in
      // the plugin list; without this, the stamper saw compiled JavaScript and wrote wrong positions.
      order: 'pre',
      handler(code: string, id: string) {
        // Only stamp in development mode (command === 'serve')
        if (!isDev) return null;

        const cleanId = id.split('?')[0];
        // Skip Astro virtual script/style modules — these contain extracted
        // TypeScript/CSS, not HTML templates. Stamping them would corrupt
        // TS generics like Omit<T> or NodeListOf<E>.
        if (id.includes('?astro&type=script') || id.includes('?astro&type=style')) {
          return null;
        }
        if (cleanId.includes('node_modules')) {
          return null;
        }

        const isJSX = /\.[jt]sx$/.test(cleanId);
        const isHTML = cleanId.endsWith('.html');
        const isVue = cleanId.endsWith('.vue');
        const isSvelte = cleanId.endsWith('.svelte');
        const isAstro = cleanId.endsWith('.astro');

        if (!isJSX && !isHTML && !isVue && !isSvelte && !isAstro) {
          return null;
        }

        if (isJSX) {
          const result = stampJSX(code, cleanId, tenaoshiConfig.sourceAttribute);

          // Only return the stamped code — bridge is injected via transformIndexHtml
          const hmrInjection = `
  if (import.meta.hot && window !== window.top) {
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
          return {
            code: result.code + hmrInjection,
            map: result.map,
          };
        }

        // For HTML, Vue, Svelte, and Astro templates, stamp them using stampHTMLTemplate
        if (isHTML || isVue || isSvelte || isAstro) {
          const relativePath = normalizePath(cleanId, rootDir);
          let stampedCode = stampHTMLTemplate(code, relativePath);
          // Astro renders its pages itself and never calls transformIndexHtml, so the bridge goes
          // into the page or layout that has the <head>. It is added after stamping: the stamps
          // hold positions in the file on disk. `is:inline` keeps Astro from processing the script.
          if (isAstro) {
            const script = `<script is:inline>${bridgeScript}</script>`;
            const head = /<head(\s[^>]*)?>/;
            if (head.test(stampedCode)) {
              stampedCode = stampedCode.replace(head, (tag) => tag + script);
            } else if (
              relativePath.startsWith('src/pages/') &&
              /^\s*<[a-z][a-z0-9]*(?:\s|>)/.test(code)
            ) {
              // Astro supplies the document shell for a standalone native root.
              // Never prepend markup to frontmatter or inject into reused components.
              stampedCode = script + stampedCode;
            }
          }
          return {
            code: stampedCode,
            map: null,
          };
        }
        return null;
      },
    },
  };
}
