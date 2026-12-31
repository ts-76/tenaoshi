import { test, expect } from 'vite-plus/test';
import { reconcileFigma } from '../../packages/token-discovery/src/figma-reconcile.js';
import { exportTokens } from '../../packages/token-discovery/src/export.js';
import { figmaSyncPlan } from '../../packages/token-discovery/src/figma-sync.js';
import type { DraftToken, TokenPlan } from '../../packages/token-discovery/src/organize.js';
const plan: TokenPlan = { entries: [], usage: null, step: null, limited: false, skipped: 0 };
const draft: DraftToken[] = [
  { id: 'a', name: '--space-a', level: 'primitive', light: 'custom:spacing:8px' },
];
const baseline = JSON.parse(exportTokens(plan, draft, 'figma')[0].content);
const ref = (id: string) => ({ type: 'VARIABLE_ALIAS', id });
function variable(id: string, name: string, l: unknown, d: unknown) {
  return { id, name, resolvedType: 'FLOAT', variableCollectionId: 'c', valuesByMode: { l, d } };
}
function remote(...items: ReturnType<typeof variable>[]) {
  return {
    meta: {
      variableCollections: {
        c: {
          id: 'c',
          name: 'Tenaoshi',
          modes: [
            { modeId: 'l', name: 'Light' },
            { modeId: 'd', name: 'Dark' },
          ],
        },
      },
      variables: Object.fromEntries(items.map((v) => [v.id, v])),
    },
  };
}
const space = (l: number, d: number) => remote(variable('x', 'primitive/space-a', l, d));
test('merge independent edits, keeping reviewed outgoing changes only', () => {
  const current = [{ ...draft[0], dark: 'custom:spacing:12px' }];
  const figma = space(16, 8);
  const result = reconcileFigma(plan, current, figma, baseline);
  expect(result.changes.map((c) => c.kind)).toEqual(['pull', 'push']);
  expect(result.tokens).toEqual([{ ...current[0], light: 'custom:spacing:16px' }]);
  expect(figmaSyncPlan(JSON.parse(result.file!.content), figma).changes).toEqual([
    { name: 'primitive/space-a', mode: 'dark', before: 8, after: 12 },
  ]);
});
test('unknown base and simultaneous edits require explicit resolution, preserving inherited dark', () => {
  for (const base of [undefined, baseline]) {
    const current = [{ ...draft[0], light: 'custom:spacing:12px' }];
    const figma = space(16, 12);
    const pending = reconcileFigma(plan, current, figma, base);
    expect(pending.changes[0].kind).toBe('conflict');
    expect(pending.file).toBeUndefined();
    expect(pending.tokens).toBeUndefined();
    const pull = reconcileFigma(plan, current, figma, base, { '--space-a:light': 'figma' });
    expect(pull.tokens).toEqual([
      { ...current[0], light: 'custom:spacing:16px', dark: 'custom:spacing:12px' },
    ]);
    expect(
      reconcileFigma(plan, current, figma, base, { '--space-a:light': 'draft' }).tokens,
    ).toEqual(current);
  }
});
test('map Figma aliases through names to draft IDs and preserve remote-only variables', () => {
  const rows: DraftToken[] = [
    ...draft,
    { ...draft[0], id: 'b', name: '--space-b' },
    { id: 'c', level: 'semantic', name: '--gap', light: 'a' },
  ];
  const figma = remote(
    variable('x', 'primitive/space-a', 8, 8),
    variable('y', 'primitive/space-b', 8, 8),
    variable('z', 'semantic/gap', ref('y'), ref('x')),
    variable('zz', 'extra', 2, 3),
  );
  const merged = reconcileFigma(plan, rows, figma, undefined, { '--gap:light': 'figma' });
  expect(merged.tokens![2]).toEqual({ ...rows[2], light: 'b', dark: 'a' });
  expect(figmaSyncPlan(JSON.parse(merged.file!.content), figma).changes).toEqual([]);
});
test('new draft values can be pushed but missing or invalid remote values cannot be pulled', () => {
  expect(reconcileFigma(plan, draft, remote()).changes.every((c) => c.kind === 'create')).toBe(
    true,
  );
  for (const figma of [remote(), space(-1, 8)])
    expect(() =>
      reconcileFigma(plan, draft, figma, undefined, { '--space-a:light': 'figma' }),
    ).toThrow();
  expect(() => reconcileFigma(plan, draft, {}, {})).toThrow();
  expect(reconcileFigma(plan, draft, space(8, 8)).changes).toEqual([]);
});
test('preserve both modes of normalized RGBA when modes are resolved independently', () => {
  const color = { r: 1, g: 0, b: 0, a: 0.5 };
  const figma = remote(variable('x', 'primitive/accent', color, color));
  figma.meta.variables.x.resolvedType = 'COLOR';
  const rows: DraftToken[] = [{ ...draft[0], name: '--accent', light: 'custom:color:#ffffff' }];
  const result = reconcileFigma(plan, rows, figma, undefined, {
    '--accent:light': 'figma',
    '--accent:dark': 'draft',
  });
  expect(result.tokens![0]).toMatchObject({
    light: 'custom:color:rgb(255 0 0 / 0.5)',
    dark: 'custom:color:#ffffff',
  });
  expect(figmaSyncPlan(JSON.parse(result.file!.content), figma).changes.map((c) => c.mode)).toEqual(
    ['dark'],
  );
});

test('FLOAT pulls keep the line-height unit of each mode, including inherited dark', () => {
  const line = (value: string) => 'custom:line-height:' + value;
  const leading = { ...draft[0], name: '--leading', light: line('24px') };
  const base = JSON.parse(exportTokens(plan, [leading], 'figma')[0].content);
  const figma = remote(variable('x', 'primitive/leading', 28, 24));
  const result = reconcileFigma(plan, [leading], figma, base);
  expect(result.tokens).toEqual([{ ...leading, light: line('28px'), dark: line('24px') }]);
  expect(exportTokens(plan, result.tokens!, 'css')[0].content).toContain('--leading: 28px');
  expect(reconcileFigma(plan, result.tokens!, figma).changes).toEqual([]);

  const mixed = remote(variable('x', 'primitive/leading', 28, 1.6));
  const selected = reconcileFigma(plan, [{ ...leading, dark: line('1.5') }], mixed, undefined, {
    '--leading:light': 'figma',
    '--leading:dark': 'figma',
  });
  expect(selected.tokens).toEqual([{ ...leading, light: line('28px'), dark: line('1.6') }]);
  expect(reconcileFigma(plan, selected.tokens!, mixed).changes).toEqual([]);
});
