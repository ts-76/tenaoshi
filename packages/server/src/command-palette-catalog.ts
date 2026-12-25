import { opendirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { searchComponents, searchTokens } from './mcp-search.js';
import type { ProjectPaths } from './project-paths.js';

function projectFiles(paths: ProjectPaths) {
  const folders = [''];
  const items: string[] = [];
  let visited = 0;
  let skipped = 0;
  while (folders.length) {
    const folder = folders.pop()!;
    try {
      const dir = opendirSync(join(paths.root, folder));
      try {
        for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
          if (++visited > 20000 || items.length === 2000)
            return { items, truncated: true, skipped };
          if (
            entry.name.startsWith('.') ||
            /^(node_modules|dist|out|build|coverage|vendor|tests?|__tests__)$/i.test(entry.name)
          )
            continue;
          const file = posix.join(folder, entry.name);
          if (entry.isDirectory()) folders.push(file);
          else if (entry.isFile() && /\.(?:[jt]sx?|vue|svelte|astro|html|s?css)$/i.test(file))
            items.push(file);
        }
      } finally {
        dir.closeSync();
      }
    } catch {
      skipped++;
    }
  }
  return { items, truncated: false, skipped };
}

export function commandPaletteCatalog(paths: ProjectPaths) {
  const files = projectFiles(paths);
  const components = searchComponents(paths, '', 1000);
  const tokens = searchTokens(paths, '', 1000);
  return {
    files: files.items,
    components: components.items,
    tokens: tokens.items,
    partial: [files, components, tokens].some((result) => result.truncated || result.skipped > 0),
  };
}
