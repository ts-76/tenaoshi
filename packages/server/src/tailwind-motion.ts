import { motionUtility } from '@tenaoshi/core';
import { parse } from '@babel/parser';
import * as t from '@babel/types';
import postcss from 'postcss';
import { z } from 'zod';

const frames = {
  'tenaoshi-fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
  'tenaoshi-rise-in': {
    from: { opacity: '0', translate: '0 12px' },
    to: { opacity: '1', translate: '0 0' },
  },
  'tenaoshi-pulse': { '50%': { opacity: '0.55' } },
};
const settings = z.strictObject({
  name: z.enum(['tenaoshi-fade-in', 'tenaoshi-rise-in', 'tenaoshi-pulse']),
  duration: z.number().int().min(100).max(60000),
  easing: z.enum(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']),
  loop: z.boolean(),
});
function reject(): never {
  throw Error('Choose an unprefixed static Tailwind theme with no conflicting animation.');
}

// Only insert into literal maps. Never import or run project configuration.
function config(source: string) {
  const body = parse(source, { sourceType: 'module', plugins: ['typescript'] }).program.body.filter(
    (n) => !t.isImportDeclaration(n) || n.importKind !== 'type',
  );
  if (body.length !== 1) reject();
  const node = body[0];
  let value: t.Node;
  if (t.isExportDefaultDeclaration(node)) value = node.declaration;
  else if (
    t.isExpressionStatement(node) &&
    t.isAssignmentExpression(node.expression, { operator: '=' }) &&
    t.isMemberExpression(node.expression.left, { computed: false }) &&
    t.isIdentifier(node.expression.left.object, { name: 'module' }) &&
    t.isIdentifier(node.expression.left.property, { name: 'exports' })
  )
    value = node.expression.right;
  else reject();
  while (t.isTSSatisfiesExpression(value) || t.isTSAsExpression(value)) value = value.expression;
  if (!t.isObjectExpression(value)) reject();
  return value;
}
function fields(node: t.ObjectExpression) {
  const result = new Map<string, t.Node>();
  for (const prop of node.properties) {
    if (!t.isObjectProperty(prop) || prop.computed || prop.shorthand) reject();
    const name = t.isIdentifier(prop.key)
      ? prop.key.name
      : t.isStringLiteral(prop.key)
        ? prop.key.value
        : reject();
    if (result.has(name) || name === '__proto__') reject();
    result.set(name, prop.value);
  }
  return result;
}
function add(source: string, keys: string[], value: object | string) {
  let node = config(source);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const map = fields(node);
    if (i === 0 && ['prefix', 'presets', 'corePlugins', 'blocklist'].some((k) => map.has(k)))
      reject();
    const next = map.get(key);
    if (next) {
      if (!t.isObjectExpression(next) || i === keys.length - 1) reject();
      node = next;
      continue;
    }
    for (let j = keys.length - 1; j > i; j--) value = { [keys[j]]: value };
    const at = node.start! + 1;
    return (
      source.slice(0, at) +
      ' ' +
      JSON.stringify(key) +
      ': ' +
      JSON.stringify(value) +
      (node.properties.length ? ', ' : ' ') +
      source.slice(at)
    );
  }
  return reject();
}

export function tailwindEntry(source: string): 3 | 4 | undefined {
  const root = postcss.parse(source);
  const rules = root.nodes.filter((t) => t.type === 'atrule');
  if (rules.some((n) => n.name === 'config')) return;
  if (rules.some((n) => n.name === 'import' && /^(['"])tailwindcss\1$/.test(n.params))) return 4;
  if (rules.some((n) => n.name === 'tailwind' && n.params === 'utilities')) return 3;
}

// Only reuse an exact animation/keyframes pair in the editable map.
// A name match alone is insufficient, as users may change the keyframes.
function timingOf(source: string, version: 3 | 4, preset: keyof typeof frames, name: string) {
  if (!source.includes(name)) return;
  let animation: string | undefined;
  if (version === 3) {
    function lookup(keys: string[]) {
      let node: t.Node | undefined = config(source);
      for (const key of keys) {
        if (!t.isObjectExpression(node)) return;
        node = fields(node).get(key);
      }
      return node;
    }
    const a = lookup(['theme', 'extend', 'animation', name]);
    const k = lookup(['theme', 'extend', 'keyframes', name]);
    if (
      !t.isStringLiteral(a) ||
      !t.isObjectExpression(k) ||
      lookup(['theme', 'animation', name]) ||
      lookup(['theme', 'keyframes', name])
    )
      return;
    const steps = fields(k);
    const expected = Object.entries(frames[preset]);
    if (steps.size !== expected.length) return;
    for (const [step, props] of expected) {
      const node = steps.get(step);
      if (!t.isObjectExpression(node)) return;
      const values = fields(node);
      if (values.size !== Object.keys(props).length) return;
      for (const [prop, value] of Object.entries(props)) {
        if (!t.isStringLiteral(values.get(prop), { value })) return;
      }
    }
    animation = a.value;
  } else {
    const root = postcss.parse(source);
    const theme = root.nodes.filter((n) => n.type === 'atrule' && n.name === 'theme');
    if (theme.length !== 1 || theme[0].type !== 'atrule' || theme[0].params || !theme[0].nodes)
      return;
    const tokens = theme[0].nodes.filter(
      (n) => n.type === 'decl' && n.prop === '--animate-' + name,
    );
    const rules = theme[0].nodes.filter(
      (n) => n.type === 'atrule' && n.name === 'keyframes' && n.params === name,
    );
    if (
      tokens.length !== 1 ||
      tokens[0].type !== 'decl' ||
      tokens[0].important ||
      rules.length !== 1 ||
      rules[0].type !== 'atrule'
    )
      return;
    const steps = Object.entries(frames[preset]);
    if (
      rules[0].nodes?.length !== steps.length ||
      !rules[0].nodes.every((rule, i) => {
        const [selector, props] = steps[i];
        return (
          rule.type === 'rule' &&
          rule.selector === selector &&
          rule.nodes.length === Object.keys(props).length &&
          rule.nodes.every(
            (d, j) =>
              d.type === 'decl' &&
              !d.important &&
              d.prop === Object.keys(props)[j] &&
              d.value === Object.values(props)[j],
          )
        );
      })
    )
      return;
    animation = tokens[0].value;
  }
  if (animation.startsWith(name + ' ')) return animation.slice(name.length + 1);
}

export function existingMotion(source: string, version: 3 | 4) {
  const existing: Record<string, string> = {};
  for (const name of Object.keys(frames) as (keyof typeof frames)[]) {
    const timing = timingOf(source, version, name, name);
    if (timing) existing[name] = timing;
  }
  return existing;
}

export function writeTailwindMotion(source: string, version: 3 | 4, input: unknown) {
  const data = settings.parse(input);
  const { name: preset, duration, easing, loop } = data;
  const name = motionUtility(data, existingMotion(source, version));
  const timing = duration + 'ms ' + easing + (loop ? ' infinite' : '');
  const animation = name + ' ' + timing;
  if (source.includes(name)) {
    if (timingOf(source, version, preset, name) === timing) return source;
    reject();
  }
  if (version === 3) {
    const first = add(source, ['theme', 'extend', 'keyframes', name], frames[preset]);
    return add(first, ['theme', 'extend', 'animation', name], animation);
  }
  if (tailwindEntry(source) !== 4) reject();
  const root = postcss.parse(source);
  const themes = root.nodes.filter((n) => n.type === 'atrule' && n.name === 'theme');
  if (themes.some((n) => n.type !== 'atrule' || n.params || !n.nodes) || themes.length > 1)
    reject();
  const css = Object.entries(frames[preset])
    .map(
      ([key, props]) =>
        key +
        ' { ' +
        Object.entries(props)
          .map(([prop, v]) => prop + ': ' + v + ';')
          .join(' ') +
        ' }',
    )
    .join('\n    ');
  const additions =
    '\n  --animate-' +
    name +
    ': ' +
    animation +
    ';\n  @keyframes ' +
    name +
    ' {\n    ' +
    css +
    '\n  }\n';
  if (!themes.length) return source + '\n@theme {' + additions + '}\n';
  const theme = themes[0];
  if (theme.type !== 'atrule') reject();
  theme.append(...postcss.parse(additions).nodes.slice());
  return root.toString();
}
export function motionPresets(source: string, version: 3 | 4, importedCss = '') {
  return Object.keys(frames).filter((name) => {
    // Reject names present anywhere in imported CSS before attempting a trial write.
    if (importedCss.includes(name)) return false;
    try {
      writeTailwindMotion(source, version, { name, duration: 600, easing: 'ease', loop: false });
      return true;
    } catch {
      return false;
    }
  });
}
