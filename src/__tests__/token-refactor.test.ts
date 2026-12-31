import { expect, test } from 'vite-plus/test';
import {
  organizeTokens,
  refactorTokens,
  type DraftToken,
  type TokenPolicy,
} from '../../packages/token-discovery/src/index.js';

const plan = organizeTokens([]);
const rows: DraftToken[] = [
  {
    id: 'a',
    level: 'primitive',
    name: '--red',
    light: 'custom:color:#ff0000',
    dark: 'custom:color:#880000',
  },
  { id: 'b', level: 'primitive', name: '--blue', light: 'custom:color:#0000ff' },
  { id: 'c', level: 'semantic', name: '--accent', light: 'b', dark: 'a' },
  { id: 'd', level: 'component', name: '--button', light: 'c' },
  { id: 'e', level: 'primitive', name: '--space', light: 'custom:spacing:8px' },
];
const policy: TokenPolicy = {
  naming: 'any',
  deprecated: { '--red': '--blue' },
  exceptions: [
    { file: 'app.css', property: 'color', reason: 'legacy', expires: '2030-01-01', token: '--red' },
  ],
};
test('rename updates both sides of governance, exceptions and exported aliases without mutation', () => {
  const result = refactorTokens(plan, rows, policy, {
    action: 'rename',
    source: 'a',
    name: '--old',
  });
  expect(result.policy?.deprecated).toEqual({ '--old': '--blue' });
  expect(result.policy?.exceptions[0].token).toBe('--old');
  expect(result.impact.find((x) => x.name === '--accent')?.after?.dark?.ref).toBe('--old');
  expect(
    refactorTokens(plan, rows, policy, { action: 'rename', source: 'b', name: '--new' }).policy
      ?.deprecated,
  ).toEqual({ '--red': '--new' });
  expect(rows[0].name).toBe('--red');
  expect(policy.exceptions[0].token).toBe('--red');
});
test('redirect preserves source, previews transitive changes and respects explicit dark overrides', () => {
  const { tokens, impact } = refactorTokens(plan, rows, null, {
    action: 'redirect',
    source: 'a',
    target: 'b',
  });
  expect(tokens[0]).toEqual(rows[0]);
  expect(tokens[2]).toMatchObject({ light: 'b', dark: 'b' });
  expect(rows[2].dark).toBe('a');
  expect(impact.find((x) => x.name === '--button')).toMatchObject({
    before: { dark: { value: '#880000' } },
    after: { dark: { value: '#0000ff' } },
  });
});
test('merge removes only the source and rewrites dependent aliases', () => {
  const { tokens } = refactorTokens(plan, rows, null, {
    action: 'merge',
    source: 'b',
    target: 'a',
  });
  expect(tokens.map((x) => x.id)).toEqual(['a', 'c', 'd', 'e']);
  expect(tokens[1]).toMatchObject({ light: 'a', dark: 'a' });
});
test('rejects collisions, invalid levels, incompatible categories and loss of policy', () => {
  expect(() =>
    refactorTokens(plan, rows, null, { action: 'rename', source: 'a', name: '--blue' }),
  ).toThrow();
  for (const target of ['a', 'c', 'e', 'missing'])
    expect(() =>
      refactorTokens(plan, rows, null, { action: 'merge', source: 'a', target }),
    ).toThrow();
  expect(() =>
    refactorTokens(plan, rows, policy, { action: 'merge', source: 'a', target: 'b' }),
  ).toThrow(/deprecation/);
  expect(() =>
    refactorTokens(plan, rows, policy, { action: 'merge', source: 'b', target: 'a' }),
  ).toThrow(/policy/);
});
test('renaming a partial typography token leaves unrelated scalar rules alone', () => {
  const rows: DraftToken[] = [
    { id: 'type', name: '--body', level: 'primitive', light: 'custom:typography:14px / – / –' },
    {
      id: 'weight',
      name: '--body-font-weight',
      level: 'primitive',
      light: 'custom:font-weight:400',
    },
    { id: 'strong', name: '--strong', level: 'primitive', light: 'custom:font-weight:700' },
  ];
  const policy: TokenPolicy = {
    naming: 'any',
    deprecated: { '--body-font-weight': '--strong' },
    exceptions: [],
  };
  expect(
    refactorTokens(plan, rows, policy, { action: 'rename', source: 'type', name: '--copy' }).policy,
  ).toEqual(policy);
});
