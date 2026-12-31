import { test, expect } from 'vite-plus/test';
import {
  auditTokens,
  tokenBaseline,
  compareTokenBaselines,
  tokenHealth,
  type AuditRules,
} from '../../packages/token-discovery/src/index.js';

const rules: AuditRules = {
  version: 1,
  tokens: [{ name: '--space', category: 'spacing', values: ['8px'] }],
};
function snapshot(css: string) {
  return tokenBaseline(auditTokens([{ file: 'a.css', css }], rules));
}
test('matches shifted findings, reports added copies and distinguishes replacements', () => {
  const base = snapshot('.a{padding:8px;gap:var(--space)}');
  expect(tokenHealth(base)).toBe(75);
  expect(compareTokenBaselines(base, snapshot('\n.a{padding:8px;gap:var(--space)}'))).toMatchObject(
    { unchanged: 1, regressed: false },
  );
  expect(
    compareTokenBaselines(base, snapshot('.a{padding:8px;gap:var(--space);padding:8px}')),
  ).toMatchObject({ unchanged: 1, added: [{ value: '8px' }], regressed: true });
  expect(compareTokenBaselines(base, snapshot('.a{padding:9px;gap:var(--space)}'))).toMatchObject({
    added: [{ value: '9px' }],
    resolved: [{ value: '8px' }],
    coverageDelta: 0,
    healthDelta: -25,
  });
  expect(compareTokenBaselines(base, snapshot('.a{padding:8px}'))).toMatchObject({
    added: [],
    regressed: true,
  });
  expect(compareTokenBaselines(base, snapshot('.a{padding:var(--space)}'))).toMatchObject({
    resolved: [{ value: '8px' }],
    regressed: false,
  });
});
test('rejects invalid baselines and incomplete scans', () => {
  const base = snapshot('.a{padding:8px}');
  for (const invalid of [
    null,
    {},
    { ...base, version: 2 },
    { ...base, total: 2 },
    { ...base, findings: [null] },
  ])
    expect(() => compareTokenBaselines(invalid, base)).toThrow(/Invalid/);
  for (const css of ['', '.a{', '.a{padding:8px}.b{'])
    expect(() => snapshot(css)).toThrow(/Incomplete/);
});
