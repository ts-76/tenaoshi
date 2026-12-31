import { expect, test } from 'vite-plus/test';
import {
  componentCatalog,
  organizeTokens,
  summarizeTokens,
  buildTheme,
} from '../../packages/token-discovery/src/index.js';
import { designSystemReport } from '../../packages/token-discovery/src/design-report.js';

const secret = '</title><script>alert(1)</script>';
const input = [{ file: 'private/style.css', css: 'p {color:red;padding:4px}' }];
const plan = organizeTokens(input);
const summary = summarizeTokens(input, plan, buildTheme(plan, [], '#003344'));
const catalog = componentCatalog([
  {
    file: 'private/App.tsx',
    code: 'function PrivateButton(){return <button/>} export function Screen(){return <PrivateButton/>}',
  },
]);
const history = [
  { recordedAt: secret, tokens: 1, findings: 5, covered: 1, total: 4, variables: 1 },
  { recordedAt: secret, tokens: 2, findings: 1, covered: 3, total: 4, variables: 2 },
];
test('report compares recorded coverage and prioritizes deprecated uses without disclosing project strings', () => {
  const rules = { version: 1 as const, deprecated: { PrivateButton: 'PrivateCTA' } };
  const { name, content } = designSystemReport(summary, catalog, history, { rules });
  expect(name).toBe('design-system-report.html');
  expect(content).toContain('Token coverage</th><td>25%</td><td>75%</td><td>+50 pp');
  expect(content).toContain('Token findings</th><td>5</td><td>1</td><td>-4');
  expect(content).toContain('Replace deprecated references · 1');
  expect(content).toContain("default-src 'none'");
  expect(content).not.toMatch(/<script|https?:|private|style\.css|App\.tsx|#003344/i);
  expect(designSystemReport(summary, catalog, history, { rules }).content).toBe(content);
});
test('partial, failed and empty scans are explicit and localizable', () => {
  const empty = summarizeTokens([], organizeTokens([]), []);
  const report = designSystemReport({ ...empty, error: secret, limited: true }, catalog, history, {
    historyError: true,
    language: 'ja',
  }).content;
  expect(report).toContain('一部の結果');
  expect(report).toContain('履歴を取得できませんでした');
  expect(report).toContain('トークンを監査できません');
  expect(report).not.toContain(secret);
  const missing = designSystemReport(empty, componentCatalog([])).content;
  expect(missing).toContain('Record at least two snapshots');
  expect(missing).not.toMatch(/NaN|Infinity|<strong>0%/);
});
