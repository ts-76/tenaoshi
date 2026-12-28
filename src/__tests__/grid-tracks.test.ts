import { gridHandles, gridDelta } from '../../packages/overlay/src/react-editor/grid-drag.js';
import { inspectCssRule } from '../../packages/server/src/css-rule-mutations.js';
import { test, expect } from 'vite-plus/test';
import {
  explicitTrackCount,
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
  const rule = {
    file: 'app.css',
    selector: '.cards',
    media: null,
    cascade: { properties: ['grid-template-columns', 'row-gap', 'column-gap'], important: [] },
  };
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
    matchedRules: [rule, mobile.rule],
    cssHas: (d, k) => !!d.source.declarations[k],
    inlineHas: () => false,
  };
  expect(gridSource(ctx, 'gridTemplateColumns')).toEqual({
    rule: mobile.rule,
    value: '1fr',
    digest: 'a',
  });
  expect(gridSource(ctx, 'gap')).toBeUndefined();
  expect(gridSource(ctx, 'gridTemplateRows')).toBeUndefined();
  expect(gridSource({ ...ctx, rules: [base], matchedRules: [rule] }, 'gap')?.value).toBe('12px');
});

test('Grid Auto follows the winning declaration per property and never falls back from a read-only winner', () => {
  const make = (selector: string, value: string) => ({
    rule: {
      file: 'app.css',
      selector,
      media: null,
      cascade: { properties: ['grid-template-columns'], important: [] as string[] },
    },
    source: { file: 'app.css', digest: 'a', declarations: { 'grid-template-columns': value } },
  });
  const base = make('.cards', '80px 1fr');
  const strong = make('main .cards', '48px 1fr');
  const gap = {
    rule: {
      ...base.rule,
      media: '(max-width:480px)',
      matchesViewport: true,
      cascade: { properties: ['column-gap', 'row-gap'], important: [] },
    },
    source: { ...base.source, declarations: { gap: '8px' } },
  };
  const context: DestinationContext = {
    preferred: 'auto',
    width: 390,
    rules: [base, gap],
    matchedRules: [base.rule, gap.rule],
    cssHas: (d, k) => !!d.source.declarations[k],
    inlineHas: () => false,
  };
  expect(gridSource(context, 'gridTemplateColumns')?.rule).toEqual(base.rule);
  expect(gridSource(context, 'gap')?.rule).toEqual(gap.rule);
  const query = { ...base.rule, container: 'active' as const, cascadeOnly: true as const };
  const constrained = { ...context, matchedRules: [base.rule, gap.rule, query] };
  expect(gridSource(constrained, 'gridTemplateColumns')).toBeUndefined();
  expect(gridSource(constrained, 'gap')?.value).toBe('8px');
  expect(
    gridSource({ ...context, matchedRules: [query, base.rule] }, 'gridTemplateColumns')?.value,
  ).toBe('80px 1fr');
  const unknown = {
    ...query,
    container: 'unknown' as const,
    cascade: { properties: ['row-gap'], important: ['row-gap'] },
  };
  expect(gridSource({ ...context, matchedRules: [gap.rule, unknown] }, 'gap')).toBeUndefined();
  const ranked = { ...context, matchedRules: [strong.rule, base.rule, gap.rule] };
  expect(gridSource(ranked, 'gridTemplateColumns')).toBeUndefined();
  expect(gridSource({ ...ranked, rules: [strong, base, gap] }, 'gridTemplateColumns')?.value).toBe(
    '48px 1fr',
  );
  expect(
    gridSource(
      { ...ranked, rules: [make('main .cards', 'var(--tracks)'), base, gap] },
      'gridTemplateColumns',
    ),
  ).toBeUndefined();
  expect(
    gridSource(
      {
        ...ranked,
        matchedRules: [
          strong.rule,
          {
            ...base.rule,
            cascade: {
              properties: ['grid-template-columns'],
              important: ['grid-template-columns'],
            },
          },
        ],
        rules: [strong, base],
      },
      'gridTemplateColumns',
    )?.value,
  ).toBe('80px 1fr');
  expect(
    gridSource(
      {
        ...context,
        matchedRules: [
          gap.rule,
          { ...strong.rule, cascade: { properties: ['column-gap'], important: [] } },
        ],
      },
      'gap',
    ),
  ).toBeUndefined();
});

test('grid editing respects same-rule shorthand order and priority', () => {
  const rule = {
    file: 'app.css',
    selector: '.cards',
    media: null,
    cascade: { properties: ['grid-template-columns'], important: [] },
  };
  function columns(text: string) {
    const source = {
      file: rule.file,
      digest: 'a',
      ...inspectCssRule('.cards{' + text + '}', rule),
    };
    return gridSource(
      {
        preferred: 'auto',
        width: 390,
        rules: [{ rule, source }],
        matchedRules: [rule],
        cssHas: () => true,
        inlineHas: () => false,
      },
      'gridTemplateColumns',
    )?.value;
  }
  const col = 'grid-template-columns:80px 1fr';
  const shorthand = 'grid-template:50px / 48px 1fr';
  expect(columns(col + ';' + shorthand)).toBeUndefined();
  expect(columns(shorthand + ';' + col)).toBe('80px 1fr');
  expect(columns(col + ' !important;' + shorthand)).toBe('80px 1fr');
  expect(columns(shorthand + ' !important;' + col)).toBeUndefined();
  expect(columns(col + ';' + shorthand + ';' + shorthand)).toBeUndefined();
});

test('grid aliases respect priority independently on each axis', () => {
  const rule = { file: 'app.css', selector: '.cards', media: null };
  const { readOnly } = inspectCssRule(
    '.cards { row-gap: 2px !important; column-gap: 3px; gap: 4px; GRID-GAP: 5px; grid-column-gap: 6px; }',
    rule,
  );
  expect(readOnly).toEqual({
    gap: 'GRID-GAP overrides gap in this rule.',
    'column-gap': 'grid-column-gap overrides column-gap in this rule.',
  });
});

test('grid drag preserves flexible siblings and splits a two-value gap by axis', () => {
  const rule = {
    file: 'app.css',
    selector: '.cards',
    media: null,
    cascade: {
      properties: ['grid-template-columns', 'grid-template-rows', 'row-gap', 'column-gap'],
      important: [],
    },
  };
  const source = {
    file: rule.file,
    digest: 'test',
    declarations: {
      'grid-template-rows': '30px 1fr',
      'grid-template-columns': '80px 1fr',
      gap: '6px 12px',
    },
  };
  const context: DestinationContext = {
    preferred: 'auto',
    width: 390,
    rules: [{ rule, source }],
    matchedRules: [rule],
    cssHas: (d, k) => !!d.source.declarations[k],
    inlineHas: () => false,
  };
  const styles = {
    writingMode: 'horizontal-tb',
    transform: 'none',
    justifyContent: 'normal',
    alignContent: 'normal',
    paddingLeft: '10px',
    borderWidth: '1px 2px',
    gridTemplateColumns: '80px 200px',
    gridTemplateRows: '30px 40px',
    columnGap: '12px',
    rowGap: '6px',
  };
  expect(explicitTrackCount('0.5px 100px')).toBe(2);
  expect(explicitTrackCount('0 0.5fr repeat(2, minmax(0.5px, 1fr))')).toBe(4);
  expect(
    gridHandles(context, { ...styles, gridScrollLeft: '80', gridScrollTop: '10' }).map(
      (h) => h.position,
    ),
  ).toEqual([24, 12, 27, 21]);
  const handles = gridHandles(context, styles);
  expect(handles.map(({ label, position }) => [label, position])).toEqual([
    ['Column gap', 104],
    ['Column 1', 92],
    ['Row gap', 37],
    ['Row 1', 31],
  ]);
  expect(gridDelta(handles[1], 8, 0.5).value).toBe('96px 1fr');
  expect(gridDelta(handles[0], 8, 2).value).toBe('6px 16px');
  expect(gridDelta(handles[2], -20, 1).value).toBe('0px 12px');
  const shared = { ...handles[0], value: '12px', index: 0 };
  expect(gridDelta(shared, 8, 1).value).toBe('12px 20px');
  expect(gridDelta({ ...shared, axis: 'y' }, 8, 1).value).toBe('20px 12px');
  expect(gridDelta(shared, 0, 1).value).toBe('12px');
  expect(gridHandles({ ...context, cascadeIncomplete: true }, styles)).toEqual([]);
  expect(gridHandles(context, { ...styles, direction: 'rtl' })).toEqual([]);
  expect(
    gridHandles(context, { ...styles, gridTemplateColumns: '48px 200px' }).some(
      (h) => h.field === 'gridTemplateColumns',
    ),
  ).toBe(false);
  source.declarations['grid-template-columns'] = 'repeat(2, 80px)';
  const repeated = gridHandles(context, { ...styles, gridTemplateColumns: '80px 80px' }).filter(
    (h) => h.axis === 'x',
  );
  expect(repeated.map((h) => [h.label, h.position])).toEqual([['Column gap', 104]]);
  expect(gridDelta(repeated[0], 8, 1).value).toBe('6px 20px');
  expect(explicitTrackCount('repeat(3, minmax(10px, 1fr)) 12px')).toBe(4);
  for (const template of ['80px 80px', 'repeat(2, 80px)', 'repeat(2,  80px)']) {
    source.declarations['grid-template-columns'] = template;
    const implicit = gridHandles(context, { ...styles, gridTemplateColumns: '80px 80px 80px' });
    expect(implicit.filter((h) => h.axis === 'x')).toEqual([]);
    expect(implicit.some((h) => h.axis === 'y')).toBe(true);
  }
  source.declarations['grid-template-columns'] = 'repeat(2, 1fr)';
  expect(gridHandles(context, styles).filter((h) => h.axis === 'x')).toEqual([]);
  source.declarations['grid-template-columns'] = '1fr 200px';
  expect(gridHandles(context, styles).filter((h) => h.axis === 'x')).toEqual([]);
  source.declarations['grid-template-columns'] = '1fr 1fr';
  expect(gridHandles(context, styles).filter((h) => h.axis === 'x')).toEqual([]);
});
