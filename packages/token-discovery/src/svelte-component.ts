import type { ComponentDoc } from './components.js';
import { portableFields } from './portable-fields.js';

// Keep all project strings in JS literals. A raw closing tag ends the script
// even when it occurs inside a quoted string.
function literal(value: unknown) {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

function cssName(key: string) {
  return key.startsWith('--')
    ? key
    : key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()).replace(/^ms-/, '-ms-');
}

/** Emit a Svelte 5 wrapper from a reviewed native component. */
export function svelteComponent(doc: ComponentDoc): string {
  const { axes, fields } = portableFields(doc);
  const props = Object.keys(axes);
  const bindings = props.map((p, i) => literal(p) + ': axis' + i);
  const script: string[] = [];
  const attributes: string[] = [];
  for (const [i, field] of fields.entries()) {
    const id = 'field' + i;
    let expression = id;
    if (field.prop && field.choices) {
      script.push('const ' + id + ' = new Map(' + literal(Object.entries(field.choices)) + ');');
      expression += '.get(axis' + props.indexOf(field.prop) + ')';
    } else {
      script.push('const ' + id + ' = ' + literal(field.value) + ';');
    }
    if (field.property === 'className') {
      bindings.push('class: extraClass');
      attributes.push('class={[' + expression + ', extraClass]}');
    } else {
      attributes.push('style:' + cssName(field.property) + '={' + expression + '}');
    }
  }
  return [
    '<script>',
    '  let { ' + ['children', ...bindings, '...attrs'].join(', ') + ' } = $props();',
    ...script.map((line) => '  ' + line),
    '</script>',
    '',
    '<' + [doc.tag, '{...attrs}', ...attributes].join(' ') + '>',
    '  {@render children?.()}',
    '</' + doc.tag + '>',
    '',
  ].join('\n');
}
