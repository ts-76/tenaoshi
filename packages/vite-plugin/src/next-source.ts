import { authoredSource } from './authored-source.js';
import { stampJSX } from './stamp-jsx.js';

// Keep the App Router source policy independent of webpack and Vite hooks.
// Only native tags carry project-relative IDs and per-element hashes.
export function stampNextSource(root: string, resource: string, source: string) {
  if (!/\.(?:jsx?|tsx)$/.test(resource)) return;
  const original = authoredSource(root, resource, source);
  if (!original || original.local.split('/').some((part) => part.startsWith('.'))) return;
  return stampJSX(source, original.file, 'data-source', original.local);
}
