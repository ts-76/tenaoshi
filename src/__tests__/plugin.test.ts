// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vite-plus/test';
import { parse } from '@babel/parser';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { tenaoshiSourceStamping } from '../../packages/vite-plugin/src/index.js';
import { stampJSX } from '../../packages/vite-plugin/src/stamp-jsx.js';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('tenaoshiSourceStamping Vite Plugin', () => {
  test('injects data-source attributes in dev mode', () => {
    const plugin = tenaoshiSourceStamping();

    // Simulate configResolved for serve (dev mode)
    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'serve', root: '/project' } as any);
    }

    const code = `
      export function App() {
        return (
          <div className="container">
            <h1>Hello World</h1>
            <p>Test</p>
          </div>
        );
      }
    `;

    const filePath = '/project/src/App.tsx';

    if (plugin.transform) {
      const result = (plugin.transform as any).handler.call({} as any, code, filePath);
      expect(result).not.toBeNull();

      const transformedCode = (result as any).code;
      expect(transformedCode).toContain('project/src/App.tsx:4:11"');
      expect(transformedCode).toContain('project/src/App.tsx:5:13"');
      expect(transformedCode).toContain('project/src/App.tsx:6:13"');
      // Bridge is injected via transformIndexHtml, NOT as a module import
      expect(transformedCode).not.toContain('import { TenaoshiBridge');
    } else {
      throw new Error('transform method not found on plugin');
    }
  });

  test('injects inline bridge script into index.html in dev mode', () => {
    const plugin = tenaoshiSourceStamping();

    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'serve', root: '/project' } as any);
    }

    const html = '<html><head></head><body></body></html>';

    if (plugin.transformIndexHtml) {
      const result = (plugin.transformIndexHtml as any).handler(html);
      expect(result).toContain('__tenaoshi_initialized__');
      expect(result).toContain('data-source');
      expect(result).toContain('<script>');
    } else {
      throw new Error('transformIndexHtml not found on plugin');
    }
  });

  test('does not inject data-source in production build mode', () => {
    const plugin = tenaoshiSourceStamping();

    // Simulate configResolved for build (production mode)
    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'build', root: '/project' } as any);
    }

    const code = `
      export function App() {
        return (
          <div className="container">
            <h1>Hello World</h1>
          </div>
        );
      }
    `;

    const filePath = '/project/src/App.tsx';

    if (plugin.transform) {
      const result = (plugin.transform as any).handler.call({} as any, code, filePath);
      expect(result).toBeNull();
    }
  });

  test('skips node_modules files', () => {
    const plugin = tenaoshiSourceStamping();

    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'serve', root: '/project' } as any);
    }

    const code = `<div>Test</div>`;
    const filePath = '/project/node_modules/library/App.tsx';

    if (plugin.transform) {
      const result = (plugin.transform as any).handler.call({} as any, code, filePath);
      expect(result).toBeNull();
    }
  });

  test('skips non-JSX/TSX files', () => {
    const plugin = tenaoshiSourceStamping();

    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'serve', root: '/project' } as any);
    }

    const code = `const a = 1;`;
    const filePath = '/project/src/index.ts';

    if (plugin.transform) {
      const result = (plugin.transform as any).handler.call({} as any, code, filePath);
      expect(result).toBeNull();
    }
  });

  test('never injects legacy position sidecars into the development app', () => {
    const plugin = tenaoshiSourceStamping();

    const mockRoot = path.resolve(__dirname, '../../tmp-test-root');
    if (!fs.existsSync(mockRoot)) {
      fs.mkdirSync(mockRoot, { recursive: true });
    }
    const posFile = path.join(mockRoot, 'tenaoshi-positions.json');
    const mockPositions = {
      'src/App.tsx:10:5': { position: 'relative', left: '10px' },
      'src/App.tsx:20:5': null,
    };
    fs.writeFileSync(posFile, JSON.stringify(mockPositions), 'utf-8');

    if (plugin.configResolved && typeof plugin.configResolved === 'function') {
      plugin.configResolved({ command: 'serve', root: mockRoot } as any);
    }

    try {
      if (plugin.transformIndexHtml) {
        const html = '<html><head></head><body></body></html>';
        const result = (plugin.transformIndexHtml as any).handler(html);

        expect(result).not.toContain('src/App.tsx:10:5');
        expect(result).not.toContain('__tenaoshi_positions__');
        expect(result).not.toContain('tenaoshi:positions-updated');
        expect(result).not.toContain('src/App.tsx:20:5');
      }
    } finally {
      if (fs.existsSync(posFile)) {
        fs.unlinkSync(posFile);
      }
      if (fs.existsSync(mockRoot)) {
        fs.rmdirSync(mockRoot);
      }
    }
  });
});

describe('JSX source stamping', () => {
  test('edits only opening tags and respects spread, nested JSX, type arguments and existing stamps', () => {
    const filename = path.resolve('src/App.tsx').replace(/\\/g, '/');
    const code = [
      '// keep the comment, tabs and quotes',
      '\tconst view = <Panel {...props} title={<strong>公開</strong>}>',
      '\t  <Item<string> />',
      '\t  <span data-src={provided} />',
      '\t</Panel>',
    ].join('\n');
    const stamped = stampJSX(code, filename, 'data-src');
    const revision = createHash('sha256').update(code).digest('hex');
    expect(stamped.code).toBe(
      [
        '// keep the comment, tabs and quotes',
        `\tconst view = <Panel {...props} title={<strong data-src="${filename}:2:40" data-src-revision="${revision}">公開</strong>} data-src="${filename}:2:15" data-src-revision="${revision}">`,
        `\t  <Item<string> data-src="${filename}:3:4" data-src-revision="${revision}" />`,
        '\t  <span data-src={provided} />',
        '\t</Panel>',
      ].join('\n'),
    );
  });

  test('escapes characters in source paths without changing the decoded attribute value', () => {
    const filename = 'a&b"c.tsx';
    const stamped = stampJSX('const el = <button />', filename, 'data-source');
    const ast = parse(stamped.code, { plugins: ['jsx', 'typescript'] });
    const declaration = ast.program.body[0];
    expect(declaration).toMatchObject({
      type: 'VariableDeclaration',
      declarations: [
        {
          init: {
            openingElement: {
              attributes: [
                {
                  name: { name: 'data-source' },
                  value: { value: `${path.resolve(filename).replace(/\\/g, '/')}:1:12` },
                },
                {
                  name: { name: 'data-source-revision' },
                  value: { value: expect.stringMatching(/^[a-f0-9]{64}$/) },
                },
              ],
            },
          },
        },
      ],
    });
  });

  test.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
    ['CR', '\r'],
    ['line separator', '\u2028'],
    ['paragraph separator', '\u2029'],
  ])('maps unchanged JSX text back to its authored position with %s endings', (_, newline) => {
    const original = ['const title = "🧪"', '\tconst el = <span>公開</span>', 'void el'].join(
      newline,
    );
    const stamped = stampJSX(original, 'App.tsx', 'data-source');
    const emittedLine = stamped.code.split(newline)[1];
    const originalLine = original.split(newline)[1];
    expect(stamped.code.split(newline)).toHaveLength(3);
    expect(stamped.map.sourcesContent).toEqual([original]);
    expect(
      originalPositionFor(new TraceMap(stamped.map), {
        line: 2,
        column: emittedLine.indexOf('公開'),
      }),
    ).toMatchObject({
      source: 'App.tsx',
      line: 2,
      column: originalLine.indexOf('公開'),
    });
  });
});

describe('Vite source boundaries', () => {
  test('server and browser use the same authored positions, only the browser registers HMR', async () => {
    const plugin = tenaoshiSourceStamping({ editor: false }) as any;
    await plugin.configResolved({ root: '/project', command: 'serve' });
    const transform = plugin.transform.handler;
    const source = 'export const Card = () => (\n  <button>Save</button>\n);';
    const file = '/project/src/Card.tsx';
    const client = transform(source, file + '?t=1234');
    const server = transform(source, file, { ssr: true });
    const digest = createHash('sha256').update(source).digest('hex');
    expect(server.code).toContain(`Card.tsx:2:3" data-source-revision="${digest}"`);
    expect(server.code).not.toContain('import.meta.hot');
    expect(client.code.startsWith(server.code)).toBe(true);
    expect(client.map.sourcesContent).toEqual([source]);
    expect(client.map.toString()).toBe(server.map.toString());
    expect(client.code.match(/hot\.on\('vite:afterUpdate'/g)).toHaveLength(1);
    expect(client.code).toContain("hot.off('vite:afterUpdate', __tenaoshiAfterUpdate)");
    expect(transform(client.code, file)).toBeNull();

    for (const id of [
      '\0' + file,
      'virtual:Card.tsx',
      file + '?raw',
      file + '?t=1&url',
      '/project/src/Page.astro?astro&type=script',
      '/project/src/Card.vue?vue&type=template',
      '/project/src/Card.svelte?svelte&type=style',
      '/project/dist/Card.tsx',
      '/project/.nuxt/Card.tsx',
      '/project/.svelte-kit/Card.tsx',
      '/outside/Card.tsx',
    ])
      expect(transform(source, id), id).toBeNull();
  });

  test('reprocessing HTML and Astro never adds another bridge', async () => {
    const plugin = tenaoshiSourceStamping() as any;
    await plugin.configResolved({ root: '/project', command: 'serve' });
    const code = '<html><head></head><body><p>OK</p></body></html>';
    const page = (html: string) =>
      plugin.transformIndexHtml.handler(html, { filename: '/project/index.html' });
    const astro = (html: string) =>
      plugin.transform.handler(html, '/project/src/pages/index.astro').code;
    for (const render of [page, astro]) {
      const first = render(code);
      expect(first).toContain('__tenaoshi_initialized__');
      expect(first).toContain('data-source-revision');
      expect(render(first)).toBe(first);
    }
  });

  test('dev rejects generated code even under a real filename, production omits editing code', async () => {
    const { tmpdir } = await import('node:os');
    const { build, createServer } = await import('vite');
    const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'tenaoshi-stamp-')));
    const source = 'export const Card = () => <button>Save</button>; console.log(Card);';
    const file = path.join(root, 'Card.tsx');
    try {
      fs.writeFileSync(file, source);
      fs.writeFileSync(
        path.join(root, 'index.html'),
        '<html><head></head><body><script type="module" src="/Card.tsx"></script></body></html>',
      );
      const plugin = tenaoshiSourceStamping({ editor: false }) as any;
      const server = await createServer({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [plugin],
        server: { middlewareMode: true, hmr: false },
      });
      try {
        expect(plugin.transform.handler('// compiled\n' + source, file)).toBeNull();
        expect(plugin.transform.handler(source, path.join(root, 'Missing.tsx'))).toBeNull();
        for (const ssr of [true, false]) {
          const transformed = await server.transformRequest('/Card.tsx', { ssr });
          expect(transformed?.code).toContain('Card.tsx:1:27');
        }
      } finally {
        await server.close();
      }
      await build({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [tenaoshiSourceStamping()],
      });
      const dist = path.join(root, 'dist');
      const output = fs
        .readdirSync(dist, { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.(js|html)$/.test(file))
        .map((file) => fs.readFileSync(path.join(dist, file), 'utf8'))
        .join('\n');
      expect(output).toContain('Save');
      expect(output).not.toMatch(/data-source|__tenaoshi|vite:afterUpdate/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
