import { test, expect } from 'vite-plus/test';
import {
  auditTokens,
  type AuditRules,
  type TokenPolicy,
} from '../../packages/token-discovery/src/index.js';
const rules: AuditRules = {
  version: 1,
  tokens: [
    { name: '--oldColor', category: 'color', values: ['#ffffff'] },
    { name: '--text-2', category: 'color', values: ['#ffffff'] },
    { name: '--space', category: 'spacing', values: ['4px'] },
  ],
};
const exception = {
  token: '--oldColor',
  file: 'page.css',
  property: 'color',
  reason: 'Legacy nav',
  expires: '2026-12-30',
};
const policy: TokenPolicy = {
  naming: 'kebab-case',
  deprecated: { '--oldColor': '--text-2' },
  exceptions: [exception],
};
const sources = [
  { file: 'page.css', code: '.x{color:var(--oldColor, white);background:var(--oldColor)}' },
  { file: 'card.tsx', code: '<div style={{color:"var(--oldColor)"}}/>' },
];
test('policy reports names and direct uses without changing coverage, with exact scoped exceptions', () => {
  const before = auditTokens(sources, rules);
  expect(before.governance).toBeUndefined();
  const report = auditTokens(sources, { ...rules, policy }, { today: '2026-12-30' });
  expect(report.coverage).toEqual(before.coverage);
  expect(report.governance).toMatchObject({
    waived: 1,
    violations: [
      { issue: 'naming', token: '--oldColor' },
      { issue: 'deprecated', replacement: '--text-2', site: { property: 'background' } },
      { issue: 'deprecated', site: { file: 'card.tsx' } },
    ],
  });
  const expired = auditTokens(sources, { ...rules, policy }, { today: '2026-12-31' });
  expect(expired.governance?.waived).toBe(0);
  expect(expired.governance?.violations.map((v) => v.issue)).toEqual([
    'naming',
    'expired',
    'deprecated',
    'deprecated',
    'deprecated',
  ]);
});
test('invalid policies fail closed', () => {
  for (const change of [
    { naming: 'regexp' },
    { typo: 1 },
    { deprecated: { '--oldColor': '--space' } },
    { deprecated: { '--oldColor': '--missing' } },
    { deprecated: { '--oldColor': '--oldColor' } },
    { exceptions: [exception, exception] },
    { exceptions: [{ ...exception, reason: ' ' }] },
    { exceptions: [{ ...exception, expires: '2026-02-29' }] },
  ]) {
    expect(() =>
      auditTokens(sources, { ...rules, policy: { ...policy, ...change } as TokenPolicy }),
    ).toThrow(/policy/);
  }
});
