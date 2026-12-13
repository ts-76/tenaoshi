import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ProjectPaths } from './project-paths.js';

const raster = /\.(?:png|jpe?g|webp|gif|avif)$/i;

// Only expose URL paths for existing public files. Never follow links or write image bytes.
export function scanImages(paths: ProjectPaths) {
  const images: string[] = [];
  let remaining = 5000;
  let limited = false;
  function visit(parts: string[]) {
    const directory = path.join(paths.root, 'public', ...parts);
    if (
      !fs.lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() ||
      paths.resolve(directory) !== directory
    )
      return;
    const handle = fs.opendirSync(directory);
    try {
      for (let entry; (entry = handle.readSync());) {
        if (--remaining < 0 || images.length >= 300) {
          limited = true;
          return;
        }
        const name = entry.name;
        if (
          // Vite decodes public paths with decodeURI, leaving encoded URL delimiters intact.
          /[#%&+,;=$]/.test(name) ||
          name.startsWith('.') ||
          name.toLowerCase() === 'node_modules' ||
          /[\\<>:"|?*]|[. ]$/.test(name)
        )
          continue;
        // Match Vite's internal request prefixes without hiding ordinary @ folders.
        if (parts.length === 0 && (name === '@fs' || name === '@id')) continue;
        if (parts.length === 1 && parts[0] === '@vite' && /^(client|env)/.test(name)) continue;
        const next = [...parts, name];
        if (entry.isDirectory()) {
          if (parts.length < 12) visit(next);
          else limited = true;
        } else if (entry.isFile() && raster.test(name)) {
          const stat = fs.lstatSync(path.join(directory, name), { throwIfNoEntry: false });
          if (stat?.isFile() && stat.nlink === 1)
            images.push(
              '/' + next.map((part) => encodeURIComponent(part).replaceAll('%40', '@')).join('/'),
            );
        }
      }
    } finally {
      handle.closeSync();
    }
  }
  visit([]);
  return { images: images.sort(), limited };
}
