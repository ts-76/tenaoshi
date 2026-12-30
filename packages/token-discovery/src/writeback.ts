import postcss from 'postcss';
import type { CssSource } from './index.js';

export type TokenWriteback = {
  action: 'rename' | 'redirect' | 'merge';
  source: string;
  target: string;
};

type Edit = { start: number; end: number; text: string };
const valid = /^--[A-Za-z_][\w-]{0,61}$/;
const identifier = /--[\w\u0080-\uffff-]+/g;
const escape = /\\(?:([a-f\d]{1,6})(?:\r\n|\s)?|([^\r\n\f]))/gi;
function mask(css: string) {
  // Preserve UTF-16 source offsets while excluding comments and string contents.
  return css.replace(/\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g, (part) =>
    (part.startsWith('/') ? ' ' : '#').repeat(part.length),
  );
}

/** Plans plain CSS edits only. Callers must verify all source digests again before applying. */
export function planTokenWriteback(
  sources: CssSource[],
  op: TokenWriteback,
  status?: { limited: boolean; skipped: number },
) {
  const { source, target, action } = op;
  if (status?.limited || status?.skipped) throw Error('Writeback requires a complete scan.');
  if (
    typeof source !== 'string' ||
    typeof target !== 'string' ||
    !valid.test(source) ||
    !valid.test(target) ||
    source === target ||
    !['rename', 'redirect', 'merge'].includes(action)
  )
    throw Error('Invalid token writeback.');
  const changes: { file: string; before: string; content: string }[] = [];
  const files = new Set<string>();
  const definitions = new Set<string>();
  const edges = new Map<string, Set<string>>();
  let references = 0;
  for (const { file, css: before } of sources) {
    if (files.has(file)) throw Error('Duplicate writeback source.');
    files.add(file);
    const writable = /\.css$/i.test(file) && !/\.module\.css$/i.test(file);
    const bom = before.startsWith('\ufeff') ? '\ufeff' : '';
    const css = before.slice(bom.length);
    const text = writable ? mask(css) : css;
    const unsupported = (): never => {
      throw Error('Unsupported token syntax or scope in ' + file);
    };
    const names = new Map<number, string>();
    for (const match of text.matchAll(identifier)) {
      if (match[0] === source || match[0] === target) {
        if (match[0] === target && action === 'rename')
          throw Error('Destination token already in use.');
        if (!writable) unsupported();
        names.set(match.index, match[0]);
      }
    }
    if (text.includes('\\')) {
      const decoded = text.replace(escape, (_, hex, char) =>
        hex ? String.fromCodePoint(Math.min(0x10ffff, parseInt(hex, 16))) : char,
      );
      if (
        names.size ||
        [...decoded.matchAll(identifier)].some((m) => m[0] === source || m[0] === target)
      )
        unsupported();
    }
    if (!writable) continue;
    const sheet = postcss.parse(css);
    const edits: Edit[] = [];
    sheet.walkDecls((decl) => {
      const start = decl.source!.start!.offset;
      const end = decl.source!.end!.offset;
      const prop = decl.prop;
      const removing = prop === source && action === 'merge';
      if (prop === source || prop === target) {
        const parent = decl.parent;
        if (
          !parent ||
          parent.type !== 'rule' ||
          parent.parent?.type !== 'root' ||
          decl.important ||
          names.get(start) !== prop
        )
          return unsupported();
        const selector = parent.selector.trim();
        const mode =
          selector === ':root' || selector === ':root, [data-theme="light"]'
            ? 'light'
            : selector === '[data-theme="dark"]' || selector === '.dark'
              ? 'dark'
              : undefined;
        if (!mode) return unsupported();
        const key = prop + ':' + mode;
        if (definitions.has(key)) throw Error('Ambiguous token definition: ' + prop);
        definitions.add(key);
        names.delete(start);
        if (removing) edits.push({ start, end, text: '' });
        else if (prop === source && action === 'rename')
          edits.push({ start, end: start + prop.length, text: target });
      }
      const valueStart = start + prop.length + (decl.raws.between?.length ?? 0);
      const value = text.slice(valueStart, end);
      for (const match of value.matchAll(
        /(?<![\w\u0080-\uffff-])var\(\s*(--[\w\u0080-\uffff-]+)(?=\s*[,)]|$)/gi,
      )) {
        const ref = match[1];
        const offset = valueStart + match.index + match[0].length - ref.length;
        if (ref === source || ref === target) {
          if (/\burl\(/i.test(value) || names.get(offset) !== ref) unsupported();
          names.delete(offset);
          if (ref === source && !removing) {
            edits.push({ start: offset, end: offset + source.length, text: target });
            references++;
          }
        }
        if (!removing && prop.startsWith('--')) {
          const owner = prop === source && action === 'rename' ? target : prop;
          const deps = edges.get(owner) ?? new Set<string>();
          deps.add(ref === source ? target : ref);
          edges.set(owner, deps);
        }
      }
    });
    if (names.size) unsupported();
    if (!edits.length) continue;
    let content = bom,
      cursor = 0;
    for (const edit of edits) {
      if (edit.start < cursor) unsupported();
      content += css.slice(cursor, edit.start) + edit.text;
      cursor = edit.end;
    }
    content += css.slice(cursor);
    postcss.parse(content);
    changes.push({ file, before, content });
  }
  if (
    !definitions.has(source + ':light') ||
    (action !== 'rename' && !definitions.has(target + ':light'))
  )
    throw Error('Expected a global :root token definition.');
  if (!changes.length) throw Error('No references to redirect.');
  // A redirected reference may form a cycle through any number of aliases.
  const pending = new Set(edges.get(target));
  for (const name of pending) {
    if (name === target) throw Error('Token writeback would create a reference cycle.');
    for (const next of edges.get(name) ?? []) pending.add(next);
  }
  return {
    changes,
    definitions: action === 'redirect' ? 0 : 1 + Number(definitions.has(source + ':dark')),
    references,
  };
}
