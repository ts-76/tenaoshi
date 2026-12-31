import { expect, test } from 'vite-plus/test';
import {
  fileHealth,
  auditTokens,
  organizeTokens,
  summarizeTokens,
} from '../../packages/token-discovery/src/index.js';
import { qualityBreakdown } from '../../packages/token-discovery/src/quality.js';

function scan(css: string, extra = '', maxOccurrences?: number) {
  const sources = [
    { file: 'a.css', css },
    { file: 'b.css', css: extra },
  ];
  return summarizeTokens(
    sources,
    organizeTokens(sources),
    [{ id: 'ink', name: '--ink', level: 'primitive', light: 'custom:color:#123456' }],
    { maxOccurrences },
  ).audit;
}

test('rank actionable audit filters by recoverable health points, retaining half credit', () => {
  const audit = scan(
    'a{color:#123456;background-color:var(--missing);padding:var(--ink)} b{color:var(--missing)}',
    'c{color:#aaa} d{color:var(--ink)}',
  );
  const quality = qualityBreakdown(audit)!;
  expect(quality.improvements.map(({ file, issue, count }) => [file, issue, count])).toEqual([
    ['a.css', 'unknown', 2],
    ['a.css', 'mismatch', 1],
    ['b.css', 'outside', 1],
    ['a.css', 'literal', 1],
  ]);
  expect(quality.improvements[0].line).toBe(1);
  expect(quality.score).toBe(25);
  expect(quality.improvements.at(-1)!.gain).toBeCloseTo(50 / 6);
  expect(quality.improvements.reduce((sum, g) => sum + g.gain, quality.score)).toBeCloseTo(100);
});

test('separate identical issues by file with deterministic ties', () => {
  const quality = qualityBreakdown(scan('a{color:#123456}', 'b{color:#123456}'))!;
  expect(quality.improvements.map((g) => [g.file, g.gain])).toEqual([
    ['a.css', 25],
    ['b.css', 25],
  ]);
});

test('distinguish complete adoption from unavailable measurements', () => {
  expect(qualityBreakdown(scan('a{color:var(--ink)}'))).toEqual({ score: 100, improvements: [] });
  expect(qualityBreakdown(null)).toBeNull();
  expect(qualityBreakdown(scan(''))).toBeNull();
  expect(qualityBreakdown(scan('a{color:red}b{color:blue}', '', 1))).toBeNull();
});

test('file health compares the unrounded score and rejects incomplete scans', () => {
  const report = auditTokens(
    [{ file: 'test.css', css: 'a{color:var(--ink);background-color:#123456;fill:#123456}' }],
    { version: 1, tokens: [{ name: '--ink', category: 'color', values: ['#123456'] }] },
  );
  expect(fileHealth(report, 66.67).belowMinimum).toBe(1);
  expect(fileHealth(report, 66.66).belowMinimum).toBe(0);
  expect(() => fileHealth({ ...report, limited: true }, 0)).toThrow();
  expect(() => fileHealth(report, NaN)).toThrow();
});
