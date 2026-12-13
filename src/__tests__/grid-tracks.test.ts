import { test, expect } from 'vite-plus/test';
import {
  staticGridValue,
  gridSource,
} from '../../packages/overlay/src/react-editor/grid-tracks.js';
import type { DestinationContext } from '../../packages/overlay/src/react-editor/style-destinations.js';

test('keeps explicit grid units and rejects dynamic tracks and invalid gaps', () => {
  for (const value of ['120px 1fr', 'repeat(3, minmax(0, 1fr))', 'auto 20% 2rem'])
    expect(staticGridValue('gridTemplateColumns', value)).toBe(true);
  for (const value of [
    'var(--tracks)',
    'subgrid',
    'repeat(auto-fit, 2em)',
    '1fr; color:red',
    'calc(100% - 1px)',
  ])
    expect(staticGridValue('gridTemplateRows', value)).toBe(false);
  expect(staticGridValue('gap', '0 1em')).toBe(true);
  expect(staticGridValue('rowGap', '0 1em')).toBe(false);
  expect(staticGridValue('gap', '2fr')).toBe(false);
});

test('reads only static declarations from the active grid rule', () => {
  const rule = { file: 'app.css', selector: '.cards', media: null };
  const base = {
    rule,
    source: {
      file: rule.file,
      digest: 'a',
      declarations: { 'grid-template-columns': '1fr 1fr', gap: '12px' },
    },
  };
  const mobile = {
    rule: { ...rule, media: '(max-width:480px)', matchesViewport: true },
    source: { ...base.source, declarations: { 'grid-template-columns': '1fr', gap: 'var(--gap)' } },
  };
  const ctx: DestinationContext = {
    preferred: 'auto',
    width: 390,
    rules: [base, mobile],
    cssHas: (d, k) => !!d.source.declarations[k],
    inlineHas: () => false,
  };
  expect(gridSource(ctx, 'gridTemplateColumns')).toEqual({ rule: mobile.rule, value: '1fr' });
  expect(gridSource(ctx, 'gap')).toBeUndefined();
  expect(gridSource(ctx, 'gridTemplateRows')).toBeUndefined();
  expect(gridSource({ ...ctx, rules: [base] }, 'gap')?.value).toBe('12px');
});
