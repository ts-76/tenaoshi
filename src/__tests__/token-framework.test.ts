import { test, expect } from 'vite-plus/test';
import { compile } from 'tailwind-v4';
import tailwind from 'tailwind-v3';
import postcss from 'postcss';
import { frameworkFiles } from '../../packages/token-discovery/src/framework.js';
import {
  organizeTokens,
  buildTheme,
  type DraftToken,
} from '../../packages/token-discovery/src/index.js';
const plan = organizeTokens([]);
const palette = buildTheme(plan, [], '#365acf');
const token = (name: string, light = 'custom:color:#112233'): DraftToken => ({
  name,
  id: name.slice(2),
  light,
  level: 'primitive',
});
test('shadcn adapts brand slots and compiles working v4 utilities', async () => {
  const [file] = frameworkFiles(
    plan,
    [...palette, token('--radius-control', 'custom:radius:6px')],
    'shadcn',
  );
  expect(file.name).toBe('shadcn.css');
  expect(file.content).toContain('--primary: var(--tn-source-color-action)');
  expect(file.content).toContain('--radius: var(--tn-source-radius-control)');
  expect(file.content).toContain('--tn-source-brand-action: #7c94e0');
  const compiler = await compile(file.content + '\n@tailwind utilities;');
  const output = compiler.build([
    'bg-primary',
    'text-primary-foreground',
    'bg-background',
    'text-foreground',
  ]);
  for (const name of ['primary', 'primary-foreground', 'background', 'foreground'])
    expect(output).toContain('var(--' + name + ')');
});
test('partial slots preserve explicit overrides without inventing missing colors', () => {
  const [file] = frameworkFiles(plan, [token('--primary'), token('--color-action')], 'shadcn');
  expect(file.content).toContain('--primary: var(--tn-source-primary)');
  expect(file.content).not.toContain('--background:');
  expect(file.content.match(/--color-primary:/g)).toHaveLength(1);
});
test('Tailwind 3 compiles the JSON preset and uses mode-specific variables', async () => {
  const [preset, css] = frameworkFiles(
    plan,
    [...palette, token('--spacing-gutter', 'custom:spacing:8px')],
    'tailwind3',
  );
  expect(preset.name).toBe('tailwind.preset.json');
  const result = await postcss([
    tailwind({
      presets: [JSON.parse(preset.content)],
      content: [{ raw: '<div class="bg-action p-gutter"></div>' }],
    }),
  ]).process('@tailwind utilities;', { from: undefined });
  expect(result.css).toContain('background-color: var(--color-action)');
  expect(result.css).toContain('padding: var(--spacing-gutter)');
  expect(css.content).toContain('.dark, [data-theme="dark"]');
  expect(css.content).toContain('--brand-action: #7c94e0');
});
test('ambiguous utilities and prototype keys are rejected', () => {
  for (const format of ['shadcn', 'tailwind3'] as const)
    expect(() => frameworkFiles(plan, [token('--red'), token('--color-red')], format)).toThrow();
  expect(() => frameworkFiles(plan, [token('--__proto__')], 'tailwind3')).toThrow();
});
