import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';

const excluded = new Set([
  '..',
  'node_modules',
  '.next',
  '_next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  '.astro',
  'dist',
  'build',
  'out',
]);

export function projectSource(root: string, file: string) {
  const local = relative(root, file);
  if (isAbsolute(local) || local.split(sep).some((part) => excluded.has(part.toLowerCase())))
    return;
  return local.split(sep).join('/');
}

/** A development transform may see another plugin's output or a virtual
 * module with a real filename. Verify the path and bytes before stamping. */
export function authoredSource(root: string, resource: string, source: string) {
  const local = projectSource(root, resource);
  if (!local) return;
  try {
    const file = realpathSync(resource);
    if (projectSource(realpathSync(root), file) !== local || readFileSync(file, 'utf8') !== source)
      return;
    return { file, local };
  } catch {
    return;
  }
}
