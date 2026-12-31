import { expect, test } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import {
  planMultiAxisConsolidation,
  type MultiAxisConsolidation,
} from '../../packages/token-discovery/src/multi-axis.js';
import { planVariantConsolidation } from '../../packages/token-discovery/src/variant-consolidation.js';

const selection: MultiAxisConsolidation = {
  name: 'SharedPill',
  file: 'Pills.tsx',
  members: ['BlueSmall', 'BlueLarge', 'RedSmall', 'RedLarge'],
  axes: [
    { prop: 'tone', values: ['blue', 'red'] },
    { prop: 'size', values: ['sm', 'lg'] },
  ],
};
function fixture(members: string[]) {
  return (
    [...members]
      .reverse()
      .map(
        (name) =>
          'function ' +
          name +
          '(){return <span className="pill" style={{color:"' +
          (name.startsWith('Blue') ? 'blue' : 'red') +
          '",padding:' +
          (name.endsWith('Small') ? 4 : 8) +
          ',gap:2}}>Info</span>}',
      )
      .join('\n') +
    '\nexport function Pills(){return <>' +
    members.map((name) => '<' + name + '/>').join('') +
    '</>}'
  );
}
const code = fixture(selection.members);
function plan(source = code, options = selection) {
  return planMultiAxisConsolidation([{ file: options.file, code: source }], options);
}
test('map four original calls by grid coordinates regardless of declaration order', () => {
  const result = plan();
  expect(result.replacements).toBe(4);
  const { file, content } = result.changes[0];
  expect(content).toContain('tone: "blue" | "red"; size: "sm" | "lg"');
  expect(content).toContain(
    '<SharedPill tone="blue" size="sm"/><SharedPill tone="blue" size="lg"/><SharedPill tone="red" size="sm"/><SharedPill tone="red" size="lg"/>',
  );
  const doc = componentCatalog([{ file, code: content }]).components.find(
    (d) => d.name === selection.name,
  )!;
  expect(doc.fields).toContainEqual({
    property: 'color',
    prop: 'tone',
    values: [
      { label: 'blue', value: 'blue' },
      { label: 'red', value: 'red' },
    ],
  });
  expect(doc.fields).toContainEqual({
    property: 'padding',
    prop: 'size',
    values: [
      { label: 'sm', value: 4 },
      { label: 'lg', value: 8 },
    ],
  });
  expect(doc.api?.diagnostics).toEqual([]);
  expect(doc.uses).toHaveLength(4);
});
test('reject interacting, absent or incomplete axes, private reference leaks and collisions', () => {
  for (const source of [
    code.replace('padding:8', 'padding:7'),
    code.replaceAll('padding:8', 'padding:4'),
    code.replace('<BlueLarge/>', ''),
    code.replace('<BlueSmall/>', '<BlueSmall {...props}/>'),
    code.replace('>Info', '>Other'),
    code + ';export { BlueLarge }',
    code.replaceAll('>Info', '>{tone}'),
  ])
    expect(() => plan(source)).toThrow();
  expect(() =>
    plan(code, { ...selection, members: ['RedLarge', 'BlueSmall', 'RedSmall', 'BlueLarge'] }),
  ).toThrow();
  expect(() =>
    plan(code, { ...selection, axes: [selection.axes[0], selection.axes[0]] }),
  ).toThrow();
});
test('single axis labels follow selected sides and unsafe property names or values are rejected', () => {
  const left = 'BlueSmall',
    right = 'RedSmall';
  const pair = { file: 'Pair.jsx', left, right, name: 'Pill' };
  const sources = [{ file: pair.file, code: fixture([left, right]) }];
  const result = planVariantConsolidation(sources, pair, {
    prop: 'tone',
    values: ['info', 'high-risk'],
  });
  expect(result.changes[0].content).toContain('<Pill tone="info"/><Pill tone="high-risk"/>');
  expect(result.changes[0].content).toContain('"high-risk": "red"');
  expect(result.changes[0].content).not.toContain('as const');
  expect(
    planVariantConsolidation(sources, pair, { prop: 'color', values: ['blue', 'red'] }).changes[0]
      .content,
  ).toContain('<Pill color="blue"/>');
  for (const prop of ['key', 'ref', 'class', 'variantValue1', 'props', 'tone.x', 'x"', 'default'])
    expect(() =>
      planVariantConsolidation(sources, pair, { prop, values: ['one', 'two'] }),
    ).toThrow();
  for (const label of ['', 'one', 'x"', '__proto__', 'a/b'])
    expect(() =>
      planVariantConsolidation(sources, pair, { prop: 'tone', values: ['one', label] }),
    ).toThrow();
});
