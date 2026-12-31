// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { createRequire } from 'node:module';
import type { parse as parseSFC } from '@vue/compiler-sfc';
import {
  classBindingKeys,
  independentClassTokens,
  createRowWriter,
  formattingWhitespace,
  templateConstRow,
  inlineJsonRow,
  mergeInlineStyle,
} from '@tenaoshi/core';

const require = createRequire(import.meta.url);

function parse(...args: Parameters<typeof parseSFC>): ReturnType<typeof parseSFC> {
  const compiler: typeof import('@vue/compiler-sfc') = require('@vue/compiler-sfc');
  return compiler.parse(...args);
}

// compiler-sfc 3.5 template AST locations refer to the complete authored SFC.
function target(code: string, id: string, onMatch?: (repeated: boolean) => void): any {
  const parsed = parse(code);
  if (parsed.errors.length || !parsed.descriptor.template?.ast)
    throw new Error('UNSUPPORTED_OPERATION: A valid HTML Vue template is required.');
  if (parsed.descriptor.template.lang && parsed.descriptor.template.lang !== 'html')
    throw new Error('UNSUPPORTED_OPERATION: Template preprocessors are not supported.');
  const coordinates = id.match(/^.*?:(\d+):(\d+)(?::[a-fA-F0-9]+)?$/);
  const matches: any[] = [];
  function walk(node: any, repeated = false) {
    if (node.type === 1) {
      repeated ||= node.props.some((p: any) => p.type === 7 && p.name === 'for');
      const stamped = node.props.some(
        (p: any) => p.type === 6 && p.name === 'data-source' && p.value?.content === id,
      );
      const located =
        coordinates &&
        node.loc.start.line === Number(coordinates[1]) &&
        node.loc.start.column === Number(coordinates[2]);
      if (stamped || located) {
        matches.push(node);
        onMatch?.(repeated);
      }
    }
    for (const child of node.children || []) walk(child, repeated);
  }
  walk(parsed.descriptor.template.ast);
  if (matches.length > 1)
    throw new Error('INVALID_TARGET: Select exactly one authored Vue template node.');
  if (matches.length === 0) return null;
  return matches[0];
}
/** Stop at directives, components and slots. Never treat descendants of a
 * conditional or repeated component as an independent static subtree. */
export function vueStructurePath(code: string, offset: number) {
  const { descriptor, errors } = parse(code);
  const template = descriptor.template;
  if (
    errors.length ||
    !template?.ast ||
    template.src ||
    (template.lang && template.lang !== 'html')
  )
    return [];
  const path: { start: number; end: number; tag: string }[] = [];
  let children = template.ast.children;
  while (true) {
    const node = children.find(
      (child) => child.loc.start.offset <= offset && offset < child.loc.end.offset,
    );
    if (
      !node ||
      node.type !== 1 ||
      node.tagType !== 0 ||
      node.props.some((prop) => prop.type !== 6 || prop.name === 'data-source')
    )
      return [];
    const { start, end } = node.loc;
    path.push({ start: start.offset, end: end.offset, tag: node.tag });
    if (offset === start.offset) return path;
    children = node.children;
  }
}

// Undefined denotes ordinary markup. Null denotes a slot boundary whose
// render count or binding cannot be verified. Built-ins have no child file.
type SlotOwner = string | { fixedText: true } | null | undefined;

export function vueSlotOwner(code: string, line: number, column: number): SlotOwner {
  const { descriptor, errors } = parse(code);
  const { template, scriptSetup } = descriptor;
  if (!template?.ast || errors.length) return null;
  let nodes = template.ast.children;
  let parent: SlotOwner;
  let plain = true;
  while (true) {
    const node = nodes.find((child) => {
      const { start, end } = child.loc;
      return (
        (start.line < line || (start.line === line && start.column <= column)) &&
        (end.line > line || (end.line === line && end.column > column))
      );
    });
    if (!node || node.type !== 1) return parent === undefined ? undefined : null;
    if (node.loc.start.line === line && node.loc.start.column === column) {
      if (parent === undefined) return;
      if (
        !parent ||
        !plain ||
        node.tagType !== 0 ||
        node.props.some((p) => p.type !== 6 || p.name === 'slot') ||
        node.children.length !== 1 ||
        node.children[0].type !== 2 ||
        template.src
      )
        return null;
      if (typeof parent === 'object') return parent;
      if (descriptor.script || !scriptSetup || scriptSetup.src) return null;
      const binding = /^\s*import\s+([A-Z]\w*)\s+from\s*(['"])(\.\/[\w-]+\.vue)\2\s*;?\s*$/.exec(
        scriptSetup.content,
      );
      return binding?.[1] === parent ? binding[3] : null;
    }
    if (node.tagType === 1 || node.tagType === 2) {
      if (parent !== undefined || node.tagType !== 1) return null;
      if (node.tag === 'Transition' || node.tag === 'transition') {
        if (node.children.length !== 1 || node.props.some((p) => p.type !== 6 || p.name !== 'name'))
          return null;
        parent = { fixedText: true };
      } else parent = node.props.length ? null : node.tag;
    } else if (parent !== undefined) parent = null;
    plain &&= node.props.every((p) => p.type === 6);
    nodes = node.children;
  }
}

export function singleVueSlot(code: string) {
  const { descriptor, errors } = parse(code);
  if (
    errors.length ||
    !descriptor.template?.ast ||
    descriptor.script ||
    descriptor.scriptSetup ||
    descriptor.template.src ||
    descriptor.template.lang
  )
    return false;
  return /^\s*<template>\s*<(article|section|div|main)>\s*<slot\s*\/>\s*<\/\1>\s*<\/template>\s*$/.test(
    code,
  );
}

export function repeatedVueElement(code: string, line: number, column: number) {
  let shared = false;
  target(code, `vue:${line}:${column}`, (repeated) => {
    shared = repeated;
  });
  return shared;
}

function escape(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/{/g, '&#123;')
    .replace(/}/g, '&#125;');
}
function replace(code: string, start: number, end: number, text: string) {
  const result = code.slice(0, start) + text + code.slice(end);
  if (parse(result).errors.length)
    throw new Error('INVALID_OUTPUT: The edit produced an invalid SFC.');
  return result;
}
function staticAttribute(node: any, name: string, reserved?: Set<string>, next?: string) {
  const attrs = node.props.filter((p: any) => p.type === 6 && p.name === name);
  if (attrs.length > 1)
    throw new Error('UNSUPPORTED_OPERATION: Duplicate attributes are ambiguous.');
  const bindings = node.props.filter(
    (p: any) => p.type === 7 && p.name === 'bind' && (!p.arg?.isStatic || p.arg.content === name),
  );
  if (bindings.length) {
    const binding = bindings[0];
    const keys =
      name === 'class' &&
      node.tagType === 0 &&
      bindings.length === 1 &&
      binding.arg?.isStatic &&
      binding.arg.content === 'class' &&
      binding.modifiers.length === 0 &&
      binding.exp?.type === 4
        ? classBindingKeys(binding.exp.content)
        : undefined;
    if (
      !independentClassTokens(attrs[0]?.value?.content, keys, reserved) ||
      (next !== undefined && !independentClassTokens(next, keys))
    )
      throw new Error('UNSUPPORTED_OPERATION: Preserve the dynamic Vue binding in source.');
  }
  return attrs[0];
}
function attribute(
  code: string,
  id: string,
  name: string,
  edit: (current: string) => string | null,
) {
  const node = target(code, id);
  if (node === null) return code;
  const attr = staticAttribute(node, name);
  const previous = attr?.value?.content ?? '';
  const next = edit(previous);
  if (next === previous) return code;
  if (name === 'class' && next !== null) staticAttribute(node, name, undefined, next);
  if (next === null)
    return attr
      ? replace(
          code,
          code.slice(0, attr.loc.start.offset).trimEnd().length,
          attr.loc.end.offset,
          '',
        )
      : code;
  if (attr)
    return replace(code, attr.loc.start.offset, attr.loc.end.offset, `${name}="${escape(next)}"`);
  const offset = node.props.length
    ? node.props[node.props.length - 1].loc.end.offset
    : node.loc.start.offset + node.tag.length + 1;
  return replace(code, offset, offset, ` ${name}="${escape(next)}"`);
}
export function updateVueSFCClass(code: string, id: string, classes: string): string {
  return attribute(code, id, 'class', () => classes);
}
export function updateVueSFCStyle(
  code: string,
  id: string,
  styles: Record<string, string>,
): string {
  return attribute(code, id, 'style', (current) => mergeInlineStyle(current, styles));
}
export function vueStyleBinding(code: string, line: number, column: number): string | undefined {
  const node = target(code, `vue:${line}:${column}`);
  if (!node || node.tagType !== 0) return;
  let binding: string | undefined;
  for (const prop of node.props) {
    if (prop.type === 6 && /^(?:class|id|title|role|(?:data|aria)-[\w-]+)$/.test(prop.name))
      continue;
    // readVueClass separately checks every candidate and rejects computed keys.
    if (
      prop.type === 7 &&
      prop.name === 'bind' &&
      prop.arg?.isStatic &&
      prop.arg.content === 'class' &&
      !prop.modifiers.length
    )
      continue;
    if (
      binding !== undefined ||
      prop.type !== 7 ||
      prop.name !== 'bind' ||
      !prop.arg?.isStatic ||
      prop.arg.content !== 'style' ||
      prop.modifiers.length ||
      prop.exp?.type !== 4 ||
      prop.exp.loc.source !== prop.exp.content
    )
      return;
    binding = prop.exp.content;
  }
  return binding;
}

export function readVueStyle(code: string, id: string): string | null {
  const node = target(code, id);
  return node ? (staticAttribute(node, 'style')?.value?.content ?? '') : null;
}
export function editVueStyle(
  code: string,
  id: string,
  edit: (style: string) => string | null,
): string {
  return attribute(code, id, 'style', edit);
}
export function updateVueSFCText(
  code: string,
  id: string,
  text: string,
  literal?: (value: string, whole: boolean) => void,
): string {
  const node = target(code, id);
  if (node === null) return code;
  if (
    node.props.some(
      (p: any) =>
        p.type === 7 &&
        (['text', 'html', 'pre'].includes(p.name) ||
          (p.name === 'bind' &&
            (!p.arg?.isStatic || ['innerHTML', 'textContent'].includes(p.arg.content)))),
    )
  )
    throw new Error('UNSUPPORTED_OPERATION: Text is controlled by a directive.');
  const literals = node.children.filter((child: any) => child.type === 2 && child.content.trim());
  if (literals.length !== 1)
    throw new Error('UNSUPPORTED_OPERATION: Select one literal text segment.');
  const child = literals[0],
    raw = child.loc.source;
  literal?.(child.content.trim(), node.children.length === 1);
  const index = node.children.indexOf(child);
  const [lead, trail] = formattingWhitespace(raw, {
    before: index > 0,
    after: index < node.children.length - 1,
  });
  return replace(code, child.loc.start.offset, child.loc.end.offset, lead + escape(text) + trail);
}

/** The static class of the node at `id`, or null when no such node exists. */
export function readVueClass(code: string, id: string, reserved?: Set<string>): string | null {
  const node = target(code, id);
  if (node === null) return null;
  return staticAttribute(node, 'class', reserved)?.value?.content ?? '';
}

/** Every template element in document order, with the one-based position of its opening tag. */
export function listVueElements(code: string): { line: number; column: number }[] {
  const ast = parse(code).descriptor.template?.ast;
  const result: { line: number; column: number }[] = [];
  const walk = (node: any) => {
    if (node.type === 1) result.push({ line: node.loc.start.line, column: node.loc.start.column });
    for (const child of node.children || []) walk(child);
  };
  if (ast) walk(ast);
  return result;
}

// Only accept the exact key and text projection of the same row.
export function vueRow(code: string, line: number, column: number, key: string) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(key)) return;
  const { descriptor, errors } = parse(code);
  if (
    errors.length ||
    !descriptor.template?.ast ||
    descriptor.template.src ||
    descriptor.template.lang
  )
    return;
  let nodes = descriptor.template.ast.children;
  while (true) {
    const node = nodes.find(
      (n) =>
        n.type === 1 &&
        (n.loc.start.line < line || (n.loc.start.line === line && n.loc.start.column <= column)) &&
        (n.loc.end.line > line || (n.loc.end.line === line && n.loc.end.column > column)),
    );
    if (node?.type !== 1 || node.tagType !== 0) return;
    if (node.loc.start.line !== line || node.loc.start.column !== column) {
      if (node.props.some((p) => p.type !== 6)) return;
      nodes = node.children;
      continue;
    }
    const child = node.children[0];
    if (
      node.children.length !== 1 ||
      child.type !== 5 ||
      child.content.loc.source.trim() !== 'row.text' ||
      node.props.length !== 3
    )
      return;
    let array;
    const bindings = new Set<string>();
    for (const prop of node.props) {
      if (prop.type !== 7 || prop.modifiers.length || !prop.exp) return;
      if (prop.name === 'for' && !prop.arg) array = prop.exp.loc;
      else if (
        prop.name === 'bind' &&
        prop.arg?.type === 4 &&
        prop.arg.isStatic &&
        prop.exp.loc.source === 'row.id'
      )
        bindings.add(prop.arg.content);
      else return;
    }
    if (!array || !bindings.has('key') || !bindings.has('data-row-key')) return;
    const prefix = /^row\s+in\s+/.exec(array.source)?.[0];
    if (!prefix || array.source.length > 32768) return;
    const name = array.source.slice(prefix.length);
    if (/^[A-Za-z_]\w*$/.test(name)) {
      const setup = descriptor.scriptSetup;
      if (
        !setup ||
        descriptor.script ||
        setup.src ||
        (setup.lang && !['js', 'ts'].includes(setup.lang))
      )
        return;
      return templateConstRow(code, setup.loc.start.offset, setup.loc.end.offset, name, key);
    }
    if (code[array.start.offset - 1] !== "'") return;
    return inlineJsonRow(
      array.source.slice(prefix.length),
      array.start.offset + prefix.length,
      key,
    );
  }
}

export const editVueRow = createRowWriter(vueRow, replace);

export function vueStyleBlocks(code: string) {
  const { descriptor, errors } = parse(code, { sourceMap: false, ignoreEmpty: false });
  // Empty styles are normally dropped by the SFC compiler, shifting later indexes.
  if (errors.length || descriptor.styles.some((block) => !block.content.trim())) return [];
  return descriptor.styles.flatMap((block, index) => {
    if (!block.scoped) return [];
    const start = block.loc.start.offset;
    const end = block.loc.end.offset;
    // The SFC descriptor omits bound attributes, so check the actual opening tag.
    const opening = code.slice(code.lastIndexOf('<', start - 1), start);
    if (
      !/^<style(?:\s+lang\s*=\s*(?:"css"|'css'))?\s+scoped(?:\s+lang\s*=\s*(?:"css"|'css'))?\s*>$/.test(
        opening,
      )
    )
      return [];
    if (!code.startsWith('</style>', end) || code.slice(start, end) !== block.content) return [];
    return [{ start, end, index }];
  });
}
