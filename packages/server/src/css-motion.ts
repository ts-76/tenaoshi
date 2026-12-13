import { isTailwindEntry } from './css-rule-mutations.js';
import postcss, { type Root, type Rule } from 'postcss';
import { z } from 'zod';

const presets = {
  'tenaoshi-fade-in': 'from { opacity: 0; } to { opacity: 1; }',
  'tenaoshi-rise-in': 'from { opacity: 0; translate: 0 12px; } to { opacity: 1; translate: 0 0; }',
  'tenaoshi-pulse': '50% { opacity: 0.55; }',
};
const preference = '(prefers-reduced-motion: no-preference)';
const marker = 'tenaoshi-motion';
const support = '(animation-timeline: view()) and (animation-range: entry 0% entry 100%)';
const input = z.strictObject({
  range: z
    .strictObject({ start: z.number().int().min(0), end: z.number().int().max(100) })
    .refine((r) => r.start < r.end)
    .optional(),
  selector: z
    .string()
    .max(256)
    .regex(/^\.[a-zA-Z_][\w-]*$/),
  name: z
    .string()
    .max(128)
    .regex(/^[a-zA-Z_][\w-]*$/),
  duration: z.number().int().min(100).max(60000),
  loop: z.boolean(),
  easing: z.enum(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']),
});

function inspect(root: Root, file: string, selector: string) {
  if (
    isTailwindEntry(root) ||
    !/\.css$/i.test(file) ||
    /\.module\.css$/i.test(file) ||
    !/^\.[a-zA-Z_][\w-]*$/.test(selector) ||
    root.nodes.filter((node) => node.type === 'rule' && node.selector === selector).length !== 1
  )
    throw Error('Choose a unique top-level class in plain CSS.');
  const names = new Map<string, number>();
  root.walkAtRules(/^(?:-webkit-)?keyframes$/i, (at) => {
    const name = at.params.replace(/^(['"])(.*)\1$/, '$2');
    names.set(name, (names.get(name) ?? 0) + 1);
  });
  const authored = root.nodes.flatMap((node) =>
    node.type === 'atrule' &&
    node.name === 'keyframes' &&
    node.nodes &&
    names.get(node.params) === 1 &&
    /^[a-zA-Z_][\w-]{0,127}$/.test(node.params) &&
    !/^(?:none|initial|inherit|unset|revert|revert-layer|default)$/i.test(node.params)
      ? [node.params]
      : [],
  );
  const available = [
    ...new Set([...Object.keys(presets).filter((name) => !names.has(name)), ...authored]),
  ];
  let owned: Rule | undefined;
  let current: z.infer<typeof input> | undefined;
  root.walkRules((rule) => {
    if (
      !rule.selectors.includes(selector) ||
      !rule.nodes.some((n) => n.type === 'decl' && /^(?:-webkit-)?animation(?:-|$)/i.test(n.prop))
    )
      return;
    // A nested .card belongs to its enclosing selector or scope. The live
    // preview checks which elements it matches, including on save. Only an
    // unscoped rule can be the class-wide rule that this writer owns.
    let ancestor = rule.parent;
    while (ancestor?.type === 'atrule') {
      if (ancestor.name.toLowerCase() === 'scope') return;
      ancestor = ancestor.parent;
    }
    if (ancestor?.type === 'rule') return;
    const scroll =
      rule.parent?.type === 'atrule' &&
      rule.parent.name === 'supports' &&
      rule.parent.params === support;
    const parent = scroll ? rule.parent?.parent : rule.parent;
    const [comment, ...decls] = rule.nodes;
    if (
      owned ||
      rule.selector !== selector ||
      parent?.type !== 'atrule' ||
      parent.name !== 'media' ||
      parent.params !== preference ||
      parent.parent !== root ||
      comment?.type !== 'comment' ||
      comment.text !== marker ||
      decls.length !== (scroll ? 7 : 4) ||
      !decls.every((n) => n.type === 'decl' && !n.important)
    )
      throw Error('This class already has authored CSS animation. Its rules are read-only.');
    const values = Object.fromEntries(
      decls.flatMap((n) => (n.type === 'decl' ? [[n.prop, n.value]] : [])),
    );
    const range = /^entry (\d+)% entry (\d+)%$/.exec(values['animation-range']);
    if (
      scroll &&
      (!range ||
        values['animation-timeline'] !== 'view()' ||
        values['animation-fill-mode'] !== 'both' ||
        values['animation-iteration-count'] !== '1')
    )
      throw Error('Review the externally modified scroll animation.');
    const parsed = input.safeParse({
      ...(scroll && range ? { range: { start: Number(range[1]), end: Number(range[2]) } } : {}),
      selector,
      name: values['animation-name'],
      duration: Number(/^(\d+)ms$/.exec(values['animation-duration'])?.[1]),
      loop: values['animation-iteration-count'] === 'infinite',
      easing: values['animation-timing-function'],
    });
    if (
      !parsed.success ||
      !['1', 'infinite'].includes(values['animation-iteration-count']) ||
      !authored.includes(parsed.data.name)
    )
      throw Error('The animation was changed externally. Review the stylesheet.');
    owned = rule;
    current = parsed.data;
  });
  return { owned, current, available, authored };
}

export function inspectMotion(root: Root, file: string, selector: string) {
  const { current, available, authored } = inspect(root, file, selector);
  return { current, available, authored };
}

export function writeMotion(source: string, file: string, value: unknown) {
  const data = input.parse(value);
  const root = postcss.parse(source);
  const { owned, available, authored } = inspect(root, file, data.selector);
  if (!available.includes(data.name)) throw Error('Choose an available keyframe name.');
  const values: Record<string, string> = {
    'animation-name': data.name,
    'animation-duration': data.duration + 'ms',
    'animation-iteration-count': !data.range && data.loop ? 'infinite' : '1',
    'animation-timing-function': data.easing,
    ...(data.range
      ? {
          'animation-timeline': 'view()',
          'animation-range': `entry ${data.range.start}% entry ${data.range.end}%`,
          'animation-fill-mode': 'both',
        }
      : {}),
  };
  // Append new definitions only. Existing keyframes may be shared by other selectors.
  const frames = authored.includes(data.name)
    ? ''
    : '\n@keyframes ' + data.name + ' { ' + presets[data.name as keyof typeof presets] + ' }\n';
  if (
    owned &&
    !!data.range !== (owned.parent?.type === 'atrule' && owned.parent.name === 'supports')
  ) {
    const wrapper = owned.parent!;
    owned.remove();
    if (wrapper.type === 'atrule' && wrapper.name === 'supports' && !wrapper.nodes.length)
      wrapper.remove();
    source = root.toString();
  } else if (owned) {
    for (const n of owned.nodes) if (n.type === 'decl') n.value = values[n.prop];
    return root.toString() + frames;
  }
  const declarations = Object.entries(values)
    .map(([key, v]) => '    ' + key + ': ' + v + ';')
    .join('\n');
  return (
    source +
    frames +
    '\n@media ' +
    preference +
    ' {\n  ' +
    (data.range ? '@supports ' + support + ' {\n  ' : '') +
    data.selector +
    ' {\n    /* ' +
    marker +
    ' */\n' +
    declarations +
    '\n  }\n' +
    (data.range ? '  }\n' : '') +
    '}\n'
  );
}
