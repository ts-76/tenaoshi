import { expect, test } from 'vite-plus/test';
import type { TraceDeclaration } from '@tenaoshi/core';
import { rankDeclarations } from '../../packages/overlay/src/react-editor/style-cascade.js';

function rank(...items: Partial<TraceDeclaration>[]) {
  return rankDeclarations({
    incomplete: false,
    rows: items.map((row) => ({
      file: 'app.css',
      property: 'width',
      value: '12px',
      important: false,
      conditions: [],
      media: null,
      selector: '.item',
      ...row,
    })),
  });
}

test('explains each competing declaration relative to the winner', () => {
  const result = rank(
    { selector: '#id' },
    { important: true, layerOrder: 0 },
    { important: true, layerOrder: 1 },
    { important: true, layerOrder: 0, selector: '.item.big' },
    { important: true, layerOrder: 0, selector: '.item.big' },
  );
  expect(result.map((x) => x.reason)).toEqual([
    'Importance',
    'Specificity',
    'Layer order',
    'Source order',
    'Source order',
  ]);
  expect(result.map((x) => x.status)).toEqual([
    'Overridden',
    'Overridden',
    'Overridden',
    'Overridden',
    'Applied',
  ]);
});

test('observes inline priority and the reversed important layer order', () => {
  expect(rank({ inline: true }, { selector: '#id' })[0].reason).toBe('Inline style');
  expect(rank({ inline: true }, { important: true })[1].status).toBe('Applied');
  expect(
    rank({ inline: true, important: true }, { layerOrder: 0, important: true })[0].status,
  ).toBe('Applied');
  expect(rank({ layerOrder: 0 }, {})[1].status).toBe('Applied');
  expect(rank({ layerOrder: 0, important: true }, { important: true })[0].status).toBe('Applied');
});

test('unknown active conditions block a verdict but inactive ones do not', () => {
  const rows = rank({ selector: ':where(#id).item' }, { selector: '.item:nth-child(2)' });
  expect(rows[0].score).toBe('0-1-0');
  expect(rows[1].score).toBeUndefined();
  expect(rows.every((x) => x.status === 'Unknown')).toBe(true);
  expect(rank({}, { uncertain: true })[0].status).toBe('Unknown');
  expect(rank({}, { uncertain: true, inactive: true }).map((x) => x.status)).toEqual([
    'Applied',
    'Inactive',
  ]);
  expect(rankDeclarations({ incomplete: true, rows: [rows[0].row] })[0].status).toBe('Unknown');
});

test('selector lists use the strongest matching arm and ignore unmatched IDs', () => {
  const [list, other] = rank(
    { selector: '#absent, .first, .first.last', matchedSelectors: ['.first', '.first.last'] },
    { selector: '.last' },
  );
  expect(list.score).toBe('0-2-0');
  expect(list.status).toBe('Applied');
  expect(other.reason).toBe('Specificity');
});
