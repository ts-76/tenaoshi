import { fileURLToPath } from 'node:url';
import typescript from 'typescript/package.json' with { type: 'json' };

// TypeScript exposes its manifest but does not export the CLI as a package subpath.
export const tscBin = fileURLToPath(
  new URL(typescript.bin.tsc, import.meta.resolve('typescript/package.json')),
);
