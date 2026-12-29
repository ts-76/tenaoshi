import * as fs from 'node:fs';
import * as path from 'node:path';

export function resolveRelativeModule(
  from: string,
  specifier: string,
  resolveFile: (file: string) => string,
) {
  if (!/^\.\.?\//.test(specifier)) return;
  const base = path.resolve(path.dirname(from), specifier);
  const candidates = /\.[jt]sx?$/.test(base)
    ? [base]
    : ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'].map(
        (suffix) => base + suffix,
      );
  const existing = candidates.filter((file) =>
    fs.statSync(file, { throwIfNoEntry: false })?.isFile(),
  );
  if (existing.length !== 1 || !/\.[jt]sx?$/.test(existing[0])) return;
  const file = resolveFile(existing[0]);
  if (/\.[jt]sx?$/.test(file)) return file;
}
