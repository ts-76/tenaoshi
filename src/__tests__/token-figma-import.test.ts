import { test, expect } from 'vite-plus/test';
import { organizeTokens, importTokens } from '../../packages/token-discovery/src/index.js';
const plan = organizeTokens([]);
const palette = { id: 'palette', name: 'Palette', modes: [{ modeId: 'base', name: 'Mode 1' }] };
const theme = {
  id: 'theme',
  name: 'Theme',
  modes: [
    { modeId: 'night', name: 'Dark' },
    { modeId: 'day', name: 'LIGHT' },
  ],
};
const alias = (id: string) => ({ type: 'VARIABLE_ALIAS', id });
const color = { r: 1, g: 0, b: 0 };
function variable(id: string, base: unknown, resolvedType = 'COLOR') {
  return { id, name: id, valuesByMode: { base }, variableCollectionId: 'palette', resolvedType };
}
function load(rows: { id: string; [key: string]: unknown }[], collection: typeof theme = theme) {
  return importTokens(
    plan,
    [],
    'figma',
    JSON.stringify({
      meta: {
        variableCollections: { palette, theme: collection },
        variables: Object.fromEntries(rows.map((row) => [row.id, row])),
      },
    }),
  );
}
test('resolve Figma aliases across collections using each collection’s own modes', () => {
  const { tokens, warnings } = load([
    {
      ...variable('Action', null),
      variableCollectionId: 'theme',
      valuesByMode: { day: alias('Red'), night: alias('Tint') },
    },
    { ...variable('Red', color), name: 'Color/Red 500' },
    variable('Tint', { ...color, a: 0.5 }),
    variable('Radius/sm', 4, 'FLOAT'),
    variable('Font Weight/Bold', 700, 'FLOAT'),
  ]);
  expect(warnings).toEqual([]);
  expect(tokens.map((t) => t.light)).toEqual([
    'custom:color:#ff0000',
    'custom:color:rgb(255 0 0 / 0.5)',
    'custom:radius:4px',
    'custom:font-weight:700',
    tokens[0].id,
  ]);
  expect(tokens[0].name).toBe('--color-red-500');
  expect(tokens[4]).toMatchObject({ name: '--action', dark: tokens[1].id, level: 'semantic' });
});
test('skip invalid, remote, cyclic, incompatible and conflicting variables without binding by name', () => {
  const { tokens, warnings } = load([
    variable('red', color),
    variable('RED', color),
    variable('collision', alias('RED')),
    variable('invalid', { ...color, r: 2 }),
    variable('missing', alias('--red')),
    variable('a', alias('b')),
    variable('b', alias('a')),
    variable('size', alias('red'), 'FLOAT'),
    variable('unsupported', true, 'BOOLEAN'),
    variable('opacity', 0.5, 'FLOAT'),
    { ...variable('remote', color), remote: true },
    { ...variable('partial', color), variableCollectionId: 'theme', valuesByMode: { day: color } },
  ]);
  expect(tokens.map((t) => t.name)).toEqual(['--red']);
  expect(warnings).toHaveLength(11);
});
test('default mode fallback warns when a collection has extra modes', () => {
  const collection = {
    ...theme,
    defaultModeId: 'day',
    modes: [
      { modeId: 'day', name: 'Day' },
      { modeId: 'other', name: 'Other' },
    ],
  };
  const { tokens, warnings } = load(
    [{ ...variable('accent', null), variableCollectionId: 'theme', valuesByMode: { day: color } }],
    collection,
  );
  expect(tokens[0].light).toBe('custom:color:#ff0000');
  expect(warnings).toEqual(['Ignored additional Figma modes: Theme']);
});
test('only accept bounded local variables envelopes', () => {
  expect(() => importTokens(plan, [], 'figma', '{"meta":{"variables":[]}}')).toThrow(/Figma/);
  expect(() => load(Array.from({ length: 2001 }, (_, i) => variable('c' + i, color)))).toThrow(
    /Too many/,
  );
});

test('retain actionable warnings even when every Figma variable is skipped', () => {
  const result = load([variable('enabled', true, 'BOOLEAN')]);
  expect(result.tokens).toEqual([]);
  expect(result.warnings).toEqual(['Unsupported Figma variable or collection: enabled']);
});
