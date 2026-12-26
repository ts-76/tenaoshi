import * as path from 'node:path';
import { parse } from '@babel/parser';
import traverseModule, { type TraverseOptions } from '@babel/traverse';
import * as t from '@babel/types';
import type { DependencyKind, DependencyLocation, DependencyNode } from '@tenaoshi/core';
import { parseStylesheet } from './css-rule-mutations.js';

type Traverse = (node: t.Node, options: TraverseOptions) => void;
const traverse =
  (traverseModule as unknown as { default?: Traverse }).default ??
  (traverseModule as unknown as Traverse);
export const graphModule = /\.[jt]sx?$/i;
export const graphStyle = /\.(?:css|scss)$/i;
export const graphFile = /\.(?:[jt]sx?|css|scss|html|astro)$/i;

function documentReference(specifier: string) {
  return specifier.startsWith('/') || specifier.startsWith('.') ? specifier : './' + specifier;
}

export type Reference = {
  from: string;
  kind: DependencyKind;
  site: DependencyLocation;
  label?: string;
  to:
    | { node: string }
    | { specifier: string; className?: string }
    | { key: string }
    | { unknown: string };
};

export function parseDependencySource(file: string, absolute: string, source: string) {
  const nodes: DependencyNode[] = [];
  const references: Reference[] = [];
  const keys: [string, string][] = [];
  const counts = new Map<string, number>();
  const location = (line = 1, column = 1) => ({ file, line, column });
  function node(kind: DependencyNode['kind'], label: string, site = location(), route?: string) {
    const key = JSON.stringify([file, kind, label]);
    const index = counts.get(key) ?? 0;
    counts.set(key, index + 1);
    const entry = { id: key + ':' + index, kind, label, location: site, absolute, route };
    nodes.push(entry);
    return entry.id;
  }
  const root = node(graphStyle.test(file) ? 'stylesheet' : 'module', file);
  function ref(
    kind: DependencyKind,
    site: DependencyLocation,
    to: Reference['to'],
    label?: string,
    from = root,
  ) {
    references.push({ from, kind, site, to, label: label?.slice(0, 180) });
  }
  const jsxLocation = (ast: t.Node) =>
    location(ast.loc?.start.line, (ast.loc?.start.column ?? 0) + 1);

  const page = routeCandidate(file);
  if (page) {
    const route = node('route', page, location(), page);
    ref('route', location(), { node: root }, page, route);
  }

  if (graphStyle.test(file)) {
    const sheet = parseStylesheet(source, file);
    sheet.walkAtRules('import', (rule) => {
      const site = location(rule.source?.start?.line, rule.source?.start?.column);
      const specifier = /^(?:url\(\s*)?(['"])([^'"]+)\1/.exec(rule.params)?.[2];
      ref(
        'stylesheet',
        site,
        specifier ? { specifier: documentReference(specifier) } : { unknown: rule.params },
      );
    });
    sheet.walkDecls((decl) => {
      const site = location(decl.source?.start?.line, decl.source?.start?.column);
      const parent = decl.parent;
      const selector =
        parent?.type === 'rule'
          ? parent.selector
          : parent?.type === 'atrule'
            ? '@' + parent.name
            : '';
      const name = decl.prop;
      const token = name.startsWith('--');
      const id = node(
        token ? 'token' : 'declaration',
        (selector + ' · ' + name).slice(0, 240),
        site,
      );
      const module = /\.module\./i.test(file);
      ref(
        'declaration',
        site,
        { node: id },
        (decl.value + (decl.important ? ' !important' : '')).slice(0, 160),
      );
      if (token) keys.push(['token:' + name, id]);
      if (!module && selector) keys.push(['override:' + selector + ':' + name, id]);
      if (module && selector) keys.push(['override:' + file + ':' + selector + ':' + name, id]);
      for (const part of selector.split(',')) {
        const className = /^\.([\w-]+)$/.exec(part.trim())?.[1];
        if (className)
          keys.push([module ? 'class:' + file + ':' + className : 'class:' + className, id]);
      }
      const override = 'override:' + (module ? file + ':' : '') + selector + ':' + name;
      if (selector) ref('override', site, { key: override }, name, id);
      for (const match of decl.value.matchAll(/\bvar\(\s*(--[\w-]+)\s*(?=[,)])/g))
        ref('token', site, { key: 'token:' + match[1] }, match[1], id);
    });
  } else if (graphModule.test(file)) {
    const ast = parse(source, {
      sourceType: 'unambiguous',
      plugins: file.endsWith('.ts') ? ['typescript'] : ['jsx', 'typescript'],
      createImportExpressions: true,
    });
    traverse(ast, {
      ImportDeclaration({ node: statement }) {
        if (
          statement.importKind === 'type' ||
          (statement.specifiers.length &&
            statement.specifiers.every(
              (spec) => t.isImportSpecifier(spec) && spec.importKind === 'type',
            ))
        )
          return;
        const specifier = statement.source.value;
        ref(graphStyle.test(specifier) ? 'stylesheet' : 'import', jsxLocation(statement), {
          specifier,
        });
      },
      'ExportNamedDeclaration|ExportAllDeclaration'(entry) {
        const statement = entry.node;
        if (
          (!t.isExportNamedDeclaration(statement) && !t.isExportAllDeclaration(statement)) ||
          statement.exportKind === 'type'
        )
          return;
        if (
          t.isExportNamedDeclaration(statement) &&
          statement.specifiers.length &&
          statement.specifiers.every(
            (spec) => t.isExportSpecifier(spec) && spec.exportKind === 'type',
          )
        )
          return;
        if (statement.source) {
          ref('re-export', jsxLocation(statement), { specifier: statement.source.value });
        } else if (t.isExportNamedDeclaration(statement)) {
          for (const spec of statement.specifiers) {
            if (!t.isExportSpecifier(spec) || spec.exportKind === 'type') continue;
            const binding = entry.scope.getBinding(spec.local.name)?.path.parentPath?.node;
            if (t.isImportDeclaration(binding) && binding.importKind !== 'type')
              ref(
                're-export',
                jsxLocation(spec),
                { specifier: binding.source.value },
                spec.local.name,
              );
          }
        }
      },
      ImportExpression({ node: expression }) {
        const label = source.slice(
          expression.source.start!,
          Math.min(expression.source.end!, expression.source.start! + 160),
        );
        ref('dynamic', jsxLocation(expression), { unknown: label });
      },
      ExportDefaultDeclaration(entry) {
        const declaration = entry.node.declaration;
        if (!t.isIdentifier(declaration)) return;
        const binding = entry.scope.getBinding(declaration.name)?.path.parentPath?.node;
        if (t.isImportDeclaration(binding) && binding.importKind !== 'type')
          ref('re-export', jsxLocation(entry.node), { specifier: binding.source.value }, 'default');
      },
      JSXOpeningElement(entry) {
        const tag = entry.node.name;
        let base = tag;
        while (t.isJSXMemberExpression(base)) base = base.object;
        if (!t.isJSXIdentifier(base) || (tag === base && !/^[A-Z]/.test(base.name))) return;
        const binding = entry.scope.getBinding(base.name)?.path;
        if (
          !binding ||
          (!binding.isImportSpecifier() &&
            !binding.isImportDefaultSpecifier() &&
            !binding.isImportNamespaceSpecifier())
        )
          return;
        const statement = binding.parentPath.node;
        if (
          t.isImportDeclaration(statement) &&
          statement.importKind !== 'type' &&
          !(t.isImportSpecifier(binding.node) && binding.node.importKind === 'type')
        )
          ref(
            'jsx',
            jsxLocation(entry.node),
            { specifier: statement.source.value },
            source.slice(tag.start!, tag.end!).slice(0, 120),
          );
      },
      JSXAttribute(entry) {
        if (!t.isJSXIdentifier(entry.node.name, { name: 'className' })) return;
        const value = t.isJSXExpressionContainer(entry.node.value)
          ? entry.node.value.expression
          : entry.node.value;
        const site = jsxLocation(entry.node);
        if (t.isStringLiteral(value)) {
          for (const name of new Set(value.value.split(/\s+/).filter(Boolean)))
            ref('declaration', site, { key: 'class:' + name }, '.' + name);
          return;
        }
        if (t.isMemberExpression(value) && t.isIdentifier(value.object)) {
          const binding = entry.scope.getBinding(value.object.name)?.path;
          const statement = binding?.parentPath?.node;
          if (
            t.isImportDeclaration(statement) &&
            /\.module\.(?:s?css)$/i.test(statement.source.value)
          ) {
            const className =
              !value.computed && t.isIdentifier(value.property)
                ? value.property.name
                : value.computed && t.isStringLiteral(value.property)
                  ? value.property.value
                  : undefined;
            if (className) {
              ref(
                'declaration',
                site,
                { specifier: statement.source.value, className },
                '.' + className,
              );
              return;
            }
          }
        }
        if (value) ref('declaration', site, { unknown: 'className expression' });
      },
    });
  } else {
    // Astro templates and inline loaders may have runtime-specific references.
    if (file.endsWith('.html')) {
      const tags = source.matchAll(/<!--[\s\S]*?-->|<(script|link)\b([^>]+)>/gi);
      let position = 0;
      let line = 1;
      for (const match of tags) {
        line += source.slice(position, match.index).split('\n').length - 1;
        position = match.index;
        const [, tag, attrs] = match;
        const script = tag?.toLowerCase() === 'script';
        const specifier =
          script && /\btype\s*=\s*(['"])module\1/i.test(attrs)
            ? /\bsrc\s*=\s*(['"])([^'"]+)\1/i.exec(attrs)?.[2]
            : tag?.toLowerCase() === 'link' && /\brel\s*=\s*(['"])stylesheet\1/i.test(attrs)
              ? /\bhref\s*=\s*(['"])([^'"]+)\1/i.exec(attrs)?.[2]
              : undefined;
        if (specifier)
          ref(
            script ? 'import' : 'stylesheet',
            location(line, match.index - source.lastIndexOf('\n', match.index - 1)),
            { specifier: documentReference(specifier) },
          );
      }
    } else {
      ref('dynamic', location(), { unknown: 'Astro template' });
    }
  }
  return { root, nodes, references, keys };
}

function routeCandidate(file: string) {
  const nextApp = /^(?:src\/)?app\/(.*\/)?page\.[jt]sx?$/.exec(file);
  const pages = /^(?:src\/)?pages\/(.+)\.(?:[jt]sx?|astro)$/.exec(file);
  if (nextApp)
    return (
      '/' +
      (nextApp[1] ?? '')
        .split('/')
        .filter((part) => part && !/^\(.+\)$/.test(part))
        .join('/')
    );
  if (pages && !/^(?:api\/|_)/.test(pages[1]))
    return '/' + pages[1].replace(/(?:^|\/)index$/, '').replace(/\/$/, '');
  if (file.endsWith('.html')) {
    const base = path.posix.dirname(file);
    return path.posix.basename(file) === 'index.html'
      ? base === '.'
        ? '/'
        : '/' + base + '/'
      : '/' + file;
  }
}
