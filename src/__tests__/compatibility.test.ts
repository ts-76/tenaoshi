import { expect, test } from 'vite-plus/test';
import {
  planCompatibilityCss,
  organizeTokens,
  type DraftToken,
} from '../../packages/token-discovery/src/index.js';

const plan = organizeTokens([]);
const token = (name: string, light = 'custom:color:#123456', dark?: string): DraftToken => ({
  id: name,
  name,
  light,
  dark,
  level: 'primitive',
});
const snapshot = (...tokens: DraftToken[]) => ({ tokens, policy: null });
test('migrates selected removed names only and preserves active theme lookups', () => {
  const before = snapshot(token('--old', 'color:#111111'), token('--keep'), token('--skip'));
  const after = snapshot(token('--keep'), token('--new'), token('--gap', 'custom:spacing:8px'));
  const { choices, generate } = planCompatibilityCss(plan, before, after);
  expect(choices).toEqual(
    ['--old', '--skip'].map((name) => ({ name, targets: ['--keep', '--new'] })),
  );
  const { content } = generate({ '--old': '--new' });
  expect(content.match(/--old: var\(--new\);/g)).toHaveLength(2);
  expect(content).toContain('[data-theme="dark"]');
  expect(content).not.toContain('--skip');
  expect(() => generate({})).toThrow();
  expect(() => generate({ '--keep': '--new' })).toThrow();
  expect(() => generate({ '--old': '--gap' })).toThrow();
  choices[0].targets.push('--unsafe');
  expect(() => generate({ '--old': '--unsafe' })).toThrow();
});
test('matches each typography field across modes and resets absent fields', () => {
  const before = snapshot(
    token('--old', 'custom:typography:16px / 400 / –', 'custom:typography:16px / – / 1.5'),
  );
  const after = snapshot(
    token('--new', 'custom:typography:16px / 700 / 1.5', 'custom:typography:16px / 700 / –'),
  );
  const { choices, generate } = planCompatibilityCss(plan, before, after);
  expect(choices.find((c) => c.name === '--old-line-height')?.targets).toEqual([]);
  const { content } = generate({ '--old-font-weight': '--new-font-weight' });
  expect(content).toContain('--old-font-weight: initial;');
  expect(content).toContain('--old-font-weight: var(--new-font-weight);');
});
test('never defines a variable referenced by the new export', () => {
  const source = organizeTokens([]);
  source.entries.push({
    key: 'color:--old',
    category: 'color',
    value: '--old',
    count: 1,
    example: '',
    suggested: '--new',
    existing: [],
  });
  const next = snapshot(token('--new', 'color:--old'));
  expect(planCompatibilityCss(source, snapshot(token('--old')), next).choices[0].targets).toEqual(
    [],
  );
});
