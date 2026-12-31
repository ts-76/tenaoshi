import type { ComponentDoc } from './components.js';
import type { TokenFile } from './export.js';

// The only executable dependency is a static import of the sibling module.
// Never copy component bodies, examples, type annotations or expressions.
export function storybookFile(doc: ComponentDoc): TokenFile | undefined {
  const { name, exportName } = doc;
  const stem = /^([A-Za-z0-9_$-][\w$.-]*)\.[jt]sx$/i.exec(doc.file.split('/').pop()!)?.[1];
  if (
    !stem ||
    /\.stories$/i.test(stem) ||
    !exportName ||
    !/^[$A-Z_a-z][\w$]*$/.test(exportName) ||
    !/^[A-Z][\w$]*$/.test(name)
  )
    return;
  const binding = exportName === 'default' ? 'Component' : '{ ' + exportName + ' as Component }';
  const axes = new Map<string, string[]>();
  for (const field of doc.fields) {
    const key = field.prop;
    if (!key) continue;
    if (
      !/^[$A-Za-z_][\w$]{0,63}$/.test(key) ||
      [
        '__proto__',
        'prototype',
        'constructor',
        'children',
        'dangerouslySetInnerHTML',
        'key',
        'ref',
      ].includes(key)
    )
      return;
    const options = new Set(field.values.map((item) => item.label));
    const labels = axes.get(key)?.filter((label) => options.has(label)) ?? [...options];
    if (!labels.length || labels.some((label) => !/^[\w-]{1,64}$/.test(label))) return;
    axes.set(key, labels);
  }
  const args = Object.fromEntries([...axes].map(([key, labels]) => [key, labels[0]]));
  if (
    doc.forwardsChildren &&
    /^(button|a|label|span|p|div|h[1-6]|li|section|article)$/.test(doc.tag)
  )
    args.children = name;
  const argTypes = Object.fromEntries(
    [...axes].map(([key, options]) => [key, { control: 'select', options }]),
  );
  const json = (value: object) => JSON.stringify(value, null, 2).replaceAll('\n', '\n  ');
  const lines = [
    'import ' + binding + ' from ' + JSON.stringify('./' + stem) + ';',
    '',
    'export default {',
    '  component: Component,',
    '  args: ' + json(args) + ',',
    '  argTypes: ' + json(argTypes) + ',',
    '};',
    '',
    'export const Default = {};',
  ];
  // Change one axis per story. All combinations remain available through Controls.
  let index = 0;
  for (const [key, labels] of axes) {
    for (const label of labels.slice(1)) {
      lines.push(
        '',
        'export const Variant' +
          ++index +
          ' = ' +
          JSON.stringify({ name: key + ' · ' + label, args: { [key]: label } }, null, 2) +
          ';',
      );
    }
  }
  return { name: name + '.stories.tsx', content: lines.join('\n') + '\n' };
}
