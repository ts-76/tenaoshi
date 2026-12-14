import fs from 'node:fs';
import path from 'node:path';
import type { Declaration } from 'postcss';
import { isGeneratedStylesheet } from '@tenaoshi/core';
import { parseStylesheet } from './css-rule-mutations.js';
import { contentDigest } from './mutation-service.js';
import type { ProjectPaths } from './project-paths.js';
import { maxScanBytes } from './inline-style-scan.js';

type Finding = {
  file: string;
  selector: string;
  declaration: string;
  earlier: string;
  later: string;
  id: string | null;
};
const position = (d: Declaration) => d.source!.start!.line + ':' + d.source!.start!.column;
const cap = 500;

// Rebuild the candidate list from source on both preview and apply. The client
// supplies only an opaque ID, never offsets or replacement content.
export function scanDuplicates(paths: ProjectPaths, target?: string) {
  const items: Finding[] = [];
  let change: { file: string; expectedDigest: string; content: string } | undefined;
  let remaining = maxScanBytes,
    entries = 0,
    skipped = 0;
  const pending = [''];
  function scan(file: string, code: string) {
    const expectedDigest = contentDigest(code);
    const seen = new Map<string, Declaration>();
    const bom = Number(code.startsWith('\uFEFF'));
    parseStylesheet(code, file).walkDecls((d) => {
      if (items.length >= cap || change) return false;
      const rule = d.parent;
      if (!rule || !d.source?.start) return;
      // Direct declarations inside nested conditionals inherit the outer selector.
      let hasSelector = false;
      const context: string[] = [];
      for (let parent = d.parent; parent && parent.type !== 'root'; parent = parent.parent) {
        if (parent.type === 'rule') {
          hasSelector = true;
          context.push(parent.selector);
        } else if (parent.type === 'atrule') {
          if (!/^(media|supports|container|layer|scope|starting-style)$/i.test(parent.name)) return;
          context.push(
            '@' + parent.name + ' ' + (parent.params || '#' + parent.source?.start?.offset),
          );
        } else return;
        if (context.length > 32) return;
      }
      if (!hasSelector) return;
      context.reverse();
      const key = JSON.stringify([context, d.prop, d.value, !!d.important]);
      const prev = seen.get(key);
      seen.set(key, d);
      if (!prev?.source?.start || !prev.source.end) return;
      const start = prev.source.start.offset + bom;
      const end = prev.source.end.offset + bom;
      const raw = code.slice(start, end);
      const gap = code.slice(end, d.source.start.offset + bom);
      // Leave comments, hacks, fallbacks and non-adjacent matches untouched.
      const safe =
        prev.parent === rule &&
        d.prev() === prev &&
        /^[ \t\r\n\f]*$/.test(gap) &&
        raw.startsWith(prev.prop + (prev.raws.between ?? ':')) &&
        raw.endsWith(';') &&
        !raw.includes('/*') &&
        !d.toString().includes('/*') &&
        !/[*_]$/.test(prev.raws.before ?? '') &&
        !/[*_]$/.test(d.raws.before ?? '') &&
        (prev.raws.value?.raw ?? prev.value) === (d.raws.value?.raw ?? d.value);
      const id = safe ? contentDigest(JSON.stringify([file, expectedDigest, start, end])) : null;
      items.push({
        file,
        selector: context.join(' → ').slice(0, 300),
        declaration: d.toString().slice(0, 300),
        earlier: position(prev),
        later: position(d),
        id,
      });
      if (id && id === target)
        change = {
          file,
          expectedDigest,
          content: code.slice(0, start) + code.slice(end + gap.length),
        };
    });
  }
  while (pending.length && !change) {
    const folder = pending.pop()!;
    let dir: fs.Dir;
    try {
      dir = fs.opendirSync(path.join(paths.root, folder));
    } catch {
      skipped++;
      continue;
    }
    try {
      for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
        if (++entries > 20000 || items.length >= cap)
          return { items, skipped, limited: true, change };
        if (
          entry.name.startsWith('.') ||
          /^(node_modules|dist|out|build|coverage|vendor)$/i.test(entry.name)
        )
          continue;
        const file = folder ? folder + '/' + entry.name : entry.name;
        if (entry.isDirectory()) pending.push(file);
        if (!entry.isFile() || !file.endsWith('.css') || isGeneratedStylesheet(file)) continue;
        try {
          const absolute = paths.sourceFile(file);
          if (
            path.relative(paths.root, absolute).split(path.sep).join('/') !== file ||
            fs.statSync(absolute).size > Math.min(512 * 1024, remaining)
          ) {
            skipped++;
            continue;
          }
          const bytes = fs.readFileSync(absolute);
          remaining -= bytes.length;
          const code = bytes.toString('utf8');
          if (remaining < 0 || !bytes.equals(Buffer.from(code))) {
            skipped++;
            continue;
          }
          scan(file, code);
          if (change) break;
        } catch {
          skipped++;
        }
      }
    } finally {
      dir.closeSync();
    }
  }
  return { items, skipped, limited: items.length >= cap, change };
}
