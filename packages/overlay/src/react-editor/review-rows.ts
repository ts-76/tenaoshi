import type { SourcePreviewFile } from '@tenaoshi/core';

// Equal labels can describe distinct elements. Only number repeats of the same text.
export function textRows(values: readonly string[]) {
  const counts = new Map<string, number>();
  return values.map((text) => {
    const occurrence = counts.get(text) ?? 0;
    counts.set(text, occurrence + 1);
    return { text, key: text + ':' + occurrence };
  });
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
