import { createRequire } from 'node:module';
import { indexSourceLines, inlineJsonRow, createRowWriter, type RowReader } from '@tenaoshi/core';
import type { ParseResult } from '@astrojs/compiler';

const require = createRequire(import.meta.url);
type Child = ParseResult['ast']['children'][number];
type Bound = { start: number; end: number; tag: string };
type Entry = {
  start: number;
  name: string;
  shared: boolean;
  stamp: boolean;
  attributes: string[];
  path?: Bound[];
};
const metadata = new Set(['head', 'script', 'style', 'title', 'meta', 'base', 'link', 'template']);
function unsupported(): never {
  throw new Error('UNSUPPORTED_OPERATION: Could not verify the Astro template position.');
}

// Compiler offsets count UTF-8 bytes. The editor and source splices use UTF-16.
function sourceOffsets(code: string) {
  const offsets = new Int32Array(Buffer.byteLength(code) + 1).fill(-1);
  let byte = 0,
    index = 0;
  for (const char of code) {
    offsets[byte] = index;
    byte += Buffer.byteLength(char);
    index += char.length;
  }
  offsets[byte] = index;
  return (offset: number | undefined) => (offset === undefined ? -1 : (offsets[offset] ?? -1));
}

export function analyzeAstro(code: string) {
  const compiler: typeof import('@astrojs/compiler/sync') = require('@astrojs/compiler/sync');
  const { ast, diagnostics } = compiler.parse(code, { position: true });
  if (diagnostics.some((d) => d.severity === 1)) unsupported();
  const offset = sourceOffsets(code);
  const entries: Entry[] = [];
  let head: number | undefined;
  let root: number | undefined;
  function visit(node: Child, ancestors: Bound[] | undefined, shared: boolean, top: boolean) {
    if (node.type === 'expression' || node.type === 'fragment') {
      for (const child of node.children) visit(child, undefined, true, false);
      return;
    }
    if (node.type !== 'element' && node.type !== 'component' && node.type !== 'custom-element')
      return;
    const name = node.name;
    const start = offset(node.position?.start.offset);
    const end = offset(node.position?.end?.offset);
    if (top && node.type === 'element' && (name === 'html' || name === 'body')) {
      for (const child of node.children) visit(child, ancestors, shared, true);
      return;
    }
    if (
      start < 0 ||
      !code.startsWith('<' + name, start) ||
      !/[\s/>]/.test(code[start + 1 + name.length] ?? '')
    )
      return;
    if (metadata.has(name)) {
      if (top && name === 'head') {
        const opening = /^<head(?:\s+[^<>{}]*)?>/.exec(code.slice(start));
        if (opening) head = start + opening[0].length;
      }
      return;
    }
    const native = node.type === 'element' && /^[a-z][a-z0-9-]*$/.test(name) && name !== 'slot';
    if (top && native && root === undefined) root = start;
    const boundary =
      !native ||
      node.attributes.some(
        (a) => a.name === 'slot' || a.name === 'is:raw' || a.name.startsWith('set:'),
      );
    const closed = end > start && code.slice(end - name.length - 3, end) === '</' + name + '>';
    const path =
      ancestors &&
      !boundary &&
      closed &&
      node.attributes.every(
        (a) => a.kind === 'quoted' && !a.name.includes(':') && a.name !== 'data-source',
      )
        ? [...ancestors, { start, end, tag: name }]
        : undefined;
    entries.push({
      start,
      name,
      shared: shared || name === 'slot' || node.attributes.some((a) => a.name === 'slot'),
      attributes: node.attributes.map((a) => a.name),
      stamp: native && !boundary,
      path,
    });
    for (const child of node.children) visit(child, path, shared || boundary, false);
  }
  for (const node of ast.children) visit(node, [], false, true);
  entries.sort((a, b) => a.start - b.start);
  if (entries.some((entry, i) => i > 0 && entries[i - 1].start === entry.start)) unsupported();
  return { entries, head, root };
}

export function astroStructurePath(code: string, offset: number) {
  return analyzeAstro(code).entries.find((e) => e.start === offset)?.path ?? [];
}

export function astroPositions(code: string) {
  const { positionAt } = indexSourceLines(code);
  return analyzeAstro(code).entries.map(({ start }) => positionAt(start));
}

export function inAstroExpression(code: string, line: number, column: number) {
  const offset = indexSourceLines(code).offsetAt(line, column);
  const target = analyzeAstro(code).entries.find((e) => e.start === offset);
  if (!target) unsupported();
  return target.shared;
}

export function astroStyleBlocks(code: string) {
  const compiler: typeof import('@astrojs/compiler/sync') = require('@astrojs/compiler/sync');
  const { ast, diagnostics } = compiler.parse(code, { position: true });
  if (diagnostics.some((d) => d.severity === 1)) return [];
  const offset = sourceOffsets(code);
  const blocks: { start: number; end: number; index: number }[] = [];

  function visit(node: Child, allowed: boolean) {
    if (!('children' in node)) return;
    if (node.type !== 'element' || node.name !== 'style') {
      const nested = allowed && node.type === 'element' && !['template', 'svg'].includes(node.name);
      for (const child of node.children) visit(child, nested);
      return;
    }
    // Astro omits inline and empty styles, including comment-only blocks.
    // Reject the file if a generated index might address a different block.
    const text = node.children[0];
    if (!allowed || node.children.length !== 1 || text?.type !== 'text') unsupported();
    const start = offset(text.position?.start.offset);
    const end = offset(text.position?.end?.offset);
    const opening = offset(node.position?.start.offset);
    if (
      opening < (blocks.at(-1)?.end ?? 0) ||
      !/^<style(?:\s+lang\s*=\s*(?:"css"|'css'))?\s*>$/.test(code.slice(opening, start)) ||
      !text.value.replace(/\/\*[\s\S]*?\*\//g, '').trim() ||
      code.slice(start, end) !== text.value ||
      !code.startsWith('</style>', end) ||
      offset(node.position?.end?.offset) !== end + '</style>'.length
    )
      unsupported();
    blocks.push({ start, end, index: blocks.length });
  }

  for (const node of ast.children) visit(node, true);
  return blocks;
}

// Use compiler positions for both elements. Expression end offsets may extend past
// the actual closing brace, so only read the verified native list's source range.
export const astroRow: RowReader = (code, line, column, key) => {
  const offset = indexSourceLines(code).offsetAt(line, column);
  const { entries } = analyzeAstro(code);
  if (!entries.some((entry) => entry.start === offset && entry.name === 'li' && entry.shared))
    return;
  for (const entry of entries) {
    const list = entry.path?.at(-1);
    if (list?.tag !== 'ul' || list.start >= offset || list.end <= offset) continue;
    const source = code.slice(list.start, list.end);
    const match =
      /^<ul>\s*\{(\[.*\])\.map\(row\s*=>\s*(<li data-row-key=\{row\.id\}>\{row\.text\}<\/li>)\)\}\s*<\/ul>$/.exec(
        source,
      );
    if (match && list.start + source.indexOf(match[2]) === offset)
      return inlineJsonRow(match[1], list.start + source.indexOf('['), key);
  }
};
export const editAstroRow = createRowWriter(
  astroRow,
  (code, start, end, text) => code.slice(0, start) + text + code.slice(end),
);
