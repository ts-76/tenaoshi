import { expect, test } from 'vite-plus/test';
import {
  compareCiSummaries,
  ciComparisonMarkdown,
} from '../../packages/token-discovery/src/ci-report.js';
const health = { name: 'Token health', score: 75, minimum: 80, passed: false };
const breaks = { name: 'Component API breaks', total: 0, uncheckedProps: 2, passed: true };
const baseline = { passed: false, checks: [health, breaks] };
test('compare aggregate check identities, distinguish missing checks and respect thresholds', () => {
  const head = {
    passed: true,
    checks: [
      { name: 'Breaking changes', passed: true, total: 0 },
      { ...health, minimum: 70, passed: true },
    ],
  };
  const rows = compareCiSummaries(baseline, head);
  expect(rows.map((row) => row.outcome)).toEqual(['added', 'fixed', 'removed']);
  expect(rows[1].values).toMatchObject([
    { key: 'score', delta: 0 },
    { key: 'minimum', delta: -10 },
  ]);
  expect(rows[2].values[0].delta).toBeNull();
  expect(ciComparisonMarkdown(baseline, head)).toContain('Fail → Pass (fixed)');
  expect(ciComparisonMarkdown(head, baseline)).toContain('Pass → Fail (new failure)');
});
test('separate percentage points from changed adoption scope', () => {
  const adoption = {
    name: 'Component adoption',
    passed: true,
    percent: 75,
    minimum: 60,
    regressed: false,
    previousPercent: null,
  };
  const base = { passed: true, checks: [adoption] };
  const same = { passed: true, checks: [{ ...adoption, percent: 87.5 }] };
  const mixed = {
    passed: true,
    checks: [{ ...adoption, templates: true, percent: 50, minimum: 40 }],
  };
  expect(ciComparisonMarkdown(base, same)).toContain('+12.5 pp');
  expect(compareCiSummaries(base, mixed)[0]).toMatchObject({
    outcome: 'scope changed',
    values: [{ delta: null }, { delta: null }, { delta: null }, { delta: null }],
  });
});
test('reject untrusted labels, inconsistent verdicts and metric values before rendering', () => {
  for (const checks of [
    [],
    [health, health],
    [{ ...health, name: '__proto__' }],
    [{ ...health, name: 'Token health | <img>' }],
    [{ ...health, score: 'secret' }],
    [{ ...health, score: 101 }],
    [{ ...health, minimum: NaN }],
    [{ ...health, path: 'private' }],
    [breaks],
  ]) {
    expect(() => ciComparisonMarkdown({ passed: false, checks }, baseline)).toThrow(
      'Invalid design system CI summary',
    );
  }
});
