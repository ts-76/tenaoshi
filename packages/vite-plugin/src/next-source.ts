import { readFileSync, realpathSync } from 'node:fs';
import { relative, isAbsolute, sep } from 'node:path';
import { stampJSX } from './stamp-jsx.js';

// Keep the App Router source policy independent of webpack and Vite hooks.
// Only native tags carry project-relative IDs and per-element hashes.
export function stampNextSource(root: string, resource: string, source: string) {
  if (!/\.(?:jsx?|tsx)$/.test(resource)) return;
  const file = realpathSync(resource);
  const local = relative(realpathSync(root), file);
  if (
    isAbsolute(local) ||
    local.split(sep).some((part) => part.startsWith('.') || part === 'node_modules') ||
    readFileSync(file, 'utf8') !== source
  )
    return;
  return stampJSX(source, file, 'data-source', local.split(sep).join('/'));
}
