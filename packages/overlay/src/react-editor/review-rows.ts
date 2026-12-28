import type { SourcePreviewFile, WatchNode } from '@tenaoshi/core';

// Number only siblings with the same identity, never unrelated rows.
function occurrenceKeys() {
  const counts = new Map<string, number>();
  return (text: string) => {
    const occurrence = counts.get(text) ?? 0;
    counts.set(text, occurrence + 1);
    return text + ':' + occurrence;
  };
}

export function textRows(values: readonly string[]) {
  const key = occurrenceKeys();
  return values.map((text) => ({ text, key: key(text) }));
}

export function watchRows(children: readonly WatchNode[]) {
  // A shorthand property can have both a key and a value at the same position.
  const key = occurrenceKeys();
  return children.map((node) => ({
    node,
    key: key(node.type + ':' + node.location.line + ':' + node.location.column),
  }));
}

export function diffRows({ beforeStart, afterStart, lines }: SourcePreviewFile['hunks'][number]) {
  let before = beforeStart;
  let after = afterStart;
  return lines.map(({ kind, text }) => {
    const key = kind === 'add' ? 'add:' + after : kind + ':' + before;
    if (kind !== 'add') before++;
    if (kind !== 'remove') after++;
    return { kind, text, key };
  });
}
