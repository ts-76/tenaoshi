import { createRequire } from 'node:module';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { indexSourceLines } from '@tenaoshi/core';

type Element = DefaultTreeAdapterTypes.Element;
const load = createRequire(import.meta.url);
export const htmlRepairReason =
  'The browser cannot map this HTML element to one source position. Check the nesting in source.';

/** Inspect and save against the same HTML tree, including browser error recovery.
 * Generated wrappers such as <tbody> have no source range and are harmless.
 */
export function htmlTargetCheck(code: string) {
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

  return (line: number, column: number) => {
    const offset = offsetAt(line, column);
    const target = byStart.get(offset);
    if (!target || repaired.has(offset)) return false;
    // Invalid table children can be moved before the table by the HTML parser.
    for (const table of tables) {
      const range = table.sourceCodeLocation!;
      if (offset <= range.startOffset || offset >= range.endOffset) continue;
      let ancestor = target.parentNode;
      while (ancestor && ancestor !== table && 'parentNode' in ancestor)
        ancestor = ancestor.parentNode;
      if (ancestor !== table) return false;
    }
    return true;
  };
}
