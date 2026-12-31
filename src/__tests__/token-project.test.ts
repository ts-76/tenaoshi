import { test, expect } from 'vite-plus/test';
import {
  exportProject,
  restoreProject,
  organizeTokens,
  exportTokens,
  buildTheme,
  type DraftToken,
  type TokenPolicy,
} from '../../packages/token-discovery/src/index.js';
const plan = organizeTokens([{ file: 'theme.css', code: '.x{color:red;gap:8px}.y{gap:9px}' }]);
const empty = organizeTokens([]);
const policy: TokenPolicy = {
  naming: 'kebab-case',
  deprecated: { '--old': '--color-action' },
  exceptions: [],
};
const tokens = buildTheme(
  plan,
  [{ id: 'old', name: '--old', level: 'primitive', light: 'color:#ff0000' }],
  '#365acf',
);
test('projects preserve modes, policies, and aliases when the original styles are absent', () => {
  const file = exportProject(plan, tokens, policy);
  expect(file.name).toBe('design-system.json');
  expect(restoreProject(plan, file.content)).toMatchObject({ tokens, policy });
  const migrated = restoreProject(empty, file.content);
  expect(migrated.tokens[0].light).toBe('custom:color:#ff0000');
  expect(exportTokens(empty, migrated.tokens, 'css')).toEqual(exportTokens(plan, tokens, 'css'));
  expect(migrated.policy).toEqual(policy);
  expect(file.content).not.toContain('theme.css');
});
test('restore keeps merges only on compatible scales', () => {
  const spacing: DraftToken = {
    id: 'size',
    level: 'primitive',
    name: '--space',
    light: 'spacing:8px',
    merge: ['spacing:9px'],
  };
  const file = exportProject(plan, [spacing]);
  expect(restoreProject(plan, file.content).tokens).toEqual([spacing]);
  expect(() => restoreProject(empty, file.content)).toThrow();
});
test('invalid files, references, overrides and policies cannot replace a draft', () => {
  const original = JSON.parse(exportProject(plan, tokens, policy).content);
  for (const patch of [
    { kind: 'other' },
    { version: 2 },
    { extra: true },
    { tokens: [] },
    { tokens: [...tokens, tokens[0]] },
    { tokens: [{ ...tokens[0], level: 'component' }] },
    { tokens: [{ ...tokens[0], light: 'custom:color:red;display:none' }] },
    { policy: { ...policy, deprecated: { '--old': '--missing' } } },
  ]) {
    expect(() => restoreProject(plan, JSON.stringify({ ...original, ...patch }))).toThrow();
  }
});

test('v2 restores all brands and validates inactive drafts and policies', () => {
  const ocean = { name: 'Ocean', tokens, policy };
  const brands = { active: 'Base', others: [ocean] };
  const project = exportProject(plan, tokens, null, brands);
  expect(restoreProject(plan, project.content)).toMatchObject({ version: 2, brands });
  const restored = restoreProject(empty, project.content);
  if (restored.version !== 2) throw Error('Missing brands');
  expect(restored.brands.others[0].tokens[0].light).toBe('custom:color:#ff0000');
  expect(restored.brands.others[0].policy).toEqual(policy);
  for (const others of [
    [{ ...ocean, name: 'ＢＡＳＥ' }],
    [{ ...ocean, name: 'Ocean\nBlue' }],
    [{ ...ocean, tokens: [{ ...tokens[0], light: 'missing' }] }],
    [{ ...ocean, policy: { ...policy, deprecated: { '--old': '--missing' } } }],
    Array.from({ length: 12 }, (_, i) => ({ ...ocean, name: String(i) })),
  ]) {
    const bad = { ...JSON.parse(project.content), brands: { ...brands, others } };
    expect(() => restoreProject(plan, JSON.stringify(bad))).toThrow();
  }
});
