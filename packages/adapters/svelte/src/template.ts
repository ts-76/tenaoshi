// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
/**
 * Compiler-based Svelte template edits. Elements are found by the exact position
 * of their opening tag in the parsed template, never by a text search.
 */
import { createRequire } from 'node:module';
import {
  independentClassTokens,
  createRowWriter,
  templateConstRow,
  inlineJsonRow,
  formattingWhitespace,
  indexSourceLines,
  mergeInlineStyle,
} from '@tenaoshi/core';

const require = createRequire(import.meta.url);

function parseTemplate(code: string) {
  const compiler: typeof import('svelte/compiler') = require('svelte/compiler');
  return compiler.parse(code, { modern: true });
}

/** Only direct children of native markup can share a static edit region.
 * Do not descend through blocks, snippets, components or directives. */
export function svelteStructurePath(code: string, offset: number) {
  const path: { start: number; end: number; tag: string }[] = [];
  let { nodes } = parseTemplate(code).fragment;
  while (true) {
    const node = nodes.find((child) => child.start <= offset && offset < child.end);
    if (
      !node ||
      node.type !== 'RegularElement' ||
      node.attributes.some(
        (attr) =>
          attr.type !== 'Attribute' ||
          attr.name === 'data-source' ||
          attr.name === 'slot' ||
          !Array.isArray(attr.value) ||
          attr.value.some((part) => part.type !== 'Text'),
      )
    )
      return [];
    path.push({ start: node.start, end: node.end, tag: node.name });
    if (node.start === offset) return path;
    nodes = node.fragment.nodes;
  }
}

function elements(code: string, repeatedStarts?: Set<number>): any[] {
  let root: any;
  try {
    root = parseTemplate(code);
  } catch {
    throw new Error('UNSUPPORTED_OPERATION: A valid Svelte component is required.');
  }
  const found: any[] = [];
  const walk = (node: any, repeated = false) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((child) => walk(child, repeated));
      return;
    }
    if (node.type === 'RegularElement') {
      found.push(node);
      if (repeated) repeatedStarts?.add(node.start);
    }
    for (const [key, child] of Object.entries(node)) {
      // Attributes and expressions hold no template elements.
      if (!['attributes', 'expression', 'test', 'metadata'].includes(key))
        walk(child, repeated || (node.type === 'EachBlock' && key === 'body'));
    }
  };
  walk(root.fragment);
  return found.sort((a, b) => a.start - b.start);
}

export function svelteSlotOwner(
  code: string,
  line: number,
  column: number,
): string | null | undefined {
  const root = parseTemplate(code);
  const start = indexSourceLines(code).offsetAt(line, column);
  let owner: string | null | undefined;
  function visit(node: any, parent: string | null | undefined, plain: boolean) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, parent, plain);
      return;
    }
    if (node.type === 'RegularElement' && node.start === start) {
      if (parent === undefined) return;
      const script = root.instance?.content;
      owner = null;
      if (
        !plain ||
        !parent ||
        root.module ||
        !script ||
        node.attributes.some((a: any) => a.type !== 'Attribute' || a.name === 'slot') ||
        node.fragment.nodes.length !== 1 ||
        node.fragment.nodes[0].type !== 'Text'
      )
        return;
      const [binding] = script.body;
      if (
        script.body.length === 1 &&
        binding.type === 'ImportDeclaration' &&
        binding.specifiers.length === 1 &&
        binding.specifiers[0].type === 'ImportDefaultSpecifier' &&
        binding.specifiers[0].local.name === parent &&
        typeof binding.source.value === 'string' &&
        /^\.\/[\w-]+\.svelte$/.test(binding.source.value)
      )
        owner = binding.source.value;
      return;
    }
    if (node.type === 'IfBlock' && /\{@render\s+children/.test(code.slice(node.start, node.end)))
      parent = null;
    if (node.type === 'Component')
      parent = parent === undefined && !node.attributes.length ? node.name : null;
    else if (['SlotElement', 'SnippetBlock', 'SvelteComponent', 'SvelteSelf'].includes(node.type))
      parent = null;
    else if (node.type !== 'Fragment') {
      if (parent !== undefined) parent = null;
      plain &&=
        node.type === 'RegularElement' && node.attributes.every((a: any) => a.type === 'Attribute');
    }
    for (const [key, child] of Object.entries(node))
      if (!['attributes', 'expression', 'test', 'metadata'].includes(key))
        visit(child, parent, plain);
  }
  visit(root.fragment, undefined, true);
  return owner;
}

export function singleSvelteSlot(code: string) {
  parseTemplate(code);
  return /^\s*<script>\s*let\s*\{\s*children\s*\}\s*=\s*\$props\(\)\s*;?\s*<\/script>\s*<(article|section|div|main)>\s*\{@render\s+children\(\)\}\s*<\/\1>\s*$/.test(
    code,
  );
}

export function repeatedSvelteElement(code: string, line: number, column: number) {
  const starts = new Set<number>();
  elements(code, starts);
  return starts.has(indexSourceLines(code).offsetAt(line, column));
}

function target(code: string, line: number, column: number): any | null {
  const start = indexSourceLines(code).offsetAt(line, column);
  return elements(code).find((node) => node.start === start) ?? null;
}

function escape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/{/g, '&#123;')
    .replace(/}/g, '&#125;');
}

function replace(code: string, start: number, end: number, text: string): string {
  const result = code.slice(0, start) + text + code.slice(end);
  try {
    parseTemplate(result);
  } catch {
    throw new Error('INVALID_OUTPUT: The edit produced an invalid Svelte component.');
  }
  return result;
}

function rowMember(
  expression: import('svelte/compiler').AST.ExpressionTag['expression'],
  name: string,
) {
  return (
    expression.type === 'MemberExpression' &&
    !expression.computed &&
    !expression.optional &&
    expression.object.type === 'Identifier' &&
    expression.object.name === 'row' &&
    expression.property.type === 'Identifier' &&
    expression.property.name === name
  );
}

// Only a single keyed leaf under static native ancestors has an unambiguous
// correspondence with the array. Never run expressions.
export function svelteRow(code: string, line: number, column: number, key: string) {
  const offset = indexSourceLines(code).offsetAt(line, column);
  const root = parseTemplate(code);
  let { nodes } = root.fragment;
  while (true) {
    const node = nodes.find((child) => child.start <= offset && offset < child.end);
    if (node?.type === 'RegularElement') {
      if (
        node.attributes.some(
          (attr) =>
            attr.type !== 'Attribute' ||
            attr.name === 'slot' ||
            attr.name === 'data-source' ||
            !Array.isArray(attr.value) ||
            attr.value.some((part) => part.type !== 'Text'),
        )
      )
        return;
      nodes = node.fragment.nodes;
      continue;
    }
    if (
      node?.type !== 'EachBlock' ||
      !['ArrayExpression', 'Identifier'].includes(node.expression.type) ||
      node.context?.type !== 'Identifier' ||
      node.context.name !== 'row' ||
      !node.key ||
      !rowMember(node.key, 'id') ||
      node.index ||
      node.fallback
    )
      return;
    const items = node.body.nodes.filter((item) => item.type !== 'Text' || item.data.trim());
    const item = items[0];
    if (
      items.length !== 1 ||
      item?.type !== 'RegularElement' ||
      item.start !== offset ||
      !['li', 'span', 'p'].includes(item.name) ||
      item.attributes.length !== 1 ||
      item.fragment.nodes.length !== 1
    )
      return;
    const attr = item.attributes[0];
    const text = item.fragment.nodes[0];
    if (
      attr.type !== 'Attribute' ||
      attr.name !== 'data-row-key' ||
      attr.value === true ||
      Array.isArray(attr.value) ||
      !rowMember(attr.value.expression, 'id') ||
      text.type !== 'ExpressionTag' ||
      !rowMember(text.expression, 'text')
    )
      return;
    if (node.expression.type === 'Identifier') {
      const script = root.instance?.content;
      if (
        root.module ||
        !script ||
        !('start' in script) ||
        !('end' in script) ||
        typeof script.start !== 'number' ||
        typeof script.end !== 'number'
      )
        return;
      return templateConstRow(code, script.start, script.end, node.expression.name, key);
    }
    // Svelte supplies offsets on ESTree expressions, which the base types omit.
    if (!('start' in node.expression) || !('end' in node.expression)) return;
    const { start, end } = node.expression;
    if (typeof start !== 'number' || typeof end !== 'number') return;
    return inlineJsonRow(code.slice(start, end), start, key);
  }
}

export const editSvelteRow = createRowWriter(svelteRow, replace);

/** The literal value of a static attribute; throws when the attribute is dynamic or ambiguous. */
function staticAttribute(node: any, name: string): { attribute: any; value: string } | null {
  if (node.attributes.some((item: any) => item.type === 'SpreadAttribute')) {
    throw new Error(`UNSUPPORTED_OPERATION: ${name} may come from a spread attribute.`);
  }
  if (name === 'style' && node.attributes.some((item: any) => item.type === 'StyleDirective')) {
    throw new Error(
      'UNSUPPORTED_OPERATION: Preserve the dynamic Svelte style directive in source.',
    );
  }
  const matches = node.attributes.filter(
    (item: any) => item.type === 'Attribute' && item.name === name,
  );
  if (matches.length > 1)
    throw new Error('UNSUPPORTED_OPERATION: Duplicate attributes are ambiguous.');
  const attribute = matches[0];
  if (!attribute) return null;
  const parts =
    attribute.value === true
      ? []
      : Array.isArray(attribute.value)
        ? attribute.value
        : [attribute.value];
  if (parts.some((part: any) => part.type !== 'Text')) {
    throw new Error(`UNSUPPORTED_OPERATION: Preserve the dynamic Svelte ${name} in source.`);
  }
  return { attribute, value: parts.map((part: any) => part.data).join('') };
}

function setAttribute(
  code: string,
  line: number,
  column: number,
  name: string,
  next: (current: string) => string | null,
): string {
  const node = target(code, line, column);
  if (!node) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const current = staticAttribute(node, name);
  const previous = current?.value ?? '';
  const value = next(previous);
  if (name === 'class') {
    checkClassDirectives(node, previous);
    if (value !== previous) checkClassDirectives(node, value ?? '');
  }
  if (value === previous) return code;
  if (value === null)
    return current
      ? replace(
          code,
          code.slice(0, current.attribute.start).trimEnd().length,
          current.attribute.end,
          '',
        )
      : code;
  const text = `${name}="${escape(value)}"`;
  if (current) return replace(code, current.attribute.start, current.attribute.end, text);
  const offset = node.start + 1 + node.name.length;
  return replace(code, offset, offset, ' ' + text);
}

/** Every template element in document order, with the one-based position of its opening tag. */
export function listSvelteElements(code: string): { line: number; column: number }[] {
  const { positionAt } = indexSourceLines(code);
  return elements(code).map((node) => positionAt(node.start));
}

function checkClassDirectives(
  node: import('svelte/compiler').AST.RegularElement,
  literal: string,
  reserved?: Set<string>,
) {
  const keys = node.attributes.flatMap((item) =>
    item.type === 'ClassDirective' ? [item.name] : [],
  );
  if (keys.length && !independentClassTokens(literal, keys, reserved))
    throw new Error(
      'UNSUPPORTED_OPERATION: Preserve the dynamic Svelte class directive in source.',
    );
}

/** The static class of the element at line:column, or null when no such element exists. */
export function readSvelteClassAt(
  code: string,
  line: number,
  column: number,
  reserved?: Set<string>,
): string | null {
  const node = target(code, line, column);
  if (!node) return null;
  const literal = staticAttribute(node, 'class')?.value ?? '';
  checkClassDirectives(node, literal, reserved);
  return literal;
}

export function setSvelteClassAt(
  code: string,
  line: number,
  column: number,
  classes: string,
): string {
  return setAttribute(code, line, column, 'class', () => classes);
}

export function svelteStyleBinding(code: string, line: number, column: number): string | undefined {
  const node = target(code, line, column);
  if (!node) return;
  let binding: string | undefined;
  for (const attr of node.attributes) {
    if (attr.type === 'ClassDirective') continue;
    if (
      attr.type === 'Attribute' &&
      /^(?:class|id|title|role|(?:data|aria)-[\w-]+)$/.test(attr.name) &&
      Array.isArray(attr.value) &&
      attr.value.every((item: any) => item.type === 'Text')
    )
      continue;
    if (
      binding !== undefined ||
      attr.type !== 'StyleDirective' ||
      attr.name !== 'color' ||
      attr.modifiers.length ||
      attr.value.type !== 'ExpressionTag'
    )
      return;
    binding = '{color:' + code.slice(attr.value.start, attr.value.end).slice(1, -1) + '}';
  }
  return binding;
}

export function readSvelteStyleAt(code: string, line: number, column: number): string | null {
  const node = target(code, line, column);
  return node ? (staticAttribute(node, 'style')?.value ?? '') : null;
}

export function editSvelteStyleAt(
  code: string,
  line: number,
  column: number,
  edit: (style: string) => string | null,
): string {
  return setAttribute(code, line, column, 'style', edit);
}

export function setSvelteStyleAt(
  code: string,
  line: number,
  column: number,
  styles: Record<string, string>,
): string {
  return setAttribute(code, line, column, 'style', (current) => mergeInlineStyle(current, styles));
}

export function setSvelteTextAt(
  code: string,
  line: number,
  column: number,
  text: string,
  literal?: (value: string, whole: boolean) => void,
): string {
  const node = target(code, line, column);
  if (!node) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  if (node.attributes.some((item: any) => item.type === 'SpreadAttribute'))
    throw new Error('UNSUPPORTED_OPERATION: Text may come from a spread attribute.');
  const literals = node.fragment.nodes.filter(
    (child: any) => child.type === 'Text' && child.data.trim(),
  );
  if (literals.length !== 1)
    throw new Error('UNSUPPORTED_OPERATION: Select one literal text segment.');
  const nodes = node.fragment.nodes;
  literal?.(
    literals[0].data.trim(),
    nodes.every((child: any) => child === literals[0] || child.type === 'Comment'),
  );
  const raw = code.slice(literals[0].start, literals[0].end);
  const index = nodes.indexOf(literals[0]);
  const [lead, trail] = formattingWhitespace(raw, {
    before: index > 0,
    after: index < nodes.length - 1,
  });
  return replace(code, literals[0].start, literals[0].end, lead + escape(text) + trail);
}

export function svelteStyleBlocks(code: string) {
  const { css } = parseTemplate(code);
  if (!css) return [];
  const { start, end, styles } = css.content;
  if (!/^<style(?:\s+lang\s*=\s*(?:"css"|'css'))?\s*>$/.test(code.slice(css.start, start)))
    return [];
  if (!styles.trim() || code.slice(start, end) !== styles || !code.startsWith('</style>', end))
    return [];
  return [{ start, end, index: 0 }];
}
