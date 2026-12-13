import { expect, test } from 'vite-plus/test';
import { svgGeometry, type SvgTool } from '@tenaoshi/core';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';
const points = [
  { x: 8, y: 5 },
  { x: 4, y: 2 },
];
test('SVG geometry uses user units, including reverse drags', () => {
  const shape = (tool: SvgTool) => svgGeometry({ tool, points });
  expect(shape('rect')).toEqual({ x: '4', y: '2', width: '4', height: '3' });
  expect(shape('ellipse')).toEqual({ cx: '6', cy: '3.5', rx: '2', ry: '1.5' });
  expect(shape('circle')).toEqual({ cx: '8', cy: '5', r: '5' });
  expect(shape('line')).toEqual({ x1: '8', y1: '5', x2: '4', y2: '2' });
  expect(shape('path')).toEqual({ d: 'M8 5 L4 2' });
  expect(() => svgGeometry({ tool: 'path', points: [...points, { x: Infinity, y: 0 }] })).toThrow();
});
test.each(['<svg {...props} />', '<svg children={items} />', '<rect width={size} />', '<div />'])(
  'refuses unsafe SVG writes to %s',
  async (node) => {
    const root = mkdtempSync(join(tmpdir(), 'svg-test-'));
    try {
      const source = 'const icon = ' + node;
      const file = join(root, 'App.tsx');
      writeFileSync(file, source);
      const result = await new MutationService(root).execute(crypto.randomUUID(), [
        {
          operationId: 'one',
          filePath: 'App.tsx',
          line: 1,
          column: source.indexOf('<') + 1,
          expectedDigest: contentDigest(source),
          change: { type: 'svg-shape', svg: { tool: 'rect', points } },
        },
      ]);
      expect(result.success).toBe(false);
      expect(readFileSync(file, 'utf8')).toBe(source);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
