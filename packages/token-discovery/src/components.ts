import { templateUsage } from './sfc-api.js';
import { apiDeclarations, apiUsage, checkApi, type ComponentApi } from './component-api.js';
import { adoptionScanner, type ComponentAdoption } from './component-adoption.js';
import { isTemplate, templateDoc } from './templates.js';
import { parse } from '@babel/parser';
import traverse from '@babel/traverse';
import * as t from '@babel/types';
import type { DiscoverySource } from './index.js';

type Location = { file: string; line: number; column: number };
export type ComponentUse = Location & {
  /** Absent for the primary export, null for a private local binding. */
  binding?: string | null;
};
type Field = {
  property: string;
  prop?: string;
  values: { label: string; value: string | number }[];
};
export type ComponentDoc = Location & {
  name: string;
  api?: ComponentApi;
  dependencies?: { file: string; name: string; uses: number }[];
  adoption?: ComponentAdoption;
  exportName?: string;
  exportAliases?: string[];
  forwardsChildren?: boolean;
  signature: string;
  example: string;
  fields: Field[];
  tag: string;
  root?: { line: number; column: number };
  uses: ComponentUse[];
  duplicates: string[];
};
export type ComponentCatalog = { components: ComponentDoc[]; skipped: number; limited: boolean };

function location(file: string, node: t.Node) {
  return { file, line: node.loc!.start.line, column: node.loc!.start.column + 1 };
}
function returnsJsx(node: t.Expression): boolean {
  return (
    t.isJSXElement(node) ||
    t.isJSXFragment(node) ||
    (t.isConditionalExpression(node) && (returnsJsx(node.consequent) || returnsJsx(node.alternate)))
  );
}

function sample(fn: t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression) {
  const statements = t.isBlockStatement(fn.body) ? fn.body.body : [];
  const root = t.isBlockStatement(fn.body)
    ? statements.find(t.isReturnStatement)?.argument
    : fn.body;
  // A conditional can establish a public API, but no single branch describes
  // the root element, style fields or forwarding contract for all renders.
  if (t.isConditionalExpression(root) && returnsJsx(root))
    return { fields: [], tag: '', truncated: false, root: undefined };
  if (!t.isJSXElement(root) && !t.isJSXFragment(root)) return;
  const fields: Field[] = [];
  let truncated = false;
  const tag =
    t.isJSXElement(root) && t.isJSXIdentifier(root.openingElement.name)
      ? root.openingElement.name.name
      : '';
  const first = fn.params[0];
  const props = new Set(
    t.isObjectPattern(first)
      ? first.properties.flatMap((p) =>
          t.isObjectProperty(p) &&
          t.isIdentifier(p.key) &&
          t.isIdentifier(p.value, { name: p.key.name })
            ? [p.key.name]
            : [],
        )
      : [],
  );
  function add(property: string, node: t.Node) {
    if (fields.length >= 32) {
      truncated = true;
      return;
    }
    if (t.isNumericLiteral(node) || t.isStringLiteral(node)) {
      if (String(node.value).length <= 256)
        fields.push({ property, values: [{ label: '', value: node.value }] });
      return;
    }
    if (
      !t.isMemberExpression(node) ||
      !node.computed ||
      !t.isIdentifier(node.property) ||
      !props.has(node.property.name) ||
      !t.isIdentifier(node.object)
    )
      return;
    const name = node.object.name;
    const decl = statements
      .flatMap((s) => (t.isVariableDeclaration(s) && s.kind === 'const' ? s.declarations : []))
      .find((d) => t.isIdentifier(d.id, { name }));
    const map = t.isTSAsExpression(decl?.init) ? decl.init.expression : decl?.init;
    if (!t.isObjectExpression(map) || !map.properties.length || map.properties.length > 100) return;
    const values: Field['values'] = [];
    for (const p of map.properties) {
      if (
        !t.isObjectProperty(p) ||
        p.computed ||
        (!t.isStringLiteral(p.value) && !t.isNumericLiteral(p.value)) ||
        String(p.value.value).length > 256
      )
        return;
      const label = t.isStringLiteral(p.key)
        ? p.key.value
        : t.isIdentifier(p.key)
          ? p.key.name
          : '';
      if (!/^[\w-]{1,64}$/.test(label)) return;
      values.push({ label, value: p.value.value });
    }
    fields.push({ property, prop: node.property.name, values });
  }
  if (t.isJSXElement(root))
    for (const attr of root.openingElement.attributes) {
      if (!t.isJSXAttribute(attr) || !attr.value) continue;
      const value = t.isJSXExpressionContainer(attr.value) ? attr.value.expression : attr.value;
      if (t.isJSXIdentifier(attr.name, { name: 'className' })) add('className', value);
      if (t.isJSXIdentifier(attr.name, { name: 'style' }) && t.isObjectExpression(value)) {
        for (const item of value.properties)
          if (t.isObjectProperty(item) && !item.computed && t.isIdentifier(item.key))
            add(item.key.name, item.value);
      }
    }
  return {
    fields,
    tag,
    truncated,
    ...(t.isJSXElement(root) &&
    root.openingElement.attributes.some(
      (attr) => t.isJSXSpreadAttribute(attr) && t.isIdentifier(attr.argument, { name: 'props' }),
    ) &&
    (t.isIdentifier(first, { name: 'props' }) ||
      (t.isObjectPattern(first) &&
        first.properties.some(
          (p) => t.isRestElement(p) && t.isIdentifier(p.argument, { name: 'props' }),
        )))
      ? { forwardsChildren: true }
      : {}),
    root: root.loc ? { line: root.loc.start.line, column: root.loc.start.column + 1 } : undefined,
  };
}
function resolveImport(file: string, spec: string, files: Set<string>) {
  if (!spec.startsWith('.')) return;
  const parts = file.split('/');
  parts.pop();
  for (const part of spec.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else parts.push(part);
  }
  const base = parts.join('/');
  const matches = [
    base,
    base + '.tsx',
    base + '.jsx',
    base + '.vue',
    base + '.svelte',
    base + '.astro',
    base + '/index.tsx',
    base + '/index.jsx',
  ].filter((f) => files.has(f));
  if (matches.length !== 1) return;
  const target = matches[0];
  // A non-JSX module can win resolution even though we never parse it.
  if (target !== base) {
    // A directory package may redirect through main or exports instead of index.
    if (files.has(base + '/package.json')) return;
    const stems = target.startsWith(base + '/') ? [base, base + '/index'] : [base];
    for (const stem of stems) {
      if (files.has(stem)) return;
      for (const ext of ['.ts', '.js', '.mts', '.mjs', '.cts', '.cjs', '.json'])
        if (files.has(stem + ext)) return;
    }
  }
  return target;
}

// Resolve only literal next/dynamic loaders. A projection must access the
// callback parameter directly, never an unrelated binding with the same name.
function dynamicTarget(call: t.CallExpression) {
  const loader = call.arguments[0];
  if (!t.isArrowFunctionExpression(loader) || loader.params.length || call.arguments.length > 2)
    return;
  const options = call.arguments[1];
  if (
    options &&
    (!t.isObjectExpression(options) ||
      options.properties.some(
        (p) =>
          t.isSpreadElement(p) ||
          p.computed ||
          t.isIdentifier(p.key, { name: 'loader' }) ||
          t.isStringLiteral(p.key, { value: 'loader' }),
      ))
  )
    return;
  let source = loader.body;
  let name = 'default';
  if (t.isCallExpression(source)) {
    const then = source.callee;
    const pick = source.arguments[0];
    if (
      !t.isMemberExpression(then) ||
      then.computed ||
      !t.isIdentifier(then.property, { name: 'then' }) ||
      !t.isImportExpression(then.object) ||
      source.arguments.length !== 1 ||
      !t.isArrowFunctionExpression(pick) ||
      pick.params.length !== 1 ||
      !t.isIdentifier(pick.params[0]) ||
      !t.isMemberExpression(pick.body) ||
      pick.body.computed ||
      !t.isIdentifier(pick.body.object, { name: pick.params[0].name }) ||
      !t.isIdentifier(pick.body.property)
    )
      return;
    name = pick.body.property.name;
    source = then.object;
  }
  if (
    !t.isImportExpression(source) ||
    !t.isStringLiteral(source.source) ||
    !/^\.{1,2}\//.test(source.source.value)
  )
    return;
  return { name, from: source.source.value };
}

export function componentCatalog(sources: Iterable<DiscoverySource>): ComponentCatalog {
  return catalogWithOwners(sources);
}

// Reuse the same definition identities for style occurrences and JSX consumers.
export function catalogWithOwners(
  sources: Iterable<DiscoverySource>,
  observe?: (site: Location, owner: ComponentDoc) => void,
  moduleFiles?: Iterable<string>,
  mode: 'catalog' | 'migration' = 'catalog',
): ComponentCatalog {
  const closed = new WeakSet<ComponentDoc>();
  const owners = new WeakMap<Location, ComponentDoc>();
  const attributes = new WeakMap<Location, ReturnType<typeof apiUsage>>();
  const scanner = adoptionScanner();
  const files = new Set<string>();
  if (moduleFiles)
    for (const file of moduleFiles) files.add(file.replaceAll('\\', '/').replace(/^(?:\.\/)+/, ''));
  const docs = new Map<string, ComponentDoc>();
  const exports = new Map<string, string>();
  const memoBindings = new Map<string, string>();
  const bodies = new Map<string, ComponentDoc[]>();
  const uses: { site: ComponentUse; name: string; from?: string }[] = [];
  let skipped = 0,
    limited = false;
  const key = (file: string, name: string) => JSON.stringify([file, name]);
  for (const source of sources) {
    const file = source.file.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
    files.add(file);
    if (!isTemplate(file) && !/\.[jt]sx$/i.test(file)) continue;
    const code = 'code' in source ? source.code : source.css;
    try {
      if (isTemplate(file)) {
        if (docs.size >= 500) {
          limited = true;
          continue;
        }
        const result = templateDoc(file, code);
        const { doc } = result;
        scanner.visitTemplate(file, result);
        if (doc.fields.length > 32 || uses.length + result.uses.length > 5000) limited = true;
        doc.fields = doc.fields.slice(0, 32);
        docs.set(key(file, doc.name), doc);
        exports.set(key(file, 'default'), doc.name);
        for (const use of result.uses.slice(0, 5000 - uses.length)) {
          owners.set(use.site, doc);
          if (/\.(vue|svelte)$/i.test(file))
            attributes.set(use.site, templateUsage(use.site, use.attrs));
          uses.push(use);
        }
        continue;
      }
      const ast = parse(code, { sourceType: 'unambiguous', plugins: ['jsx', 'typescript'] });
      const react = new Set<string>();
      const memo = new Set<string>();
      if (!ast.program.body.some((stmt) => Object.hasOwn(t.getBindingIdentifiers(stmt), 'React')))
        react.add('React');
      for (const stmt of ast.program.body) {
        if (
          !t.isImportDeclaration(stmt) ||
          stmt.source.value !== 'react' ||
          stmt.importKind === 'type'
        )
          continue;
        for (const spec of stmt.specifiers) {
          if (t.isImportDefaultSpecifier(spec) || t.isImportNamespaceSpecifier(spec))
            react.add(spec.local.name);
          if (
            t.isImportSpecifier(spec) &&
            spec.importKind !== 'type' &&
            t.isIdentifier(spec.imported, { name: 'memo' })
          )
            memo.add(spec.local.name);
        }
      }
      function unwrapMemo(node: t.Node | null | undefined) {
        if (!t.isCallExpression(node)) return node;
        const { callee } = node;
        if (
          (t.isIdentifier(callee) && memo.has(callee.name)) ||
          (t.isMemberExpression(callee) &&
            !callee.computed &&
            t.isIdentifier(callee.property, { name: 'memo' }) &&
            t.isIdentifier(callee.object) &&
            react.has(callee.object.name))
        )
          return node.arguments[0];
        return node;
      }
      const declareApi = apiDeclarations(ast.program);
      const definitions = new WeakMap<t.Node, ComponentDoc>();
      const roots = new Map<string, ComponentDoc>();
      function register(
        name: string,
        fn: t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression,
        exported?: string,
      ) {
        if (!/^[A-Z][\w$]*$/.test(name)) return;
        if (docs.size >= 500) {
          limited = true;
          return;
        }
        const sampleData = sample(fn);
        if (!sampleData) return;
        const { truncated, ...data } = sampleData;
        limited ||= truncated;
        const signature = fn.params
          .map((p) => code.slice(p.start!, p.end!))
          .join(', ')
          .slice(0, 1200);
        const axes = new Map(
          data.fields.flatMap((f) => (f.prop ? [[f.prop, f.values[0].label] as const] : [])),
        );
        const example =
          '<' +
          name +
          [...axes].map(([prop, label]) => ' ' + prop + '="' + label + '"').join('') +
          ' />';
        const doc: ComponentDoc = {
          name,
          ...location(file, fn),
          signature,
          example,
          ...data,
          uses: [],
          duplicates: [],
        };
        docs.set(key(file, name), doc);
        definitions.set(fn, doc);
        if (declareApi(fn.params[0], doc)) closed.add(doc);
        if (doc.root) roots.set(doc.root.line + ':' + doc.root.column, doc);
        if (exported) exports.set(key(file, exported), name);
        if (!doc.root) return;
        const body = code.slice(fn.body.start!, fn.body.end!);
        const group = bodies.get(body) ?? [];
        group.push(doc);
        bodies.set(body, group);
      }
      for (const stmt of ast.program.body) {
        const named = t.isExportNamedDeclaration(stmt),
          def = t.isExportDefaultDeclaration(stmt);
        const node = def ? unwrapMemo(stmt.declaration) : named ? stmt.declaration : stmt;
        if (
          def &&
          ((t.isFunctionDeclaration(node) && !node.id) ||
            t.isArrowFunctionExpression(node) ||
            t.isFunctionExpression(node))
        ) {
          const stem = file
            .split('/')
            .pop()!
            .replace(/\.[jt]sx$/i, '');
          const name = /^[A-Z][\w$]*$/.test(stem) ? stem : 'DefaultComponent';
          if (!ast.program.body.some((s) => Object.hasOwn(t.getBindingIdentifiers(s), name)))
            register(name, node, 'default');
        }
        if (t.isFunctionDeclaration(node) && node.id)
          register(node.id.name, node, def ? 'default' : named ? node.id.name : undefined);
        if (t.isVariableDeclaration(node))
          for (const decl of node.declarations) {
            const init = unwrapMemo(decl.init);
            if (init !== decl.init && t.isIdentifier(init) && t.isIdentifier(decl.id)) {
              memoBindings.set(key(file, decl.id.name), init.name);
              if (named) exports.set(key(file, decl.id.name), decl.id.name);
            }
            if (
              t.isIdentifier(decl.id) &&
              (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init))
            )
              register(decl.id.name, init, named ? decl.id.name : undefined);
          }
        if (def && t.isIdentifier(node)) {
          // A default memo expression has no local wrapper binding.
          const wrapped = node !== stmt.declaration;
          if (wrapped) memoBindings.set(key(file, 'default'), node.name);
          exports.set(key(file, 'default'), wrapped ? 'default' : node.name);
        }
        if (named && !stmt.source && stmt.exportKind !== 'type')
          for (const s of stmt.specifiers)
            if (
              t.isExportSpecifier(s) &&
              s.exportKind !== 'type' &&
              t.isIdentifier(s.local) &&
              t.isIdentifier(s.exported)
            )
              exports.set(key(file, s.exported.name), s.local.name);
      }
      traverse(ast, {
        JSXOpeningElement(p) {
          function enclosing() {
            // Inline callbacks (e.g. map) belong to the enclosing component.
            // Stop at a separate local function, whose callers are unknown.
            for (let scope = p.getFunctionParent(); scope; scope = scope.getFunctionParent()) {
              const owner = definitions.get(scope.node);
              if (owner) {
                return owner;
              }
              if (!scope.parentPath.isCallExpression() || scope.listKey !== 'arguments') break;
            }
          }
          if (observe) {
            const owner = enclosing();
            if (owner)
              for (const attr of p.node.attributes) {
                if (!t.isJSXAttribute(attr)) continue;
                observe(location(file, attr), owner);
                if (
                  t.isJSXExpressionContainer(attr.value) &&
                  t.isObjectExpression(attr.value.expression)
                ) {
                  for (const item of attr.value.expression.properties)
                    observe(location(file, item), owner);
                }
              }
          }
          if (t.isJSXIdentifier(p.node.name) && /^[a-z]/.test(p.node.name.name)) {
            const loc = location(file, p.node);
            scanner.visit(p.node, loc, roots.get(loc.line + ':' + loc.column));
            return;
          }
          if (uses.length >= 5000) {
            limited = true;
            return;
          }
          const tag = p.node.name;
          const id = t.isJSXMemberExpression(tag) ? tag.object : tag;
          if (!t.isJSXIdentifier(id) || (!t.isJSXMemberExpression(tag) && !/^[A-Z]/.test(id.name)))
            return;
          const binding = p.scope.getBinding(id.name);
          if (!binding || !binding.scope.path.isProgram()) return;
          const site = location(file, p.node);
          const owner = enclosing();
          if (owner) owners.set(site, owner);
          attributes.set(site, apiUsage(p.node, p.parent, site));
          const spec = binding.path.node;
          const parent = binding.path.parent;
          if (t.isImportDeclaration(parent)) {
            if (parent.importKind === 'type') return;
            const from = parent.source.value;
            if (t.isJSXMemberExpression(tag)) {
              if (t.isImportNamespaceSpecifier(spec))
                uses.push({ site, name: tag.property.name, from });
            } else if (t.isImportDefaultSpecifier(spec)) uses.push({ site, name: 'default', from });
            else if (
              t.isImportSpecifier(spec) &&
              spec.importKind !== 'type' &&
              t.isIdentifier(spec.imported)
            )
              uses.push({ site, name: spec.imported.name, from });
          } else if (t.isJSXIdentifier(tag)) {
            if (
              mode === 'catalog' &&
              t.isVariableDeclarator(spec) &&
              t.isVariableDeclaration(parent, { kind: 'const' }) &&
              t.isIdentifier(spec.id) &&
              binding.constant &&
              t.isCallExpression(spec.init) &&
              t.isIdentifier(spec.init.callee)
            ) {
              const helper = binding.scope.getBinding(spec.init.callee.name);
              const decl = helper?.path.parent;
              if (
                helper &&
                !helper.constantViolations.length &&
                helper.path.isImportDefaultSpecifier() &&
                t.isImportDeclaration(decl) &&
                decl.importKind !== 'type' &&
                decl.source.value === 'next/dynamic'
              ) {
                const target = dynamicTarget(spec.init);
                if (target) uses.push({ site, ...target });
                return;
              }
            }
            uses.push({ site, name: id.name });
          }
        },
      });
    } catch {
      skipped++;
    }
  }
  // Local calls follow their declaration, not an arbitrary alias or memo wrapper.
  const localExports = new Map<string, string | null>();
  for (const [encoded, local] of exports) {
    const [file, exportName] = JSON.parse(encoded);
    const doc = docs.get(key(file, memoBindings.get(key(file, local)) ?? local));
    if (!doc || isTemplate(file)) continue;
    const bindingKey = key(file, local);
    const previous = localExports.get(bindingKey);
    if (previous === undefined || exportName === local) localExports.set(bindingKey, exportName);
    else if (previous !== local) localExports.set(bindingKey, null);
    if (!doc.exportName) doc.exportName = exportName;
    else if (exportName === doc.name) {
      (doc.exportAliases ??= []).push(doc.exportName);
      doc.exportName = exportName;
    } else (doc.exportAliases ??= []).push(exportName);
  }
  const links = new Map<ComponentDoc, Map<ComponentDoc, number>>();
  for (const { site, name, from } of uses) {
    const file = from === undefined ? site.file : resolveImport(site.file, from, files);
    if (!file) continue;
    const local = from === undefined ? name : exports.get(key(file, name));
    const doc = local
      ? docs.get(key(file, memoBindings.get(key(file, local)) ?? local))
      : undefined;
    if (doc) {
      const binding = from === undefined ? (localExports.get(key(file, name)) ?? null) : name;
      if (doc.exportName && binding !== doc.exportName) site.binding = binding;
      doc.uses.push(site);
    }
    const owner = owners.get(site);
    if (owner && doc) {
      const targets = links.get(owner) ?? new Map<ComponentDoc, number>();
      targets.set(doc, (targets.get(doc) ?? 0) + 1);
      links.set(owner, targets);
    }
    if (doc?.api)
      checkApi(doc.api, closed.has(doc) && !isTemplate(site.file), site, attributes.get(site));
  }
  for (const [owner, targets] of links)
    owner.dependencies = Array.from(targets, ([doc, uses]) => ({
      file: doc.file,
      name: doc.name,
      uses,
    }));
  for (const group of bodies.values())
    if (group.length > 1)
      for (const doc of group)
        doc.duplicates = group
          .filter((d) => d !== doc)
          .slice(0, 10)
          .map((d) => d.file + ':' + d.line + ' · ' + d.name);
  const components = [...docs.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.file.localeCompare(b.file),
  );
  if (limited || skipped > 0) for (const doc of components) if (doc.api) doc.api.limited = true;
  scanner.finish(limited || skipped > 0);
  return { components, limited, skipped };
}

// Indented code keeps project-authored text inert even when it contains Markdown fences.
export function componentMarkdown(catalog: ComponentCatalog) {
  const block = (s: string) =>
    s
      .split(/\r\n?|\n/)
      .map((line) => '    ' + line)
      .join('\n');
  const at = (l: Location) => l.file + ':' + l.line + ':' + l.column;
  const sections = [
    '# Component catalog',
    'Static Template references. Skipped files ' +
      catalog.skipped +
      '. Limited ' +
      catalog.limited +
      '.',
  ];
  for (const d of catalog.components) {
    sections.push(
      '## ' + d.name,
      block(at(d)),
      'Props',
      block(d.signature || '—'),
      'Example',
      block(d.example),
    );
    for (const f of d.fields)
      if (f.prop)
        sections.push(
          block(
            f.prop +
              ' · ' +
              f.property +
              '\n' +
              f.values.map((v) => v.label + ' → ' + v.value).join('\n'),
          ),
        );
    sections.push(
      'Template references · ' + d.uses.length,
      block(d.uses.map(at).join('\n') || '—'),
    );
    if (d.api) {
      sections.push(
        'Component API' +
          (d.api.limited || catalog.limited || catalog.skipped ? ' · Partial scan' : ''),
      );
      for (const p of d.api.props)
        sections.push(
          block(
            p.name +
              (p.required ? ' (required)' : '') +
              ' · ' +
              p.uses +
              ' uses' +
              (p.values.length ? ' · ' + p.values.join(' | ') : ''),
          ),
        );
      for (const issue of d.api.diagnostics)
        sections.push(
          block(
            at(issue) +
              ' · ' +
              issue.kind +
              ' · ' +
              issue.prop +
              (issue.value !== undefined ? '=' + JSON.stringify(issue.value) : '') +
              (issue.expected ? ' → ' + issue.expected.join(' | ') : ''),
          ),
        );
    }
    if (d.duplicates.length)
      sections.push('Identical function bodies', block(d.duplicates.join('\n')));
  }
  return sections.join('\n\n') + '\n';
}
