import { expect, test } from 'vite-plus/test';
import { starVertices, polygonVertices, svgGeometry, type SvgTool } from '@tenaoshi/core';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';
import { openPath, coordinate } from '../../packages/overlay/src/react-editor/svg-coordinates.js';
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

test('explicit open paths accept compact SVG numbers and reopen after serialization', () => {
  expect(openPath('M10-5L20-10')).toEqual([
    { x: 10, y: -5 },
    { x: 20, y: -10 },
  ]);
  expect(openPath('M1\f2L3 4')).toEqual([
    { x: 1, y: 2 },
    { x: 3, y: 4 },
  ]);
  expect(openPath(' M.5.25 L+1.0e-2,-2E+1 ')).toEqual([
    { x: 0.5, y: 0.25 },
    { x: 0.01, y: -20 },
  ]);
  const points = [
    { x: 1e-7, y: -2e-8 },
    { x: 4, y: 0 },
  ];
  expect(openPath(svgGeometry({ tool: 'path', points }).d)).toEqual(points);
  for (const invalid of [
    'M.5.25 L+1.e-2,-2E+1',
    'M1. 2L3 4',
    'M1 2L3 4.',
    'M1 2L34',
    'M1 2L3 4Z',
    'M1 2l3 4',
    'M1 2 3 4',
    'M1 2L3e- 4',
    'M1 2L3,,4',
    'M1 2L3 4L',
  ])
    expect(openPath(invalid)).toBeUndefined();
});
test('only complete decimal coordinate drafts can become geometry', () => {
  for (const invalid of ['', '-', '+', '.', '1e-', '0xff', ' ', '1,2'])
    expect(coordinate(invalid)).toBeNaN();
  expect(coordinate('12.')).toBe(12);
  expect(coordinate('-12.e-1')).toBe(-1.2);
  expect(coordinate('-5')).toBe(-5);
  expect(coordinate('-.5e-2')).toBe(-0.005);
});

test.each(['rect', 'circle', 'ellipse'] as const)(
  'a new %s has visible paint even inside an unfilled SVG',
  async (tool) => {
    const root = mkdtempSync(join(tmpdir(), 'svg-test-'));
    try {
      const source = 'const icon = <svg fill="none" />;';
      const file = join(root, 'App.tsx');
      writeFileSync(file, source);
      const result = await new MutationService(root).execute(crypto.randomUUID(), [
        {
          operationId: 'one',
          filePath: 'App.tsx',
          line: 1,
          column: source.indexOf('<') + 1,
          expectedDigest: contentDigest(source),
          change: { type: 'svg-shape', svg: { tool, points } },
        },
      ]);
      expect(result.success).toBe(true);
      const output = readFileSync(file, 'utf8');
      expect(output).toContain('<svg fill="none">');
      expect(output).toMatch(new RegExp('<' + tool + ' [^>]*fill="currentColor"'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test('stars round trip as editable polygons and malformed lists are not partially parsed', () => {
  const vertices = starVertices([10, 20, 200, 100]);
  expect(vertices).toHaveLength(10);
  expect(polygonVertices(svgGeometry({ tool: 'polygon', points: vertices }).points)).toEqual(
    vertices,
  );
  expect(polygonVertices('1,2 3,4 5,6 7')).toBeUndefined();
  expect(polygonVertices('1,2 3,4 5,6px')).toBeUndefined();
  expect(() => svgGeometry({ tool: 'polygon', points })).toThrow();
});
