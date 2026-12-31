import { test, expect } from 'vite-plus/test';
import { importTokens } from '../../packages/token-discovery/src/import.js';
import {
  organizeTokens,
  buildTheme,
  exportTokens,
  type DraftToken,
} from '../../packages/token-discovery/src/index.js';
const plan = organizeTokens([]);
test('import static CSS variables with modes, forward aliases and no local rules', () => {
  const result = importTokens(
    plan,
    [],
    'css',
    ':root{--button:var(--action);--action:var(--brand);--brand:#123;--gap:8px}.dark{--brand:#fff}.card{--brand:blue}',
  );
  expect(result.warnings).toEqual([]);
  const [brand, gap, role, component] = result.tokens;
  expect(brand).toMatchObject({
    name: '--brand',
    light: 'custom:color:#112233',
    dark: 'custom:color:#ffffff',
  });
  expect(gap.light).toBe('custom:spacing:8px');
  expect(role).toMatchObject({ light: brand.id, level: 'semantic' });
  expect(component).toMatchObject({ light: role.id, level: 'component' });
});
test('keep previous draft and skip collisions, untrusted values, mixed categories, duplicates and cycles', () => {
  const prev: DraftToken[] = [
    { id: 'import1', name: '--existing', level: 'primitive', light: 'custom:color:#123456' },
  ];
  const result = importTokens(
    plan,
    prev,
    'css',
    ':root{--existing:red;--ok:green;--bad:url(https://example.com);--x:var(--y);--y:var(--x);--mixed:2px;--repeat:1px;--repeat:2px}.dark{--mixed:blue}',
  );
  expect(prev).toHaveLength(1);
  expect(result.tokens).toEqual([
    ...prev,
    { name: '--ok', level: 'primitive', id: 'import2', light: 'custom:color:#008000' },
  ]);
  expect(result.warnings).toHaveLength(6);
});
test('DTCG dark and light exports round-trip including semantic references', () => {
  const draft = buildTheme(plan, [], '#244466');
  const pair = exportTokens(plan, draft, 'dtcg');
  const result = importTokens(plan, [], 'dtcg', pair[0].content, pair[1].content);
  expect(result.warnings).toHaveLength(0);
  expect(exportTokens(plan, result.tokens, 'dtcg')).toEqual(pair);
});
test('DTCG groups support typed dimensions, srgb and aliases', () => {
  const source = JSON.stringify({
    radius: { sm: { $type: 'dimension', $value: { value: 0.5, unit: 'rem' } } },
    color: {
      brand: { $value: { colorSpace: 'srgb', components: [1, 0, 0], alpha: 0.5 } },
      action: { $value: '{color.brand}' },
    },
  });
  const { tokens } = importTokens(plan, [], 'dtcg', source);
  expect(tokens.map((t) => t.light)).toEqual([
    'custom:radius:0.5rem',
    'custom:color:rgb(255 0 0 / 0.5)',
    tokens[1].id,
  ]);
});
test('static Tailwind config and v4 @theme work without evaluating JS', () => {
  const source = JSON.stringify({
    theme: {
      extend: {
        colors: { brand: { DEFAULT: 'red', 500: 'blue' } },
        fontSize: { sm: '12px' },
        spacing: { 1: '0.25rem' },
      },
    },
  });
  const { tokens } = importTokens(plan, [], 'tailwind', source);
  expect(tokens.map((t) => t.name)).toEqual([
    '--color-brand-500',
    '--color-brand',
    '--text-sm',
    '--spacing-1',
  ]);
  expect(tokens[2].light).toBe('custom:font-size:12px');
  expect(
    importTokens(plan, [], 'tailwind', '@theme { --color-ocean: #124472; }').tokens[0].light,
  ).toBe('custom:color:#124472');
  expect(() =>
    importTokens(plan, [], 'tailwind', 'export default {theme:{extend:{colors:{brand:"red"}}}}'),
  ).toThrow();
});
test('import limits bound file size, traversal and draft growth', () => {
  expect(() => importTokens(plan, [], 'css', 'a'.repeat(512 * 1024 + 1))).toThrow(/512/);
  expect(() => importTokens(plan, [], 'dtcg', '{"a":'.repeat(26) + '{}' + '}'.repeat(26))).toThrow(
    /deep/,
  );
  const result = importTokens(
    plan,
    [],
    'css',
    ':root{' + Array.from({ length: 201 }, (_, n) => '--a' + n + ':1px;').join('') + '}',
  );
  expect(result.tokens).toHaveLength(200);
  expect(result.warnings[0]).toContain('limit');
});

test('round trips explicit dimension categories independently of token names', () => {
  const draft: DraftToken[] = [
    {
      id: 'pill',
      name: '--pill',
      level: 'primitive',
      light: 'custom:radius:8px',
      dark: 'custom:radius:12px',
    },
    { id: 'body', name: '--body', level: 'primitive', light: 'custom:font-size:16px' },
  ];
  const [light, dark] = exportTokens(plan, draft, 'dtcg');
  const result = importTokens(plan, [], 'dtcg', light.content, dark.content);
  expect(result.warnings).toEqual([]);
  expect(result.tokens).toEqual(
    expect.arrayContaining(
      draft.map(({ name, light, dark }) =>
        expect.objectContaining({ name, light, ...(dark ? { dark } : {}) }),
      ),
    ),
  );
});
