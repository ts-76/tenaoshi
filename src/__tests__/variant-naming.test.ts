import { expect, test } from 'vite-plus/test';
import {
  componentCatalog,
  planMultiAxisConsolidation,
  suggestVariantAxis,
  suggestVariantGrids,
  standardizeComponents,
} from '../../packages/token-discovery/src/index.js';

const names = ['BlueSmall', 'BlueLarge', 'RedSmall', 'RedLarge'];
const source = {
  file: 'Pills.tsx',
  code:
    names
      .map(
        (name, i) =>
          'function ' +
          name +
          '(){return <span className="pill" style={{color:"' +
          (i < 2 ? 'blue' : 'red') +
          '",padding:' +
          (i % 2 ? 8 : 4) +
          ',gap:2}}>Info</span>}',
      )
      .join(' ') +
    ' export function GridPage(){return <><BlueSmall/><BlueLarge/><RedSmall/><RedLarge/></>}',
};
const catalog = componentCatalog([source]);
test('infer editable tone and size axes with labels mapped in candidate order', () => {
  const pairs = standardizeComponents(catalog).candidates;
  const find = (a: string, b: string) =>
    pairs.find((p) => p.left.name === a && p.right.name === b)!;
  expect(suggestVariantAxis(find('BlueLarge', 'RedLarge'))).toEqual({
    prop: 'tone',
    values: ['blue', 'red'],
  });
  expect(suggestVariantAxis(find('BlueLarge', 'BlueSmall'))).toEqual({
    prop: 'size',
    values: ['lg', 'sm'],
  });
  expect(suggestVariantAxis(find('BlueSmall', 'RedLarge')).prop).toBe('variant');
});
test('suggest complete grids only and keep each original call mapped to its styles', () => {
  const grids = suggestVariantGrids(catalog);
  expect(grids).toHaveLength(1);
  const result = planMultiAxisConsolidation([source], { ...grids[0], name: 'Pill' });
  expect(result.changes[0].content).toContain(
    '<Pill tone="blue" size="sm"/><Pill tone="blue" size="lg"/><Pill tone="red" size="sm"/><Pill tone="red" size="lg"/>',
  );
  expect(suggestVariantGrids({ ...catalog, skipped: 1 })).toEqual([]);
  expect(suggestVariantGrids({ ...catalog, components: catalog.components.slice(1) })).toEqual([]);
  expect(
    suggestVariantGrids(
      componentCatalog([{ ...source, code: source.code.replace('padding:4', 'padding:8') }]),
    ),
  ).toEqual([]);
});
