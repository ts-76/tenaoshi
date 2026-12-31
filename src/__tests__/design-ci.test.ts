import { test, expect } from 'vite-plus/test';
import { checkDesignSystem } from '../../packages/token-discovery/src/design-ci.js';
import {
  componentCatalog,
  organizeTokens,
  exportProject,
} from '../../packages/token-discovery/src/index.js';

function catalogFor(uses: number, candidates: number) {
  return componentCatalog([
    {
      file: 'App.tsx',
      code:
        'const Button=()=> <button className="cta"/>; const Screen=()=> <>' +
        '<Button/>'.repeat(uses) +
        '<button className="cta"/>'.repeat(candidates) +
        '</>',
    },
  ]);
}

test('use counts to distinguish regressions hidden by integer rounding', () => {
  const catalog = catalogFor(2, 1);
  const baseline = checkDesignSystem({ adoption: { catalog } }).adoption!.snapshot;
  expect(checkDesignSystem({ adoption: { catalog, minimum: 67 } }).passed).toBe(false);
  expect(checkDesignSystem({ adoption: { catalog, minimum: 66.66, baseline } }).passed).toBe(true);
  const next = catalogFor(201, 100);
  expect(
    checkDesignSystem({
      adoption: {
        catalog,
        baseline: checkDesignSystem({ adoption: { catalog: next } }).adoption!.snapshot,
      },
    }).adoption?.regressed,
  ).toBe(true);
  expect(checkDesignSystem({ adoption: { catalog: next, baseline } }).passed).toBe(true);
});
test('fail closed on missing samples, invalid thresholds, invalid baseline or incomplete input', () => {
  const catalog = catalogFor(1, 1);
  const baseline = checkDesignSystem({ adoption: { catalog } }).adoption!.snapshot;
  for (const patch of [
    { version: 2 },
    { uses: -1 },
    { candidates: 1.5 },
    { uses: 0, candidates: 0 },
    { extra: true },
  ])
    expect(() =>
      checkDesignSystem({ adoption: { catalog, baseline: { ...baseline, ...patch } } }),
    ).toThrow();
  for (const minimum of [-1, NaN, 101])
    expect(() => checkDesignSystem({ adoption: { catalog, minimum } })).toThrow();
  for (const sample of [
    catalogFor(0, 0),
    { ...catalog, limited: true },
    { ...catalog, skipped: 1 },
  ])
    expect(() => checkDesignSystem({ adoption: { catalog: sample } })).toThrow();
  expect(() => checkDesignSystem({})).toThrow();
});
test('gate public losses across brands independently of nonbreaking value changes', () => {
  const plan = organizeTokens([]);
  const tokens = [
    { id: 'a', level: 'primitive' as const, name: '--brand', light: 'custom:color:#ff0000' },
  ];
  const current = exportProject(plan, tokens).content;
  const previous = exportProject(plan, tokens, null, {
    active: 'Default',
    others: [{ name: 'Ocean', tokens, policy: null }],
  }).content;
  const result = checkDesignSystem({
    projects: { plan, current, previous },
    adoption: { catalog: catalogFor(1, 0), minimum: 100 },
  });
  expect(result.passed).toBe(false);
  expect(result.breaking).toMatchObject([{ kind: 'brand', brand: 'Ocean' }]);
  expect(
    checkDesignSystem({
      projects: { plan, current, previous: current.replace('#ff0000', '#00ff00') },
    }).passed,
  ).toBe(true);
  expect(() => checkDesignSystem({ projects: { plan, current, previous: '{}' } })).toThrow();
  expect(() =>
    checkDesignSystem({ projects: { plan: { ...plan, limited: true }, current, previous } }),
  ).toThrow();
});

test('separate template-inclusive adoption from JSX-only baselines', () => {
  const catalog = componentCatalog([
    { file: 'Action.vue', code: '<template><button class="cta"/></template>' },
    {
      file: 'Page.vue',
      code: '<script setup>import Action from "./Action.vue"</script><template><main><Action/><button class="cta"/></main></template>',
    },
  ]);
  const adoption = checkDesignSystem({ adoption: { catalog } }).adoption!;
  expect(adoption.snapshot).toMatchObject({ version: 2, uses: 1, candidates: 1 });
  expect(
    checkDesignSystem({ adoption: { catalog, baseline: adoption.snapshot, minimum: 50 } }).passed,
  ).toBe(true);
  expect(() =>
    checkDesignSystem({ adoption: { catalog: catalogFor(1, 1), baseline: adoption.snapshot } }),
  ).toThrow('Adoption scope changed');
});
