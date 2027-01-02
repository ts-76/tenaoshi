import { expect, test } from 'vite-plus/test';
import {
  compareMigrationCoverage,
  type AuditRules,
} from '../../packages/token-discovery/src/index.js';

const rules: AuditRules = {
  version: 1,
  tokens: [{ name: '--space', category: 'spacing', values: ['8px'] }],
};
const source = (css: string, file = 'app.css') => ({ file, css });

test('compares the same declarations despite sample churn, repeated selectors and shifted offsets', () => {
  const before = [
    source('.card{padding:8px 12px}.card{padding:8px}.card{padding:calc(1vw + 2px)}'),
    source('.card{padding:var(--space)}', 'other.css'),
  ];
  const after = [
    before[1],
    source(
      '.card{padding:var(--space, 8px) 12px}\n.card{padding:var(--space, 8px)}.card{padding:8px}:root{--space:8px}',
    ),
  ];
  expect(compareMigrationCoverage(before, after, rules)).toEqual({
    coverage: {
      before: { covered: 1, total: 3, percent: 33 },
      after: { covered: 2, total: 3, percent: 67 },
    },
    comparison: { common: 2, previouslyCovered: 1, projectedCovered: 2, added: 1, removed: 1 },
  });
});

test('does not match a dropped declaration to the next one or count it as a gain', () => {
  const before = [source('.a{gap:8px 10px}@media(width>10px){.a{gap:var(--space)}}')];
  const after = [source('.a{gap:var(--space) 10px}@media(width>10px){.a{gap:var(--space)}}')];
  expect(compareMigrationCoverage(before, after, rules).comparison).toEqual({
    common: 1,
    previouslyCovered: 1,
    projectedCovered: 1,
    added: 0,
    removed: 1,
  });
});

test('rejects incomplete scans on either side', () => {
  const invalid = [source('.a{')],
    valid = [source('.a{gap:8px}')];
  expect(() => compareMigrationCoverage(invalid, valid, rules)).toThrow(/complete scan/);
  expect(() => compareMigrationCoverage(valid, invalid, rules)).toThrow(/complete scan/);
  expect(() => compareMigrationCoverage(valid, valid, rules, 0)).toThrow(/complete scan/);
});

test('a deduplicated Tailwind class does not displace the next utility', () => {
  const jsx = (middle: string) => [
    source(
      '<div className="p-[var(--space,8px)] ' + middle + ' px-[var(--other,12px)]"/>',
      'App.tsx',
    ),
  ];
  const both: AuditRules = {
    version: 1,
    tokens: [...rules.tokens, { name: '--other', category: 'spacing', values: ['12px'] }],
  };
  expect(
    compareMigrationCoverage(jsx('p-[8px]'), jsx('p-[var(--space,8px)]'), both).comparison,
  ).toEqual({ common: 2, previouslyCovered: 2, projectedCovered: 2, added: 0, removed: 1 });
});
