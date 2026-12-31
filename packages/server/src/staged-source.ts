import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { computeNodeHash, SourceError } from '@tenaoshi/core';
import { compareStagedRule, editableStylesheet } from './css-rule-mutations.js';
import type { MutationOperation } from './mutation-service.js';

export function gitCheckout(root: string) {
  const result = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-path', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 3000,
    env: { ...process.env, LC_ALL: 'C' },
  });
  if (result.status === 0) {
    const file = result.stdout.trimEnd();
    return JSON.stringify([file, fs.readFileSync(file, 'utf8').trim()]);
  }
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
    for (let directory = root; ; directory = path.dirname(directory)) {
      if (fs.existsSync(path.join(directory, '.git'))) break;
      if (directory === path.dirname(directory)) return null;
    }
  }
  if (result.error || !result.stderr.includes('not a git repository')) {
    throw new SourceError('STALE_DIGEST', 'Could not verify the current Git checkout.');
  }
  return null;
}

type Match = Pick<MutationOperation, 'line' | 'column' | 'hash'>;

export function jsxElements(source: string) {
  const nodes: { element: t.JSXElement; identity: string; shape: string; marked: boolean }[] = [];
  t.traverse(
    parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'] }),
    (node, ancestors) => {
      if (!t.isJSXElement(node)) return;
      const scope = ancestors.map(({ node: parent, key }) => [
        parent.type,
        key,
        t.isJSXElement(parent)
          ? identity(source, parent)
          : (t.isFunctionDeclaration(parent) ||
                t.isFunctionExpression(parent) ||
                t.isVariableDeclarator(parent)) &&
              parent.id &&
              t.isIdentifier(parent.id)
            ? parent.id.name
            : null,
      ]);
      const { name, selfClosing, attributes } = node.openingElement;
      nodes.push({
        element: node,
        identity: JSON.stringify([scope, identity(source, node)]),
        shape: JSON.stringify([scope, raw(source, name), selfClosing]),
        marked: Boolean(attribute(attributes, 'key') || attribute(attributes, 'id')),
      });
    },
  );
  return nodes;
}

function raw(source: string, node: t.Node) {
  return source.slice(node.start!, node.end!);
}

function attribute(attrs: t.JSXOpeningElement['attributes'], name: string) {
  return attrs.find(
    (attr): attr is t.JSXAttribute =>
      t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name }),
  );
}

function identity(source: string, node: t.JSXElement) {
  const { name, attributes, selfClosing } = node.openingElement;
  const markers = attributes.filter(
    (attr) =>
      t.isJSXAttribute(attr) &&
      t.isJSXIdentifier(attr.name) &&
      (attr.name.name === 'key' || attr.name.name === 'id'),
  );
  return JSON.stringify([
    raw(source, name),
    selfClosing,
    markers.map((marker) => raw(source, marker)),
  ]);
}

function jsxTarget(
  before: string,
  current: string,
  op: MutationOperation,
): Match | 'overlap' | 'unmatched' {
  const baseNodes = jsxElements(before);
  const currentNodes = jsxElements(current);
  const original = baseNodes.find(
    ({ element: { loc } }) => loc?.start.line === op.line && loc.start.column + 1 === op.column,
  );
  if (!original) return 'unmatched';
  const { element: base, identity: id } = original;
  // Require a unique source identity in both revisions. Repeated, unkeyed JSX
  // elements cannot safely be distinguished after an insertion or reorder.
  if (baseNodes.filter((node) => node.identity === id).length !== 1) return 'unmatched';
  // An unmarked sibling can take over the old identity when the original gains a key or id.
  if (
    !original.marked &&
    [baseNodes, currentNodes].some(
      (nodes) => nodes.filter((node) => node.shape === original.shape).length !== 1,
    )
  )
    return 'unmatched';
  const matches = currentNodes.filter((node) => node.identity === id);
  if (matches.length !== 1) return 'unmatched';
  const [{ element: target }] = matches;
  const oldAttrs = base.openingElement.attributes;
  const newAttrs = target.openingElement.attributes;
  // Spreads can change the effective value without changing the explicit attribute.
  if ([...oldAttrs, ...newAttrs].some((attr) => t.isJSXSpreadAttribute(attr))) return 'unmatched';
  if (op.change.type !== 'text') {
    // A Solid classList can change which literal tokens are safe to edit.
    if (attribute(oldAttrs, 'classList') || attribute(newAttrs, 'classList')) return 'unmatched';
    const oldAttr = attribute(oldAttrs, 'className');
    const newAttr = attribute(newAttrs, 'className');
    if ((oldAttr && raw(before, oldAttr)) !== (newAttr && raw(current, newAttr))) return 'overlap';
    if (oldAttr?.value && !t.isStringLiteral(oldAttr.value)) return 'unmatched';
  } else {
    const content = (code: string, node: t.JSXElement) =>
      code.slice(node.openingElement.end!, node.closingElement?.start ?? node.end!);
    if (content(before, base) !== content(current, target)) return 'overlap';
  }
  const loc = target.loc!;
  return {
    line: loc.start.line,
    column: loc.start.column + 1,
    hash: computeNodeHash(raw(current, target)),
  };
}

export function matchStagedTarget(
  file: string,
  before: string,
  current: string,
  op: MutationOperation,
): Match | 'overlap' | 'unmatched' {
  try {
    if (editableStylesheet.test(file) && op.change.type === 'css-rule') {
      const reason = compareStagedRule(before, current, file, op.change.value);
      return reason ?? { line: op.line, column: op.column, hash: op.hash };
    }
    if (/\.[jt]sx?$/i.test(file) && ['text', 'style', 'append-class'].includes(op.change.type)) {
      return jsxTarget(before, current, op);
    }
  } catch {
    // Parsing or target resolution was inconclusive in one of the revisions.
  }
  return 'unmatched';
}
