import { test, expect } from 'vite-plus/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import nextLoader from '../../packages/vite-plugin/src/next-loader.js';
import { transformJSXBatch } from '../../packages/ast-writer/src/writer.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';

test('Next skips plain TypeScript even if the webpack rule is broader', () => {
  const rootContext = mkdtempSync(join(tmpdir(), 'next-loader-'));
  try {
    const resourcePath = join(rootContext, 'helper.ts');
    const source = 'export const count = <number>1;';
    writeFileSync(resourcePath, source);
    expect(
      nextLoader.call(
        {
          rootContext,
          resourcePath,
          mode: 'development',
          callback() {
            throw new Error('Unexpected JSX transform');
          },
        },
        source,
      ),
    ).toBe(source);
  } finally {
    rmSync(rootContext, { recursive: true, force: true });
  }
});

test.each(['page.js', 'page.jsx', 'page.tsx'])(
  'Next source coordinates identify host JSX and reject stale edits in %s',
  (filename) => {
    const rootContext = mkdtempSync(join(tmpdir(), 'next-loader-'));
    try {
      const resourcePath = join(rootContext, filename);
      const source = 'export default () => <Card><h1>First</h1></Card>';
      writeFileSync(resourcePath, source);
      let output = '';
      const context = {
        rootContext,
        resourcePath,
        mode: 'production',
        callback(_: null, code: string, map: object) {
          output = code;
          expect(map).toMatchObject({ sourcesContent: [source] });
        },
      };
      expect(nextLoader.call(context, source)).toBe(source);
      context.mode = 'development';
      expect(nextLoader.call(context, '// generated\n' + source)).toBe('// generated\n' + source);
      expect(output).toBe('');
      nextLoader.call(context, source);
      expect(output).toContain('<Card><h1 data-source="' + filename + ':');
      const stamp = output.match(/data-source="([^"]+)"/)?.[1];
      const ref = createSourceMapping().parse(stamp)!;
      expect(ref.hash).toMatch(/^[a-f0-9]{8}$/);
      const op = {
        line: ref.line,
        column: ref.column,
        hash: ref.hash!,
        change: { type: 'text', value: 'Edited' },
      };
      expect(transformJSXBatch(source, [op]).code).toContain('<h1>Edited</h1>');
      expect(() => transformJSXBatch(source.replace('First', 'Other'), [op])).toThrow(/STALE_NODE/);
      expect(() => transformJSXBatch(source, [{ ...op, column: op.column + 1 }])).toThrow(
        /NODE_NOT_FOUND/,
      );
    } finally {
      rmSync(rootContext, { recursive: true, force: true });
    }
  },
);

test("an app's own data-source attribute does not stop the Next build", () => {
  const rootContext = mkdtempSync(join(tmpdir(), 'next-loader-'));
  try {
    const resourcePath = join(rootContext, 'page.jsx');
    const source = 'export default () => <main><p data-source="api">A</p><b>B</b></main>';
    writeFileSync(resourcePath, source);
    let output = '';
    nextLoader.call(
      {
        rootContext,
        resourcePath,
        mode: 'development',
        callback(_: null, code: string) {
          output = code;
        },
      },
      source,
    );
    expect(output).toContain('<p data-source="api">A</p>');
    expect(output).toMatch(/<b data-source="page\.jsx:1:\d+:[a-f0-9]{8}"/);
  } finally {
    rmSync(rootContext, { recursive: true, force: true });
  }
});

test('Next never stamps missing, generated or out-of-project modules', () => {
  const temp = mkdtempSync(join(tmpdir(), 'next-loader-'));
  try {
    const rootContext = join(temp, 'project');
    mkdirSync(rootContext);
    const source = 'export default () => <h1>Generated</h1>';
    const files = [join(temp, 'other.jsx'), join(rootContext, 'missing.jsx')];
    writeFileSync(files[0], source);
    for (const folder of ['.next', '_next', 'node_modules', 'dist', 'out']) {
      mkdirSync(join(rootContext, folder));
      const file = join(rootContext, folder, 'page.jsx');
      writeFileSync(file, source);
      files.push(file);
    }
    for (const resourcePath of files) {
      const result = nextLoader.call(
        {
          rootContext,
          resourcePath,
          mode: 'development',
          callback() {
            throw new Error('Unexpected source stamp: ' + resourcePath);
          },
        },
        source,
      );
      expect(result).toBe(source);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
