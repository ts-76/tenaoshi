import fs from 'node:fs';
import path from 'node:path';
import { isGeneratedStylesheet } from '@tenaoshi/core';
import type { ProjectPaths } from './project-paths.js';
import { maxScanBytes } from './inline-style-scan.js';

export function* projectCss(
  paths: ProjectPaths,
  status: { skipped: number; limited: boolean },
  mode: 'css' | 'discovery' = 'css',
  moduleFiles?: Set<string>,
) {
  let remaining = maxScanBytes,
    entries = 0;
  const pending = [''];
  while (pending.length) {
    const folder = pending.pop()!;
    let dir: fs.Dir;
    try {
      dir = fs.opendirSync(path.join(paths.root, folder));
    } catch {
      status.skipped++;
      continue;
    }
    try {
      for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
        if (++entries > 20000) {
          status.limited = true;
          return;
        }
        if (
          entry.name.startsWith('.') ||
          /^(node_modules|dist|out|build|coverage|vendor)$/i.test(entry.name)
        )
          continue;
        const file = folder ? folder + '/' + entry.name : entry.name;
        if (entry.isDirectory()) pending.push(file);
        else moduleFiles?.add(file);
        const supported =
          mode === 'discovery'
            ? /\.(?:s?css|[jt]sx|vue|astro|svelte)$/i.test(file)
            : file.endsWith('.css');
        if (!entry.isFile() || !supported || isGeneratedStylesheet(file)) continue;
        try {
          const absolute = paths.sourceFile(file);
          if (
            path.relative(paths.root, absolute).split(path.sep).join('/') !== file ||
            fs.statSync(absolute).size > Math.min(512 * 1024, remaining)
          ) {
            status.skipped++;
            continue;
          }
          const bytes = fs.readFileSync(absolute);
          remaining -= bytes.length;
          const code = bytes.toString('utf8');
          if (remaining < 0 || !bytes.equals(Buffer.from(code))) {
            status.skipped++;
            continue;
          }
          yield { file, css: code };
        } catch {
          status.skipped++;
        }
      }
    } finally {
      dir.closeSync();
    }
  }
}
