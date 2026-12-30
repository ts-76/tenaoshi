import { parse } from '@babel/parser';
import traverse from '@babel/traverse';
import * as t from '@babel/types';
import { componentCatalog, type ComponentDoc } from './components.js';
import type { DiscoverySource } from './index.js';

type Site = ComponentDoc['uses'][number];
export type ComponentMigration = { file: string; name: string; sites: Site[] };
type Edit = { start: number; end: number; text: string };
const parseModule = (text: string) =>
  parse(text, { sourceType: 'module', plugins: ['jsx', 'typescript'] });
const position = (site: Site) => JSON.stringify([site.file, site.line, site.column]);
export class UnsafeWrapperError extends Error {}
function unsafe(): never {
  throw new UnsafeWrapperError(
    'Only transparent JSX wrappers and unambiguous static matches can be migrated.',
  );
}

// The catalog recognizes visual similarities. Migration requires a stricter
// contract: a single forwarded props object, no extra attributes or children,
// and only local constant variant maps before the return.
export function wrapper(doc: ComponentDoc, program: t.Program) {
  const named = program.body.find((stmt) => {
    const node =
      t.isExportNamedDeclaration(stmt) || t.isExportDefaultDeclaration(stmt)
        ? stmt.declaration
        : stmt;
    return (
      (t.isFunctionDeclaration(node) && node.id?.name === doc.name) ||
      (t.isVariableDeclaration(node) &&
        node.kind === 'const' &&
        node.declarations.length === 1 &&
        t.isIdentifier(node.declarations[0].id, { name: doc.name }))
    );
  });
  const node =
    t.isExportNamedDeclaration(named) || t.isExportDefaultDeclaration(named)
      ? named.declaration
      : named;
  const fn = t.isVariableDeclaration(node) ? node.declarations[0].init : node;
  if (
    !doc.forwardsChildren ||
    (!t.isFunctionDeclaration(fn) &&
      !t.isArrowFunctionExpression(fn) &&
      !t.isFunctionExpression(fn)) ||
    fn.async ||
    fn.generator ||
    fn.params.length !== 1 ||
    fn.loc?.start.line !== doc.line ||
    fn.loc.start.column + 1 !== doc.column
  )
    unsafe();
  const props = new Set(doc.fields.flatMap((f) => (f.prop ? [f.prop] : [])));
  const param = fn.params[0];
  if (t.isObjectPattern(param)) {
    for (const item of param.properties) {
      if (t.isRestElement(item) && t.isIdentifier(item.argument, { name: 'props' })) continue;
      if (
        !t.isObjectProperty(item) ||
        item.computed ||
        !t.isIdentifier(item.key) ||
        !t.isIdentifier(item.value, { name: item.key.name }) ||
        !props.delete(item.key.name) ||
        ['children', 'key', 'ref', 'style', 'className', '__proto__'].includes(item.key.name)
      )
        unsafe();
    }
  } else if (!t.isIdentifier(param, { name: 'props' })) unsafe();
  if (props.size) unsafe();
  let root: t.Node | null | undefined = fn.body;
  if (t.isBlockStatement(root)) {
    for (const stmt of root.body.slice(0, -1)) {
      if (!t.isVariableDeclaration(stmt) || stmt.kind !== 'const') unsafe();
      for (const d of stmt.declarations) {
        const map = t.isTSAsExpression(d.init) ? d.init.expression : d.init;
        if (!t.isIdentifier(d.id) || !t.isObjectExpression(map)) unsafe();
        const seen = new Set<string>();
        for (const p of map.properties) {
          if (
            !t.isObjectProperty(p) ||
            p.computed ||
            (!t.isStringLiteral(p.value) && !t.isNumericLiteral(p.value))
          )
            unsafe();
          const key = t.isIdentifier(p.key)
            ? p.key.name
            : t.isStringLiteral(p.key)
              ? p.key.value
              : undefined;
          if (!key || key === '__proto__' || seen.has(key)) unsafe();
          seen.add(key);
        }
      }
    }
    const ret = root.body.at(-1);
    if (!t.isReturnStatement(ret)) unsafe();
    root = ret.argument;
  }
  if (
    !t.isJSXElement(root) ||
    root.children.length ||
    root.openingElement.attributes.filter((a) => t.isJSXSpreadAttribute(a)).length !== 1
  )
    unsafe();
  for (const attr of root.openingElement.attributes) {
    if (t.isJSXSpreadAttribute(attr)) continue;
    if (!t.isJSXIdentifier(attr.name) || !['className', 'style'].includes(attr.name.name)) unsafe();
  }
  return { declaration: named, attributes: root.openingElement.attributes };
}

export function relativeComponentImport(from: string, to: string, files: Map<string, string>) {
  const base = to.replace(/\.[jt]sx$/, '');
  const matches = [base, base + '/index']
    .flatMap((b) =>
      ['.tsx', '.jsx', '.js', '.ts', '.astro', '.vue', '.svelte'].map((ext) => b + ext),
    )
    .filter((file) => files.has(file));
  if (matches.length !== 1 || matches[0] !== to) unsafe();
  const parts = from.split('/').slice(0, -1);
  const path = base.split('/');
  while (parts.length && parts[0] === path[0] && path.length > 1) {
    parts.shift();
    path.shift();
  }
  return (parts.length ? '../'.repeat(parts.length) : './') + path.join('/');
}

function editsFor(element: t.JSXElement, doc: ComponentDoc, name: string, code: string): Edit[] {
  const edits: Edit[] = [];
  const values = new Map<string, string | number>();
  function add(key: string, node: t.Node | null | undefined) {
    if (!t.isStringLiteral(node) && !t.isNumericLiteral(node)) unsafe();
    values.set(key, node.value);
  }
  const open = element.openingElement;
  for (const attr of open.attributes) {
    if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name)) unsafe();
    const key = attr.name.name;
    if (
      ['ref', 'key', 'dangerouslySetInnerHTML', '__proto__'].includes(key) ||
      doc.fields.some((f) => f.prop === key)
    )
      unsafe();
    if (key !== 'className' && key !== 'style') continue;
    const value = t.isJSXExpressionContainer(attr.value) ? attr.value.expression : attr.value;
    if (key === 'className') add(key, value);
    else {
      if (!t.isObjectExpression(value)) unsafe();
      for (const prop of value.properties) {
        if (!t.isObjectProperty(prop) || !t.isIdentifier(prop.key) || prop.key.name === '__proto__')
          unsafe();
        add(prop.key.name, prop.value);
      }
    }
    if (/\/[*/]/.test(code.slice(attr.start!, attr.end!))) unsafe();
    const start = code[attr.start! - 1] === ' ' ? attr.start! - 1 : attr.start!;
    edits.push({ start, end: attr.end!, text: '' });
  }
  // Style order can affect shorthand/longhand precedence.
  const keys = [...values.keys()].filter((k) => k !== 'className');
  if (doc.fields.filter((f) => f.property !== 'className').some((f, i) => f.property !== keys[i]))
    unsafe();
  const axes = new Map<string, string[]>();
  for (const f of doc.fields) {
    if (!f.prop) continue;
    const prev = axes.get(f.prop);
    axes.set(
      f.prop,
      f.values
        .filter((v) => v.value === values.get(f.property) && (!prev || prev.includes(v.label)))
        .map((v) => v.label),
    );
  }
  let text = name;
  for (const [prop, labels] of axes) {
    if (labels.length !== 1 || !/^[\w-]{1,64}$/.test(labels[0]) || !/^[a-zA-Z_][\w]*$/.test(prop))
      unsafe();
    text += ' ' + prop + '="' + labels[0] + '"';
  }
  edits.push({ start: open.name.start!, end: open.name.end!, text });
  if (element.closingElement)
    edits.push({
      start: element.closingElement.name.start!,
      end: element.closingElement.name.end!,
      text: name,
    });
  return edits;
}

export function planComponentMigration(
  sources: DiscoverySource[],
  input: ComponentMigration,
  status?: { limited: boolean; skipped: number },
) {
  if (
    !/\.[jt]sx$/i.test(input.file) ||
    input.sites.some((site) => !/\.[jt]sx$/i.test(site.file)) ||
    status?.limited ||
    status?.skipped ||
    !input.sites.length ||
    input.sites.length > 100
  )
    unsafe();
  const files = new Map<string, string>();
  for (const s of sources) {
    const file = s.file.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
    if (files.has(file)) unsafe();
    files.set(file, 'code' in s ? s.code : s.css);
  }
  const catalog = componentCatalog(sources);
  const doc = catalog.components.find((c) => c.name === input.name && c.file === input.file);
  if (!doc?.adoption || doc.adoption.limited || catalog.skipped || catalog.limited) unsafe();
  const candidates = new Set(doc.adoption.candidates.map(position));
  const groups = new Map<string, Set<string>>();
  for (const site of input.sites) {
    const key = position(site);
    if (!candidates.delete(key)) throw Error('Component candidate changed. Refresh the catalog.');
    const list = groups.get(site.file) ?? new Set<string>();
    list.add(key);
    groups.set(site.file, list);
  }
  const definition = parseModule(files.get(doc.file)!);
  const module = definition.program;
  const { declaration } = wrapper(doc, module);
  traverse(definition, {
    Program(p) {
      const binding = p.scope.getBinding(doc.name);
      if (
        !binding?.constant ||
        binding.referencePaths.some(
          (ref) => ref.parentPath?.isMemberExpression() || ref.parentPath?.isAssignmentExpression(),
        )
      )
        unsafe();
    },
  });
  const changes = [];
  for (const [file, sites] of groups) {
    const before = files.get(file)!;
    const ast = parseModule(before);
    const edits: Edit[] = [];
    let name = doc.name;
    let imported: t.Node | undefined;
    if (file !== doc.file) {
      if (
        !doc.exportName ||
        !/^[$\w.-]+(?:\/[$\w.-]+)*$/.test(doc.file) ||
        doc.file.split('/').some((p) => p === '.' || p === '..')
      )
        unsafe();
      const path = relativeComponentImport(file, doc.file, files);
      for (const stmt of ast.program.body) {
        if (
          !t.isImportDeclaration(stmt) ||
          stmt.source.value !== path ||
          stmt.importKind === 'type'
        )
          continue;
        for (const spec of stmt.specifiers) {
          if (
            (t.isImportDefaultSpecifier(spec) && doc.exportName === 'default') ||
            (t.isImportSpecifier(spec) &&
              spec.importKind !== 'type' &&
              t.isIdentifier(spec.imported, { name: doc.exportName }))
          ) {
            name = spec.local.name;
            imported = spec;
          }
        }
      }
      if (!imported) {
        // Do not introduce a new dependency on a module with other executable code.
        if (
          module.body.length !== 1 ||
          module.directives.length ||
          ast.program.sourceType !== 'module' ||
          !ast.program.body.some((s) => t.isModuleDeclaration(s)) ||
          ast.program.body[0].leadingComments?.length ||
          before.includes('\\') ||
          before.split(/[^$\w]+/).includes(name) ||
          !/^[$\w]+$/.test(doc.exportName)
        )
          unsafe();
        const binding =
          doc.exportName === 'default'
            ? name
            : '{ ' + doc.exportName + (doc.exportName === name ? '' : ' as ' + name) + ' }';
        const index = ast.program.body[0].start!;
        const nl = before.includes('\r\n') ? '\r\n' : '\n';
        edits.push({
          start: index,
          end: index,
          text: 'import ' + binding + ' from ' + JSON.stringify(path) + ';' + nl,
        });
      }
    }
    if (!/^[A-Z][\w$]*$/.test(name)) unsafe();
    traverse(ast, {
      JSXElement(p) {
        const loc = p.node.loc!.start;
        if (!sites.delete(position({ file, line: loc.line, column: loc.column + 1 }))) return;
        const binding = p.scope.getBinding(name);
        if (file === doc.file) {
          if (
            !binding?.constant ||
            !binding.scope.path.isProgram() ||
            binding.path.node.start! < declaration!.start! ||
            binding.path.node.end! > declaration!.end! ||
            p.node.start! < declaration!.end!
          )
            unsafe();
        } else if (imported ? binding?.path.node !== imported : !!binding) unsafe();
        edits.push(...editsFor(p.node, doc, name, before));
      },
    });
    if (sites.size) unsafe();
    let content = '',
      cursor = 0;
    for (const e of edits.sort((a, b) => a.start - b.start)) {
      if (e.start < cursor) unsafe();
      content += before.slice(cursor, e.start) + e.text;
      cursor = e.end;
    }
    content += before.slice(cursor);
    parseModule(content);
    changes.push({ file, before, content });
  }
  return { changes, replacements: input.sites.length };
}
