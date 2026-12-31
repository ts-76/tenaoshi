import { expect, test } from 'vite-plus/test';
import { compile } from 'tailwind-v4';
import { parse } from 'postcss';
import {
  exportTokens,
  organizeTokens,
  type DraftToken,
} from '../../packages/token-discovery/src/index.js';

const plan = organizeTokens([
  {
    file: 'theme.css',
    css: ':root{--brand:#f00;--night:#123456}.a{padding:8px;gap:1rem;margin:2em;border-radius:4px;font-size:16px;font-weight:600;line-height:1.5}.b{font-size:18px;line-height:24px;color:oklch(50% 0.5 30 / 50%)}',
  },
]);
const draft: DraftToken[] = [
  { id: 'p', name: '--brand', level: 'primitive', light: 'color:#ff0000', dark: 'color:#123456' },
  { id: 's', name: '--action', level: 'semantic', light: 'p' },
  { id: 'c', name: '--button-bg', level: 'component', light: 's' },
  { id: 'g', name: '--gap', level: 'primitive', light: 'spacing:8px', dark: 'spacing:1rem' },
  {
    id: 'f',
    name: '--body',
    level: 'primitive',
    light: 'typography:16px / 600 / 1.5',
    dark: 'typography:18px / – / 24px',
  },
  { id: 'r', name: '--radius-card', level: 'primitive', light: 'radius:4px' },
];

test('exports CSS and compiles usable Tailwind v4 utilities without self references', async () => {
  const css = exportTokens(plan, draft, 'css')[0].content;
  expect(parse(css).nodes).toHaveLength(2);
  expect(css).toContain('--button-bg: var(--action)');
  expect(css).toContain('--body-font-weight: initial');
  const theme = exportTokens(plan, draft, 'tailwind')[0].content;
  const compiler = await compile(theme + '\n@tailwind utilities;');
  const output = compiler.build(['bg-button-bg', 'p-gap', 'rounded-card', 'text-body-font-size']);
  for (const name of ['button-bg', 'gap', 'radius-card', 'body-font-size'])
    expect(output).toContain('var(--tn-source-' + name + ')');
  expect(output).toContain('background-color: var(--tn-source-button-bg)');
  expect(output).toContain('border-radius: var(--tn-source-radius-card)');
});

test('uses per-mode DTCG scalar types, paths and precise OKLCH values', () => {
  const extra: DraftToken[] = [
    { id: 'wide', name: '--wide', level: 'primitive', light: 'color:oklch(0.5 0.5 30 / 0.5)' },
    { id: 'em', name: '--relative', level: 'primitive', light: 'spacing:2em' },
  ];
  const [light, dark] = exportTokens(plan, [...draft, ...extra], 'dtcg').map((f) =>
    JSON.parse(f.content),
  );
  expect(light.primitive['--wide']).toEqual({
    $type: 'color',
    $value: { colorSpace: 'oklch', components: [0.5, 0.5, 30], alpha: 0.5 },
  });
  expect(light.primitive['--relative']).toEqual({
    $type: 'string',
    $value: '2em',
    $extensions: { 'dev.tenaoshi.category': 'spacing' },
  });
  expect(light.primitive['--body-font-weight']).toEqual({ $type: 'fontWeight', $value: 600 });
  expect(dark.primitive['--body-font-weight']).toBeUndefined();
  expect(dark.primitive['--gap'].$value).toEqual({ value: 1, unit: 'rem' });
  expect(dark.component['--button-bg'].$value).toBe('{semantic.--action}');
  expect(light.semantic['--action'].$value).toBe('{primitive.--brand}');
});

test('preserves dark alias overrides in TypeScript and Figma interchange', () => {
  const rows: DraftToken[] = [
    ...draft,
    { id: 'p2', name: '--inverse', level: 'primitive', light: 'color:#ff0000' },
  ];
  rows[1] = { ...rows[1], dark: 'p2' };
  const ts = exportTokens(plan, rows, 'typescript')[0].content;
  expect(ts).toContain('"--action": "--inverse"');
  const { variables } = JSON.parse(exportTokens(plan, rows, 'figma')[0].content);
  expect(variables[1].valuesByMode.dark).toEqual({ type: 'VARIABLE_ALIAS', id: '--inverse' });
  expect(variables[0].valuesByMode.light).toEqual({ r: 1, g: 0, b: 0, a: 1 });
  expect(variables[3]).toMatchObject({
    resolvedType: 'STRING',
    valuesByMode: { light: '8px', dark: '1rem' },
  });
  expect(variables.find((v: { id: string }) => v.id === '--radius-card').valuesByMode.light).toBe(
    4,
  );
});

test('blocks missing values and output collisions instead of overwriting tokens', () => {
  expect(() => exportTokens(plan, [], 'css')).toThrow(/non-empty/);
  expect(() => exportTokens(plan, draft.slice(1), 'css')).toThrow(/reference/);
  expect(() =>
    exportTokens(plan, [...draft, { ...draft[0], id: 'other', name: '--color-brand' }], 'tailwind'),
  ).toThrow(/collision/);
  expect(() =>
    exportTokens(plan, [...draft, { ...draft[0], id: 'other', name: '--body-font-size' }], 'dtcg'),
  ).toThrow(/collision/);
});
