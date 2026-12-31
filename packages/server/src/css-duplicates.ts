import { projectCss } from './project-css.js';
import type { Declaration } from 'postcss';
import { parseStylesheet } from './css-rule-mutations.js';
import { contentDigest } from './mutation-service.js';
import type { ProjectPaths } from './project-paths.js';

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
  const status = { skipped: 0, limited: false };
  for (const { file, css } of projectCss(paths, status)) {
    try {
      scan(file, css);
    } catch {
      status.skipped++;
    }
    if (change || items.length >= cap) break;
  }
  return { items, skipped: status.skipped, limited: status.limited || items.length >= cap, change };
}
