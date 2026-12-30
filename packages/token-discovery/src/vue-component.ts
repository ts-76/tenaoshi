import type { ComponentDoc } from './components.js';
import { portableFields } from './portable-fields.js';

const literal = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');

// Emit only catalog literals. Vue consumes declared variant props separately
// from attrs, and mergeProps combines caller classes, listeners and styles.
export function vueComponent(doc: ComponentDoc): string {
  const { axes, fields } = portableFields(doc);
  const tables: string[] = [];
  const styles: string[] = [];
  let classes = '';
  for (const field of fields) {
    let value = literal(field.value);
    if (field.prop) {
      const table = 'choices' + tables.length;
      tables.push('const ' + table + ' = { __proto__: null, ...' + literal(field.choices) + ' };');
      value = table + '[props[' + literal(field.prop) + ']]';
    }
    if (field.property === 'className') classes = value;
    else styles.push(literal(field.property) + ': ' + value);
  }
  const props = Object.entries(axes).map(
    ([name, labels]) =>
      literal(name) +
      ': { type: String, required: true, validator: value => ' +
      literal(labels) +
      '.includes(value) }',
  );
  const attrs = [
    ...(classes ? ['class: ' + classes] : []),
    ...(styles.length ? ['style: { ' + styles.join(', ') + ' }'] : []),
  ];
  return [
    'import { defineComponent, h, mergeProps } from "vue";',
    ...tables,
    '',
    'export default defineComponent({',
    '  name: ' + literal(doc.name) + ',',
    '  inheritAttrs: false,',
    '  props: { ' + props.join(', ') + ' },',
    '  setup(props, { attrs, slots }) {',
    '    return () => h(' +
      literal(doc.tag) +
      ', mergeProps({ ' +
      attrs.join(', ') +
      ' }, attrs), slots.default?.());',
    '  },',
    '});',
    '',
  ].join('\n');
}
