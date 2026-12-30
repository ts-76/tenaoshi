import {
  checkDesignSystem,
  createVersion,
  migrationGuide,
  organizeTokens,
} from '../../packages/token-discovery/src/index.js';
import type { DraftToken } from '../../packages/token-discovery/src/organize.js';
import { test, expect } from 'vite-plus/test';
import {
  diffProjects,
  type ProjectSnapshot,
} from '../../packages/token-discovery/src/project-diff.js';
const color: DraftToken = {
  id: 'a',
  level: 'primitive',
  name: '--color',
  light: 'color:#ffffff',
  dark: 'custom:color:#000000',
};
const alias: DraftToken = { id: 'b', level: 'semantic', name: '--text', light: 'a' };
const base: ProjectSnapshot = { tokens: [color, alias], policy: null };
test('diff ignores IDs, row order and equivalent custom values', () => {
  expect(
    diffProjects(base, {
      ...base,
      tokens: [
        { ...alias, light: 'c' },
        { ...color, id: 'c', light: 'custom:color:#ffffff' },
      ],
    }),
  ).toEqual([]);
});
test('a dark-only value change affects the resolved alias without breaking the contract', () => {
  const changes = diffProjects(base, {
    ...base,
    tokens: [{ ...color, dark: 'color:#111111' }, alias],
  });
  expect(changes).toHaveLength(2);
  expect(changes[1]).toMatchObject({
    token: '--text',
    breaking: false,
    fields: [
      { field: 'dark', before: '--color → color:#000000', after: '--color → color:#111111' },
    ],
  });
});
test('removal and category change are breaking, additions are not', () => {
  const changes = diffProjects(base, {
    ...base,
    tokens: [
      { ...color, light: 'spacing:4px', dark: undefined },
      { ...alias, name: '--new' },
    ],
  });
  expect(changes.filter((c) => c.breaking).map((c) => c.token)).toEqual(['--color', '--text']);
  expect(changes[2]).toMatchObject({ token: '--new', breaking: false });
});
test('switching brands compares matching names and exposes inactive policies and removals', () => {
  const ocean = { tokens: [alias, color], policy: null };
  const before = { ...base, brands: { active: 'Default', others: [{ name: 'Ocean', ...ocean }] } };
  const after: ProjectSnapshot = {
    ...ocean,
    brands: {
      active: 'Ocean',
      others: [
        {
          name: 'Default',
          tokens: base.tokens,
          policy: { naming: 'any', deprecated: {}, exceptions: [] },
        },
      ],
    },
  };
  expect(diffProjects(before, after).map((c) => [c.kind, c.brand])).toEqual([
    ['active', 'Ocean'],
    ['policy', 'Default'],
  ]);
  expect(diffProjects(before, base)).toMatchObject([
    { kind: 'brand', brand: 'Ocean', breaking: true },
  ]);
});
test('unfinished aliases do not make the review throw or recurse forever', () => {
  for (const light of ['b', 'missing'])
    expect(diffProjects(base, { ...base, tokens: [color, { ...alias, light }] })).toHaveLength(1);
});
test('an alias redirect remains visible even when both values match', () => {
  const copy = { ...color, id: 'copy', name: '--copy' };
  const changes = diffProjects(
    { ...base, tokens: [color, copy, alias] },
    { ...base, tokens: [color, copy, { ...alias, light: 'copy' }] },
  );
  expect(changes).toHaveLength(1);
  expect(changes[0].fields).toMatchObject([
    { field: 'light', after: '--copy → color:#ffffff' },
    { field: 'dark', after: '--copy → color:#000000' },
  ]);
});
test('losing an exported typography part breaks that mode', () => {
  const heading = { ...color, light: 'typography:16px / 600 / 1.5', dark: undefined };
  const changes = diffProjects(
    { ...base, tokens: [heading] },
    { ...base, tokens: [{ ...heading, dark: 'typography:16px / – / 1.5' }] },
  );
  expect(changes[0].breaking).toBe(true);
});

test('restoring a named brand into an empty draft shows its contents without a phantom removal', () => {
  const changes = diffProjects(
    { tokens: [], policy: null },
    { ...base, brands: { active: 'Ocean', others: [] } },
  );
  expect(changes.some((c) => c.breaking)).toBe(false);
  expect(changes.filter((c) => c.kind === 'token').map((c) => c.token)).toEqual([
    '--color',
    '--text',
  ]);
});

function switchBrands(from: DraftToken[], to: DraftToken[]) {
  const a = { name: 'A', tokens: from, policy: null };
  const b = { name: 'B', tokens: to, policy: null };
  return diffProjects(
    { ...a, brands: { active: a.name, others: [b] } },
    { ...b, brands: { active: b.name, others: [a] } },
  );
}

test('a default brand switch checks the active export even when both saved brands remain unchanged', () => {
  const next = { ...color, light: 'spacing:4px', dark: undefined };
  const changes = switchBrands([color, alias], [next]);
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({
    kind: 'active',
    breaking: true,
    brand: 'B',
    fields: [
      { field: 'brand', before: 'A', after: 'B' },
      ...['light', 'dark'].map((field) => ({
        field,
        before: '--color (color), --text (color)',
        after: '--color (spacing), --text (∅)',
      })),
    ],
  });
  expect(switchBrands([color], [{ ...color, light: 'color:#abcdef' }, alias])).toMatchObject([
    { breaking: false },
  ]);
});

test('active brand losses follow dark typography aliases and their expanded CSS names', () => {
  const type = { ...color, name: '--title', light: 'typography:16px / 600 / 1.5', dark: undefined };
  const reduced = { ...type, dark: 'typography:16px / – / 1.5' };
  const changes = switchBrands([type, alias], [reduced, alias]);
  expect(changes[0].fields).toEqual([
    { field: 'brand', before: 'A', after: 'B' },
    {
      field: 'dark',
      before: '--title-font-weight (font-weight), --text-font-weight (font-weight)',
      after: '--title-font-weight (∅), --text-font-weight (∅)',
    },
  ]);
  expect(
    switchBrands(
      [type],
      ['font-size', 'font-weight', 'line-height'].map((part, i) => ({
        ...type,
        id: part,
        name: '--title-' + part,
        light: part + ':' + ['16px', '600', '1.5'][i],
      })),
    ),
  ).toMatchObject([{ breaking: false }]);
});

test('losing only the dark reference breaks consumers but fixing it does not', () => {
  const unresolved = { ...base, tokens: [color, { ...alias, dark: 'missing' }] };
  expect(diffProjects(base, unresolved)).toMatchObject([{ token: '--text', breaking: true }]);
  expect(diffProjects(unresolved, base)).toMatchObject([{ token: '--text', breaking: false }]);
});

test('CI and migration guidance share the active brand contract check', () => {
  const plan = organizeTokens([]);
  const ink = { ...color, light: 'custom:color:#ffffff' };
  const a = { name: 'A', tokens: [ink, alias], policy: null };
  const b = { name: 'B', tokens: [ink], policy: null };
  const previous = createVersion(plan, { ...a, brands: { active: a.name, others: [b] } }, '1.0.0');
  const current = createVersion(plan, { ...b, brands: { active: b.name, others: [a] } }, '2.0.0');
  expect(
    checkDesignSystem({
      projects: {
        plan,
        previous: JSON.stringify(previous.project),
        current: JSON.stringify(current.project),
      },
    }),
  ).toMatchObject({ passed: false, breaking: [{ brand: 'B', kind: 'active' }] });
  const guide = migrationGuide(current, previous).content;
  expect(guide).toContain('## Before upgrading');
  expect(guide).toContain('--text (color) → --text (∅)');
});
