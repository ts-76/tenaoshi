import { parse } from '@babel/parser';
import traverse from '@babel/traverse';
import * as t from '@babel/types';
import { publicBindings, usesBinding } from './component-compatibility.js';
import { catalogWithOwners } from './components.js';

type Source = { file: string; css: string };
type Edit = { start: number; end: number; text: string };
const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
const propName = (s: string) =>
  /^[A-Za-z_$][\w$-]{0,127}$/.test(s) &&
  ![
    'children',
    'key',
    'ref',
    '__proto__',
    'constructor',
    'prototype',
    'dangerouslySetInnerHTML',
    '__source',
    '__self',
  ].includes(s);
const label = (s: string) => /^[A-Za-z0-9_ .:/-]{1,128}$/.test(s) && !!s.trim();
function invalid(): never {
  throw Error('Invalid component migration rule.');
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function replacements(input: unknown, valid: (key: string) => boolean) {
  const entries = Object.entries(record(input));
  if (!entries.length || entries.length > 64) invalid();
  const result = new Map<string, string>();
  for (const [key, to] of entries) {
    if (!valid(key) || typeof to !== 'string' || !valid(to)) invalid();
    result.set(key, to);
  }
  for (const to of result.values()) if (result.has(to)) invalid();
  return result;
}
function readRule(input: unknown) {
  const rule = record(input);
  const { file, component } = rule;
  if (
    Object.keys(rule).some((k) => !['file', 'component', 'props', 'variants'].includes(k)) ||
    typeof file !== 'string' ||
    !/\.[jt]sx$/i.test(file) ||
    file.length > 4096 ||
    /[\p{Cc}]/u.test(file) ||
    typeof component !== 'string' ||
    !/^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]{0,127}$/u.test(component)
  )
    invalid();
  const props = Object.hasOwn(rule, 'props')
    ? replacements(rule.props, propName)
    : new Map<string, string>();
  const variants = new Map<string, Map<string, string>>();
  const destinations = new Set(props.values());
  if (destinations.size !== props.size) invalid();
  if (Object.hasOwn(rule, 'variants')) {
    for (const [key, choices] of Object.entries(record(rule.variants))) {
      if (!propName(key) || destinations.has(key)) invalid();
      variants.set(key, replacements(choices, label));
    }
    if (!variants.size || variants.size > 64) invalid();
  }
  if (!variants.size && !props.size) invalid();
  return { file: normalize(file), component, props, variants };
}

// Keep an opening tag atomic. A spread or conflicting destination may change
// which prop wins. Never move a dynamic variant onto a renamed prop.
function editsFor(node: t.JSXOpeningElement, rule: ReturnType<typeof readRule>) {
  const attrs = new Map<string, t.JSXAttribute>();
  for (const attr of node.attributes) {
    if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name) || attrs.has(attr.name.name))
      return [];
    attrs.set(attr.name.name, attr);
  }
  const edits: Edit[] = [];
  for (const [key, attr] of attrs) {
    const target = rule.props.get(key);
    if (target) {
      if (attrs.has(target)) return [];
      edits.push({ start: attr.name.start!, end: attr.name.end!, text: target });
    }
    const choices = rule.variants.get(key);
    if (!choices) continue;
    const literal = t.isJSXExpressionContainer(attr.value) ? attr.value.expression : attr.value;
    if (!t.isStringLiteral(literal) || literal.loc!.start.line !== literal.loc!.end.line) return [];
    const value = choices.get(literal.value);
    if (value) edits.push({ start: literal.start! + 1, end: literal.end! - 1, text: value });
  }
  return edits;
}

/** Match public bindings using the same local and relative import resolution
 * as the component catalog. Counts reflect individual name and value edits. */
export function migrateComponentProps(
  sources: Source[],
  input: unknown,
  options: {
    /** Include unparsed module paths to guard against ambiguous imports. */ moduleFiles?: Iterable<string>;
  } = {},
) {
  const rule = readRule(input);
  const originals = new Map<string, Source>();
  for (const source of sources) {
    const file = normalize(source.file);
    if (originals.has(file)) throw Error('Duplicate migration source.');
    originals.set(file, source);
  }
  const catalog = catalogWithOwners(sources, undefined, options.moduleFiles, 'migration');
  if (catalog.skipped || catalog.limited)
    throw Error('Component migration requires a complete scan.');
  const doc = catalog.components.find(
    (d) => d.file === rule.file && publicBindings(d).includes(rule.component),
  );
  if (!doc) throw Error('Component export not found.');
  if (!doc.root) return { files: [], count: 0 };
  const targets = new Map<string, Set<string>>();
  for (const site of doc.uses) {
    if (!usesBinding(doc, site, rule.component)) continue;
    const group = targets.get(site.file) ?? new Set<string>();
    group.add(site.line + ':' + site.column);
    targets.set(site.file, group);
  }
  const files: (Source & { count: number })[] = [];
  let count = 0;
  for (const [path, sites] of targets) {
    if (!/\.[jt]sx$/i.test(path)) continue;
    const { file, css } = originals.get(path)!;
    const options: Parameters<typeof parse>[1] = {
      sourceType: 'unambiguous',
      plugins: ['jsx', 'typescript'],
    };
    const edits: Edit[] = [];
    traverse(parse(css, options), {
      JSXOpeningElement(p) {
        const start = p.node.loc!.start;
        if (!sites.has(start.line + ':' + (start.column + 1))) return;
        const tag = p.node.name;
        const id = t.isJSXMemberExpression(tag) ? tag.object : tag;
        if (!t.isJSXIdentifier(id)) return;
        const binding = p.scope.getBinding(id.name);
        if (binding && !binding.constantViolations.length) edits.push(...editsFor(p.node, rule));
      },
    });
    if (!edits.length) continue;
    let next = '',
      cursor = 0;
    for (const edit of edits.sort((a, b) => a.start - b.start)) {
      next += css.slice(cursor, edit.start) + edit.text;
      cursor = edit.end;
    }
    next += css.slice(cursor);
    parse(next, options);
    files.push({ file, css: next, count: edits.length });
    count += edits.length;
  }
  return { files, count };
}
