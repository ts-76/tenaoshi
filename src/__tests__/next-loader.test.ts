import { test, expect } from 'vite-plus/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
      expect(output).toContain('<Card><h1 data-gl-source="' + filename + ':');
      const stamp = output.match(/data-gl-source="([^"]+)"/)?.[1];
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
