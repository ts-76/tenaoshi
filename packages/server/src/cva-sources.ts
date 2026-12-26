import * as fs from 'node:fs';
import * as path from 'node:path';
import { traverseFast } from '@babel/types';
import { computeNodeHash, parseCvaSource, type LoadCvaSource } from '@tenaoshi/ast-writer';

export function cvaSourceLoader(
  resolveFile: (file: string) => string,
  read: (file: string) => string,
  captured?: ReadonlySet<string>,
): LoadCvaSource {
  const parsed = new Map<string, ReturnType<typeof parseCvaSource>>();
  return (from, specifier) => {
    if (!/^\.\.?\//.test(specifier)) return;
    const base = path.resolve(path.dirname(from), specifier);
    const candidates = /\.[jt]sx?$/.test(base)
      ? [base]
      : [
          '',
          '.ts',
          '.tsx',
          '.js',
          '.jsx',
          '/index.ts',
          '/index.tsx',
          '/index.js',
          '/index.jsx',
        ].map((suffix) => base + suffix);
    const baseline = captured && candidates.filter((file) => captured.has(file));
    const existing = baseline?.length
      ? baseline
      : candidates.filter((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile());
    if (existing.length !== 1 || !/\.[jt]sx?$/.test(existing[0])) return;
    const file = baseline?.length ? existing[0] : resolveFile(existing[0]);
    if (!/\.[jt]sx?$/.test(file) || (captured && !captured.has(file))) return;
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
