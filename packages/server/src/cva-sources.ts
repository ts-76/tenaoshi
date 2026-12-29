import { traverseFast } from '@babel/types';
import { computeNodeHash, parseCvaSource, type LoadCvaSource } from '@tenaoshi/ast-writer';

import type { CvaImportResolution } from '@tenaoshi/core';
import { resolveRelativeModule } from './relative-module.js';

export function cvaSourceLoader(
  resolveFile: (file: string) => string,
  read: (file: string) => string,
  options: { captured?: CvaImportResolution[]; record?: (entry: CvaImportResolution) => void } = {},
): LoadCvaSource {
  const parsed = new Map<string, ReturnType<typeof parseCvaSource>>();
  return (from, specifier) => {
    const file = options.captured
      ? options.captured.find((entry) => entry.from === from && entry.specifier === specifier)?.file
      : resolveRelativeModule(from, specifier, resolveFile);
    if (!file) return;
    options.record?.({ from, specifier, file });
    let source = parsed.get(file);
    if (!source) {
      source = parseCvaSource(file, read(file));
      parsed.set(file, source);
    }
    return source;
  };
}

function jsxPositions(file: string, code: string) {
  const positions: { line: number; column: number; hash: string }[] = [];
  traverseFast(parseCvaSource(file, code).program, (node) => {
    if (node.type !== 'JSXElement' || !node.loc || node.start == null || node.end == null) return;
    positions.push({
      line: node.loc.start.line,
      column: node.loc.start.column + 1,
      hash: computeNodeHash(code.slice(node.start, node.end)),
    });
  });
  return positions;
}

/** A cva edit changes only string literals, so JSX traversal order is stable. */
export function remapCvaSource(file: string, before: string, after: string) {
  const original = jsxPositions(file, before);
  const updated = jsxPositions(file, after);
  if (original.length !== updated.length)
    throw new Error('INVALID_OUTPUT: A cva edit changed the JSX structure.');
  return original.map((old, index) => ({ old, next: updated[index] }));
}
