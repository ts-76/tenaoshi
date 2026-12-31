import { componentParameters } from './jsx-tools.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parse } from '@babel/parser';
import traverse, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { contentDigest } from './mutation-service.js';
import type { ProjectPaths } from './project-paths.js';
import { maxScanBytes } from './inline-style-scan.js';

const ignored = /^(?:\.|node_modules$|dist$|build$|coverage$|vendor$)/i;
const sourceFile = /\.[jt]sx$/i;
const pascal = /^[A-Z][\w$]*$/;
const parseModule = (code: string) =>
  parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript'] });
type Definition = { attributes?: string; name: string; exported?: string; reason?: string };
type Component = { name: string; file: string; digest: string; reason?: string };

function read(paths: ProjectPaths, file: string, remaining = 512 * 1024) {
  if (file.split('/').some((part) => ignored.test(part)))
    throw Error('Choose a project source file.');
  const absolute = paths.sourceFile(file);
  if (
    path.relative(paths.root, absolute).split(path.sep).join('/') !== file ||
    fs.statSync(absolute).size > Math.min(remaining, 512 * 1024)
  )
    throw Error('Component source unavailable or too large.');
  return fs.readFileSync(absolute, 'utf8');
}

// Recognize the generated signature and literal maps together. Never infer
// values for arbitrary required props or trust labels from a search response.
function extractedAttributes(fn: t.FunctionDeclaration, source: string) {
  if (fn.params.length !== 1 || !fn.body) return;
  const statements = fn.body.body;
  const ret = statements.at(-1);
  if (!t.isReturnStatement(ret) || !t.isJSXElement(ret.argument)) return;
  const open = ret.argument.openingElement;
  const spread = open.attributes.at(-1);
  if (
    !open.selfClosing ||
    open.attributes.length < 2 ||
    open.attributes
      .slice(0, -1)
      .some(
        (attr) =>
          !t.isJSXAttribute(attr) ||
          !t.isJSXIdentifier(attr.name) ||
          !['style', 'className'].includes(attr.name.name),
      ) ||
    !t.isJSXIdentifier(open.name) ||
    !/^[a-z][a-z0-9]*$/.test(open.name.name) ||
    !t.isJSXSpreadAttribute(spread) ||
    !t.isIdentifier(spread.argument, { name: 'props' })
  )
    return;
  let readsProps = false;
  t.traverseFast(open, (node) => {
    if (t.isIdentifier(node, { name: 'props' }) && node !== spread.argument) readsProps = true;
  });
  if (readsProps) return;
  const param = fn.params[0];
  const axes: { prop: string; labels: string[] }[] = [];
  for (const [i, stmt] of statements.slice(0, -1).entries()) {
    if (
      i > 1 ||
      !t.isVariableDeclaration(stmt) ||
      stmt.kind !== 'const' ||
      stmt.declarations.length !== 1 ||
      !t.isObjectPattern(param)
    )
      return;
    const decl = stmt.declarations[0],
      field = param.properties[i];
    if (
      !t.isIdentifier(decl.id, { name: i ? 'options' : 'variants' }) ||
      !t.isObjectProperty(field) ||
      !t.isIdentifier(field.key) ||
      !['variant', 'tone', 'size'].includes(field.key.name)
    )
      return;
    const map = t.isTSAsExpression(decl.init) ? decl.init.expression : decl.init;
    if (!t.isObjectExpression(map) || map.properties.length < 2) return;
    const labels: string[] = [];
    for (const entry of map.properties) {
      if (
        !t.isObjectProperty(entry) ||
        entry.computed ||
        !t.isStringLiteral(entry.key) ||
        !/^[a-z][a-z0-9-]{0,31}$/.test(entry.key.value) ||
        (!t.isStringLiteral(entry.value) && !t.isNumericLiteral(entry.value))
      )
        return;
      labels.push(entry.key.value);
    }
    axes.push({ prop: field.key.name, labels });
  }
  const tsx = 'typeAnnotation' in param && !!param.typeAnnotation;
  if (source.slice(param.start!, param.end!) !== componentParameters(open.name.name, axes, tsx))
    return;
  return axes.map((axis) => ' ' + axis.prop + '="' + axis.labels[0] + '"').join('');
}

function definitions(ast: t.File, source: string) {
  const found = new Map<string, Definition>();
  function add(
    name: string,
    fn: t.FunctionDeclaration | t.ArrowFunctionExpression | t.FunctionExpression,
    exported?: string,
    typed = false,
  ) {
    if (!pascal.test(name) || fn.generator || fn.async) return;
    const body = fn.body;
    const jsx = (node: t.Node | null | undefined) => t.isJSXElement(node) || t.isJSXFragment(node);
    if (
      !jsx(body) &&
      !(
        t.isBlockStatement(body) && body.body.some((s) => t.isReturnStatement(s) && jsx(s.argument))
      )
    )
      return;
    const param = fn.params[0];
    const type = param && 'typeAnnotation' in param ? param.typeAnnotation : undefined;
    const optional =
      t.isTSTypeAnnotation(type) &&
      t.isTSTypeLiteral(type.typeAnnotation) &&
      type.typeAnnotation.members.every((m) => t.isTSPropertySignature(m) && m.optional);
    const safe =
      !typed &&
      (!param ||
        (fn.params.length === 1 &&
          (optional ||
            (t.isObjectPattern(param) &&
              !type &&
              param.properties.every(
                (p) => t.isObjectProperty(p) && t.isAssignmentPattern(p.value),
              )))));
    const attributes =
      !typed && t.isFunctionDeclaration(fn) ? extractedAttributes(fn, source) : undefined;
    found.set(name, {
      attributes,
      name,
      exported,
      reason:
        safe || attributes !== undefined
          ? undefined
          : 'Required or unknown props cannot be supplied automatically.',
    });
  }
  for (const statement of ast.program.body) {
    const named = t.isExportNamedDeclaration(statement);
    const def = t.isExportDefaultDeclaration(statement);
    const node = named || def ? statement.declaration : statement;
    if (t.isFunctionDeclaration(node) && node.id)
      add(node.id.name, node, def ? 'default' : named ? node.id.name : undefined);
    if (t.isVariableDeclaration(node) && node.kind === 'const')
      for (const { id, init } of node.declarations) {
        if (
          t.isIdentifier(id) &&
          (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init))
        )
          add(id.name, init, named ? id.name : undefined, !!id.typeAnnotation);
      }
  }
  for (const statement of ast.program.body) {
    if (t.isExportDefaultDeclaration(statement) && t.isIdentifier(statement.declaration)) {
      const entry = found.get(statement.declaration.name);
      if (entry) entry.exported = 'default';
    }
    if (
      t.isExportNamedDeclaration(statement) &&
      !statement.source &&
      statement.exportKind !== 'type'
    )
      for (const spec of statement.specifiers) {
        if (
          !t.isExportSpecifier(spec) ||
          spec.exportKind === 'type' ||
          !t.isIdentifier(spec.local) ||
          !t.isIdentifier(spec.exported)
        )
          continue;
        const entry = found.get(spec.local.name);
        if (entry) entry.exported = spec.exported.name;
      }
  }
  return found;
}

export function componentLibrary(paths: ProjectPaths, caller: string) {
  const components: Component[] = [];
  let remaining = maxScanBytes,
    entries = 0,
    skipped = 0;
  const dirs = [''];
  while (dirs.length) {
    const dir = dirs.pop()!;
    let handle: fs.Dir;
    try {
      handle = fs.opendirSync(path.join(paths.root, dir));
    } catch {
      skipped++;
      continue;
    }
    try {
      for (let item = handle.readSync(); item; item = handle.readSync()) {
        if (++entries > 20000 || remaining <= 0 || components.length >= 500)
          return { components, limited: true, skipped };
        if (ignored.test(item.name)) continue;
        const file = path.posix.join(dir, item.name);
        if (item.isDirectory()) {
          dirs.push(file);
          continue;
        }
        if (!item.isFile() || !sourceFile.test(file)) continue;
        try {
          const code = read(paths, file, remaining);
          remaining -= Buffer.byteLength(code);
          const digest = contentDigest(code);
          for (const { name, exported, reason } of definitions(parseModule(code), code).values()) {
            if (file === caller || exported) components.push({ file, name, digest, reason });
            if (components.length >= 500) return { components, limited: true, skipped };
          }
        } catch {
          skipped++;
        }
      }
    } finally {
      handle.closeSync();
    }
  }
  return { components, limited: false, skipped };
}

function resolveLocal(paths: ProjectPaths, file: string, spec: string) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
  const extensions = ['.tsx', '.jsx', '.ts', '.js'];
  const candidates = [
    base,
    ...extensions.map((ext) => base + ext),
    ...extensions.map((ext) => base + '/index' + ext),
  ];
  const matches = candidates.filter(
    (candidate) =>
      /\.[jt]sx?$/.test(candidate) &&
      paths.contains(candidate) &&
      fs.existsSync(path.join(paths.root, candidate)),
  );
  if (matches.length !== 1) throw Error('Cannot resolve a unique relative import.');
  return matches[0];
}

// Match the pathname only. A query such as ?url is not a file extension.
function staticAsset(spec: string) {
  const pathname = spec.split(/[?#]/, 1)[0];
  return /\.(?:css|scss|sass|less|styl|json|svg|png|jpe?g|webp|avif|gif|ico|bmp|apng|jxl|woff2?|eot|ttf|otf|mp4|webm|ogg|mp3|wav|flac|aac|mov|m4a|pdf|txt|webmanifest)$/i.test(
    pathname,
  );
}

function isClient(program: t.Program) {
  return program.directives.some((d) => d.value.value === 'use client');
}

function isServerActionModule(program: t.Program) {
  return !isClient(program) && program.directives.some((d) => d.value.value === 'use server');
}

function* dependencies(program: t.Program) {
  for (const node of program.body) {
    if (!(
      t.isImportDeclaration(node) ||
      t.isExportAllDeclaration(node) ||
      t.isExportNamedDeclaration(node)
    ))
      continue;
    if (t.isImportDeclaration(node) ? node.importKind === 'type' : node.exportKind === 'type')
      continue;
    const spec = node.source?.value;
    if (!spec || staticAsset(spec)) continue;

    if (
      t.isImportDeclaration(node) &&
      node.specifiers.length &&
      node.specifiers.every((item) => t.isImportSpecifier(item) && item.importKind === 'type')
    )
      continue;
    if (
      t.isExportNamedDeclaration(node) &&
      node.specifiers.length &&
      node.specifiers.every((item) => t.isExportSpecifier(item) && item.exportKind === 'type')
    )
      continue;
    yield spec;
  }
}

// Read static JSONC paths without executing project code or following external configs.
function projectAliases(paths: ProjectPaths) {
  const aliases = new Map<string, string[]>();
  const file = ['tsconfig.json', 'jsconfig.json'].find((name) =>
    fs.existsSync(path.join(paths.root, name)),
  );
  if (!file) return aliases;
  const config = paths.resolve(file);
  const stat = fs.statSync(config);
  if (!stat.isFile() || stat.size > 512 * 1024) throw Error('Cannot verify project aliases.');
  const statement = parseModule('(' + fs.readFileSync(config, 'utf8') + '\n)').program.body[0];
  function field(node: t.Node | undefined, name: string) {
    if (!t.isObjectExpression(node)) return;
    for (const prop of node.properties) {
      if (
        t.isObjectProperty(prop) &&
        !prop.computed &&
        t.isStringLiteral(prop.key, { value: name })
      )
        return prop.value;
    }
  }
  if (!t.isExpressionStatement(statement)) return aliases;
  const options = field(statement.expression, 'compilerOptions');
  const mapping = field(options, 'paths');
  const base = field(options, 'baseUrl');
  if (t.isObjectExpression(mapping))
    for (const prop of mapping.properties) {
      if (
        !t.isObjectProperty(prop) ||
        prop.computed ||
        !t.isStringLiteral(prop.key) ||
        !t.isArrayExpression(prop.value)
      )
        continue;
      aliases.set(
        prop.key.value,
        prop.value.elements.flatMap((target) =>
          t.isStringLiteral(target)
            ? [path.posix.join(t.isStringLiteral(base) ? base.value : '.', target.value)]
            : [],
        ),
      );
    }
  return aliases;
}

// Choose one paths entry before trying its fallback files in declaration order.
function aliasCandidates(aliases: Map<string, string[]>, spec: string) {
  const exact = aliases.get(spec);
  if (exact) return exact;
  let longest = -1;
  let matched: string[] = [];
  for (const [pattern, targets] of aliases) {
    const star = pattern.indexOf('*');
    if (star <= longest) continue;
    const suffix = pattern.slice(star + 1);
    if (
      spec.length < star + suffix.length ||
      !spec.startsWith(pattern.slice(0, star)) ||
      !spec.endsWith(suffix)
    )
      continue;
    longest = star;
    const value = spec.slice(star, spec.length - suffix.length);
    matched = targets.map((target) => target.replace('*', () => value));
  }
  return matched;
}

// Only build the reverse graph when a server-only import needs a boundary check.
function hasClientParent(paths: ProjectPaths, caller: string) {
  const aliases = projectAliases(paths);
  const parents = new Map<string, string[]>();
  const clients = new Set<string>();
  let remaining = maxScanBytes,
    entries = 0;
  const dirs = [''];
  while (dirs.length) {
    const dir = dirs.pop()!;
    const handle = fs.opendirSync(path.join(paths.root, dir));
    try {
      for (let item = handle.readSync(); item; item = handle.readSync()) {
        if (++entries > 20000) throw Error('Too many files to verify client boundaries.');
        if (ignored.test(item.name)) continue;
        const file = path.posix.join(dir, item.name);
        if (item.isDirectory()) {
          dirs.push(file);
          continue;
        }
        if (!item.isFile() || !/\.[jt]sx?$/.test(file) || file.endsWith('.d.ts')) continue;
        const code = read(paths, file, remaining);
        remaining -= Buffer.byteLength(code);
        if (!/import|export/.test(code)) continue;
        let program: t.Program;
        try {
          program = parseModule(code).program;
        } catch {
          continue;
        }
        if (isServerActionModule(program)) continue;
        if (isClient(program)) clients.add(file);
        for (const spec of dependencies(program)) {
          const local = spec.startsWith('./') || spec.startsWith('../');
          const from = local ? file : '';
          for (const relative of local ? [spec] : aliasCandidates(aliases, spec)) {
            let child: string;
            try {
              child = resolveLocal(paths, from, relative);
            } catch {
              continue;
            }
            if (child.endsWith('.d.ts')) continue;
            const list = parents.get(child) ?? [];
            list.push(file);
            parents.set(child, list);
            break;
          }
        }
      }
    } finally {
      handle.closeSync();
    }
  }
  const queue = [caller],
    seen = new Set<string>();
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (clients.has(file)) return true;
    for (const parent of parents.get(file) ?? []) queue.push(parent);
  }
  return false;
}

function checkImports(paths: ProjectPaths, file: string, caller: string, callerProgram: t.Program) {
  let parentClient: boolean | undefined;
  type Boundary = 'caller' | 'client' | 'server';
  const queue: { file: string; client: Boundary }[] = [
      { file, client: isClient(callerProgram) ? 'client' : 'caller' },
    ],
    seen = new Set<string>();
  let remaining = maxScanBytes;
  while (queue.length) {
    const { file: next, client: inherited } = queue.pop()!;
    if (next === caller) throw Error('This import would create a circular dependency.');
    const key = JSON.stringify([next, inherited]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (seen.size > 250) throw Error('Too many imports to verify dependencies.');
    const code = read(paths, next, remaining);
    remaining -= Buffer.byteLength(code);
    const { program } = parseModule(code);
    const client: Boundary = isClient(program)
      ? 'client'
      : isServerActionModule(program)
        ? 'server'
        : inherited;
    for (const spec of dependencies(program)) {
      if (
        spec === 'server-only' &&
        (client === 'client' ||
          (client === 'caller' && (parentClient ??= hasClientParent(paths, caller))))
      )
        throw Error('A client component cannot import a server-only module.');
      if (spec.startsWith('./') || spec.startsWith('../'))
        queue.push({ file: resolveLocal(paths, next, spec), client });
      else if (/^[#/~]|^@\//.test(spec)) throw Error('Cannot verify an aliased dependency.');
    }
  }
}

// A render function can own the destination even when conditional JSX,
// wrappers or aliases keep it out of the searchable component list.
function checkRecursion(target: NodePath<t.JSXElement>, name: string) {
  const program = target.scope.getProgramParent();
  const entry = program.getBinding(name);
  if (!entry) throw Error('Component unavailable. Search again.');
  const pending: NodePath[] = [entry.path];
  const seen = new Set<t.Node>();
  while (pending.length) {
    const current = pending.pop()!;
    if (seen.has(current.node)) continue;
    seen.add(current.node);
    if (current.isAncestor(target)) throw Error('This would render a component recursively.');
    current.traverse({
      ReferencedIdentifier(ref) {
        const binding = ref.scope.getBinding(ref.node.name);
        if (binding?.scope === program && !seen.has(binding.path.node)) pending.push(binding.path);
      },
    });
  }
}

export function insertComponent(
  paths: ProjectPaths,
  caller: string,
  code: string,
  at: { line: number; column: number },
  choice: Component,
) {
  const ast = parseModule(code);
  const same = caller === choice.file;
  const source = same ? code : read(paths, choice.file);
  if (!sourceFile.test(choice.file) || contentDigest(source) !== choice.digest)
    throw Error('Component changed. Search again.');
  const defs = definitions(same ? ast : parseModule(source), source);
  const def = defs.get(choice.name);
  if (!def || (!same && !def.exported)) throw Error('Component unavailable. Search again.');
  if (def.reason) throw Error(def.reason);
  let target: NodePath<t.JSXElement> | undefined;
  traverse(ast, {
    JSXElement(p) {
      const loc = p.node.loc?.start;
      if (loc?.line === at.line && loc.column + 1 === at.column) target = p;
    },
  });
  if (!target) throw Error('Select the current JSX source again.');
  const { openingElement: open, closingElement: close } = target.node;
  if (
    !t.isJSXIdentifier(open.name) ||
    !['main', 'div', 'section', 'article', 'header', 'footer', 'aside'].includes(open.name.name) ||
    open.attributes.some(
      (attr) =>
        !t.isJSXAttribute(attr) ||
        !t.isJSXIdentifier(attr.name) ||
        ['children', 'dangerouslySetInnerHTML'].includes(attr.name.name),
    )
  )
    throw Error('Select an HTML container that accepts components.');
  const tag = open.name.name;
  let local = def.name,
    addition = '';
  let importAt = ast.program.body[0].start!;
  let member = '';
  if (same) checkRecursion(target, def.name);
  else {
    checkImports(paths, choice.file, caller, ast.program);
    const relative = path.posix
      .relative(path.posix.dirname(caller), choice.file)
      .replace(sourceFile, '');
    const spec = relative.startsWith('../') ? relative : './' + relative;
    if (resolveLocal(paths, caller, spec) !== choice.file || /[?#%\\]/.test(spec))
      throw Error('Cannot safely import this file.');
    let existing: string | undefined;
    let namespace: string | undefined;
    let extend: t.ImportDeclaration | undefined;
    for (const statement of ast.program.body) {
      if (
        !t.isImportDeclaration(statement) ||
        statement.importKind === 'type' ||
        !statement.source.value.startsWith('.')
      )
        continue;
      const from = statement.source.value;
      const normalized = path.posix.normalize(from);
      const expected = path.posix.normalize(spec);
      if (
        normalized !== expected &&
        normalized !== expected + path.extname(choice.file) &&
        !(expected.endsWith('/index') && normalized === expected.slice(0, -6))
      )
        continue;
      if (resolveLocal(paths, caller, from) !== choice.file) continue;
      if (statement.specifiers.length && statement.end! <= open.start!) extend = statement;
      for (const item of statement.specifiers) {
        if (t.isImportNamespaceSpecifier(item)) namespace = item.local.name;
        if (t.isImportDefaultSpecifier(item) && def.exported === 'default')
          existing = item.local.name;
        if (
          t.isImportSpecifier(item) &&
          item.importKind !== 'type' &&
          t.isIdentifier(item.imported, { name: def.exported })
        )
          existing = item.local.name;
      }
    }
    if (existing) local = existing;
    else if (namespace) {
      local = namespace;
      member = '.' + def.exported;
    } else {
      if (target.scope.hasBinding(local) || target.scope.hasGlobal(local))
        throw Error('Component name already used in this scope.');
      const binding = def.exported + (def.exported === local ? '' : ' as ' + local);
      const named = extend?.specifiers.find((item) => t.isImportSpecifier(item));
      const defaultImport = extend?.specifiers.find((item) => t.isImportDefaultSpecifier(item));
      if (def.exported !== 'default' && named) {
        importAt = named.start!;
        addition = binding + ', ';
      } else if (
        def.exported !== 'default' &&
        defaultImport &&
        extend?.specifiers.length === 1 &&
        !code.slice(defaultImport.end!, extend.source.start!).includes('{')
      ) {
        importAt = defaultImport.end!;
        addition = ', { ' + binding + ' }';
      } else if (def.exported === 'default' && extend && !defaultImport) {
        importAt = extend.start! + 'import'.length;
        addition = ' ' + local + ', ';
      } else {
        const clause = def.exported === 'default' ? local : '{ ' + binding + ' }';
        addition =
          'import ' +
          clause +
          ' from ' +
          JSON.stringify(spec) +
          ';' +
          (code.includes('\r\n') ? '\r\n' : '\n');
      }
    }
  }
  if (
    (!member && !pascal.test(local)) ||
    (!addition && target.scope.getBinding(local)?.scope !== target.scope.getProgramParent())
  )
    throw Error('The component name is shadowed or unavailable here.');
  const jsx = '<' + local + member + (def.attributes ?? '') + ' />';
  let content = close
    ? code.slice(0, close.start!) + jsx + code.slice(close.start!)
    : code.slice(0, open.end! - 2) + '>' + jsx + '</' + tag + '>' + code.slice(open.end!);
  if (addition) content = content.slice(0, importAt) + addition + content.slice(importAt);
  parseModule(content);
  return { content, tag, jsx };
}
