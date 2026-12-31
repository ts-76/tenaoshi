import { createRequire } from 'node:module';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { staticHtmlOpening, type StructurePath } from './template-structure.js';
import { indexSourceLines } from '@tenaoshi/core';

type Element = DefaultTreeAdapterTypes.Element;
const load = createRequire(import.meta.url);
export const htmlRepairReason =
  'The browser cannot map this HTML element to one source position. Check the nesting in source.';

/** Inspect and save against the same HTML tree, including browser error recovery.
 * Generated wrappers such as <tbody> have no source range and are harmless.
 */
export function htmlSource(code: string) {
  const { parse }: typeof import('parse5') = load('parse5');
  const { offsetAt } = indexSourceLines(code);
  const pending = parse(code, { sourceCodeLocationInfo: true }).childNodes.slice();
  const byStart = new Map<number, Element | null>();
  const tables: Element[] = [];
  const repaired = new Set<number>();
  while (pending.length) {
    const node = pending.pop()!;
    if (!('tagName' in node)) continue;
    for (const child of node.childNodes) pending.push(child);
    const location = node.sourceCodeLocation;
    if (!location?.startTag) continue;
    const start = location.startOffset;
    // Reconstructing misnested formatting elements can copy the same source stamp.
    byStart.set(start, byStart.has(start) ? null : node);
    if (node.tagName === 'table') tables.push(node);
    // A block can implicitly end a paragraph. A trailing </p> distinguishes
    // the repaired pair from a legal omitted end tag.
    if (node.tagName === 'p' && !location.endTag) {
      const next = byStart.get(location.endOffset)?.sourceCodeLocation;
      if (next?.endTag && /^\s*<\/p\s*>/i.test(code.slice(next.endOffset))) {
        repaired.add(start);
        repaired.add(next.startOffset);
      }
    }
  }

  function elementAt(offset: number) {
    const target = byStart.get(offset);
    if (!target || repaired.has(offset)) return undefined;
    // Invalid table children can be moved before the table by the HTML parser.
    for (const table of tables) {
      const range = table.sourceCodeLocation!;
      if (offset <= range.startOffset || offset >= range.endOffset) continue;
      let ancestor = target.parentNode;
      while (ancestor && ancestor !== table && 'parentNode' in ancestor)
        ancestor = ancestor.parentNode;
      if (ancestor !== table) return undefined;
    }
    return target;
  }

  const structurePath: StructurePath = (source, offset) => {
    if (source !== code) return [];
    let node = elementAt(offset);
    const path = [];
    while (node) {
      const loc = node.sourceCodeLocation;
      const parent = node.parentNode;
      if (!loc?.startTag || !loc.endTag || !parent || !('tagName' in parent)) return [];
      if (!staticHtmlOpening(code, loc.startOffset, loc.startTag.endOffset)) return [];
      const bounds = { start: loc.startOffset, end: loc.endOffset, tag: node.tagName };
      path.push(bounds);
      const outer = parent.sourceCodeLocation;
      if (!outer && parent.tagName === 'body') {
        // An implicit body is a fragment. Keep the original single-root restriction.
        return /^\s*(?:<!doctype html>\s*)?$/i.test(code.slice(0, bounds.start)) &&
          !code.slice(bounds.end).trim()
          ? [bounds]
          : [];
      }
      if (
        !outer?.startTag ||
        !outer.endTag ||
        outer.startTag.endOffset > bounds.start ||
        outer.endTag.startOffset < bounds.end
      )
        return [];
      // Siblings added or reordered by recovery (e.g. an unmatched </p>
      // or foster parenting around tables) make this boundary unreliable.
      let previous = outer.startTag.endOffset;
      for (const child of parent.childNodes) {
        if (!('tagName' in child)) continue;
        const span = child.sourceCodeLocation;
        if (
          !span?.startTag ||
          byStart.get(span.startOffset) !== child ||
          span.startOffset < previous ||
          span.endOffset > outer.endTag.startOffset
        )
          return [];
        previous = span.endOffset;
      }
      if (parent.tagName === 'body') {
        const shell = parent.parentNode?.sourceCodeLocation;
        if (
          !shell ||
          !('startTag' in shell) ||
          !shell.startTag ||
          !shell.endTag ||
          shell.startTag.endOffset > outer.startOffset ||
          shell.endTag.startOffset < outer.endOffset
        )
          return [];
        return path.reverse();
      }
      node = elementAt(outer.startOffset);
    }
    return [];
  };
  return {
    structurePath,
    valid: (line: number, column: number) => !!elementAt(offsetAt(line, column)),
  };
}
