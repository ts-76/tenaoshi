import postcss from 'postcss';
import * as scss from 'postcss-scss';
import { scanJsx } from './jsx.js';
import { css, expand } from './export.js';
import { categoryOf, values } from './values.js';
import type { CssSource, DraftToken, TokenPlan } from './index.js';

export type MigrationSite = {
  /** Scale key of the literal, such as `spacing:12px`. */
  key: string;
  file: string;
  line: number;
  selector: string;
  property: string;
  before: string;
  /** Full shorthand containing this literal. Equal components are selected together. */
  compound?: string;
  important: boolean;
  options: string[];
  /** The source rule cannot be reproduced by a flat CSS preview. */
  contextual?: true;
};
export type MigrationPatch = {
  replacements: (Omit<MigrationSite, 'key' | 'options'> & { after: string })[];
  definitions?: { file: string; rules: string[] };
};

/** Whether a literal can become `var(name, literal)`. Arbitrary utilities allow fewer names. */
export function fitsReference(name: string, { property, before }: Use) {
  if (('var(' + name + ', ' + before + ')').length > 128) return false;
  // Tailwind reads underscores as spaces.
  return (
    !property.includes('[') || (!name.includes('_') && property.length + name.length + 7 <= 128)
  );
}
export type Use = Pick<MigrationSite, 'property' | 'before'>;

const light = ':root, [data-theme="light"]';
const dark = '[data-theme="dark"]';
type Definition = { selector: string; value: string; file: string };

export function planTokenMigration(
  sources: CssSource[],
  plan: TokenPlan,
  tokens: DraftToken[],
  { compound = true } = {},
) {
  if (plan.skipped || plan.limited) throw new Error('Migration requires a complete scan.');
  const rows = expand(plan, tokens);
  const byName = new Map(rows.map((row) => [row.name, row]));
  const definitions = new Map<string, Definition[]>();
  const reserved = new Set<string>();
  const sheets = new Map<string, ReturnType<typeof postcss.parse>>();
  const originals = new Map<string, string>();
  for (const { file, css: source } of sources) {
    if (originals.has(file)) throw new Error('Duplicate migration source.');
    originals.set(file, source);
    const writable = /\.css$/i.test(file) && !/\.module\.css$/i.test(file);
    if (!writable) {
      // References inserted by a previous batch can reuse a verified CSS definition.
      const other = source.replace(/var\(\s*--[\w-]+(?=\s*[,)])/gi, '');
      for (const [name] of other.matchAll(/--[\w-]+/g)) reserved.add(name);
      continue;
    }
    const sheet = postcss.parse(source);
    sheets.set(file, sheet);
    sheet.walkDecls((decl) => {
      if (!decl.prop.startsWith('--')) return;
      const parent = decl.parent;
      const list = definitions.get(decl.prop) ?? [];
      list.push({
        file,
        selector:
          !decl.important && parent?.type === 'rule' && parent.parent?.type === 'root'
            ? parent.selector
            : '',
        value: decl.value,
      });
      definitions.set(decl.prop, list);
    });
  }
  // Also account for escaped @property names, custom properties and var() calls.
  // A new global definition must not activate unrelated fallbacks.
  for (const { css: source } of sources) {
    const text = source.replace(/\/\*[\s\S]*?\*\//g, ' ');
    const decoded = text.replace(/\\(?:([a-f\d]{1,6})(?:\r\n|\s)?|([^\r\n\f]))/gi, (_, hex, char) =>
      hex ? String.fromCodePoint(Math.min(0x10ffff, Number.parseInt(hex, 16))) : char,
    );
    for (const [, name] of decoded.matchAll(/@property\s+(--[\w-]+)/gi)) reserved.add(name);
    for (const [, name] of decoded.matchAll(/var\(\s*(--[\w-]+)/gi))
      if (!definitions.has(name)) reserved.add(name);
    if (decoded !== text) {
      const counts = new Map<string, number>();
      for (const [, name] of text.matchAll(/(--[\w-]+)\s*:/g))
        counts.set(name, (counts.get(name) ?? 0) + 1);
      for (const [, name] of decoded.matchAll(/(--[\w-]+)\s*:/g)) {
        const count = counts.get(name) ?? 0;
        if (!count) reserved.add(name);
        else counts.set(name, count - 1);
      }
    }
  }
  const available = new Map<string, boolean>();
  function usable(name: string): boolean {
    if (available.has(name)) return available.get(name)!;
    const row = byName.get(name)!;
    const defs = definitions.get(name) ?? [];
    const matches = (selector: string, mode: 'light' | 'dark') => {
      const cell = row[mode]!;
      return defs.some(
        (d) =>
          d.selector === selector &&
          (cell.ref
            ? d.value === 'var(' + cell.ref + ')'
            : (row.category === 'color' || !/\s/.test(d.value.trim())) &&
              values(row.category, d.value)[0] === cell.value),
      );
    };
    const valid =
      !reserved.has(name) &&
      !!row.light &&
      !!row.dark &&
      [row.light, row.dark].every((cell) =>
        cell.ref ? usable(cell.ref) : !/^(\$|--)/.test(cell.value),
      ) &&
      (!defs.length ||
        (defs.length === 1 && matches(':root', 'light') && matches(':root', 'dark')) ||
        (defs.length === 2 &&
          defs[0].file === defs[1].file &&
          matches(light, 'light') &&
          matches(dark, 'dark')));
    available.set(name, valid);
    return valid;
  }
  const candidates = new Map<string, string[]>();
  for (const row of rows) {
    if (!usable(row.name)) continue;
    let primitive = row;
    while (primitive.light?.ref) primitive = byName.get(primitive.light.ref)!;
    const merges = tokens.find((t) => t.name === primitive.name)?.merge ?? [];
    for (const key of [row.category + ':' + row.light!.value, ...merges]) {
      const names = candidates.get(key) ?? [];
      names.push(row.name);
      candidates.set(key, names);
    }
  }
  const sites: MigrationSite[] = [];
  type Span = { start: number; end: number; kind: 'css' | 'style' | 'utility' };
  const spans: Span[][] = [];
  function optionsFor(property: string, raw: string, utility?: string) {
    const category = categoryOf(property);
    if (!category || (category !== 'color' && /\s/.test(raw))) return;
    const key = category + ':' + values(category, raw)[0];
    const use = { property: utility ?? property, before: raw };
    const options = candidates.get(key)?.filter((name) => fitsReference(name, use));
    return options?.length ? { key, options } : undefined;
  }
  for (const [file, source] of originals) {
    if (/\.scss$/i.test(file) && !/\.module\.scss$/i.test(file))
      sheets.set(file, scss.parse(source));
    if (!/\.[jt]sx$/i.test(file)) continue;
    scanJsx(file, source, (site, raw, utility, _, span) => {
      if (!span || utility || raw.length > 128) return;
      if (span.kind === 'utility') {
        // Preserve variants. Limit this to unambiguous, single-value arbitrary utilities.
        if (
          !/^(?:[\w-]+:)*(?:p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|rounded)-\[[\d.]+[a-z%]*\]$/.test(
            site.value,
          )
        )
          return;
      }
      const match = optionsFor(
        site.property,
        raw,
        span.kind === 'utility' ? site.value : undefined,
      );
      if (!match) return;
      sites.push({
        ...match,
        file,
        line: site.line,
        selector: site.selector,
        property: span.kind === 'utility' ? site.value : site.property,
        before: raw,
        important: false,
      });
      spans.push([span]);
    });
  }
  // Count exclusions only for supported stylesheet properties. Module styles
  // are excluded as whole files, and existing var() references need no migration.
  const excluded = {
    context: 0,
    dynamic: 0,
    duplicate: 0,
    unmatched: 0,
    modules: sources.filter((s) => /\.module\.s?css$/i.test(s.file)).length,
  };
  for (const [file, sheet] of sheets) {
    const source = originals.get(file)!;
    const bom = Number(source.startsWith('\uFEFF'));
    const duplicates = new WeakMap<object, Set<string>>();
    sheet.walkDecls((decl) => {
      const prop = decl.prop.toLowerCase();
      const category = categoryOf(prop);
      if (!category || /^var\(/i.test(decl.value)) return;
      const parent = decl.parent!;
      // Keep source offsets, never flatten selectors or move declarations
      // between layers. Sass control flow and other at-rules are not static.
      const path: string[] = [];
      let selector = false;
      for (let node = parent; node.type !== 'root'; node = node.parent!) {
        if (node.type === 'rule') {
          selector = true;
          path.push(node.selector);
        } else if (node.type === 'atrule' && /^(media|layer)$/i.test(node.name)) {
          path.push(('@' + node.name + ' ' + node.params).trim());
        } else {
          excluded.context++;
          return;
        }
        const part = path[path.length - 1];
        if (path.length > 16 || part.length > 300 || /#\{|\$[\w-]|:$/.test(part)) {
          excluded.context++;
          return;
        }
      }
      if (!selector || path.join(' > ').length > 300) {
        excluded.context++;
        return;
      }
      let repeated = duplicates.get(parent);
      if (!repeated) {
        const seen = new Set<string>();
        repeated = new Set();
        for (const sibling of parent.nodes!) {
          if (sibling.type !== 'decl') continue;
          const key = sibling.prop.toLowerCase();
          if (seen.has(key)) repeated.add(key);
          seen.add(key);
        }
        duplicates.set(parent, repeated);
      }
      if (repeated.has(prop)) {
        excluded.duplicate++;
        return;
      }
      const start =
        decl.source!.start!.offset + decl.prop.length + (decl.raws.between ?? ':').length + bom;
      const shorthand = category !== 'color' && /\s/.test(decl.value);
      const maxParts = /^(padding|margin|border-radius)$/.test(prop)
        ? 4
        : /^(gap|(?:margin|padding)-(inline|block)|border-(top|bottom)-(left|right)-radius)$/.test(
              prop,
            )
          ? 2
          : 1;
      if (
        decl.raws.value ||
        decl.value.length > 128 ||
        decl.prop !== prop ||
        !source.startsWith(decl.value, start) ||
        (shorthand &&
          (!compound ||
            /[^\S \t\n\f\r]/.test(decl.value) ||
            decl.value.split(/\s+/).length > maxParts)) ||
        !values(category, decl.value, prop).length
      ) {
        excluded.dynamic++;
        return;
      }
      // values() above accepts only static lengths and margin auto for these shorthands. Do not
      // split functions, substitutions, comments or previously migrated values.
      const parts = new Map<string, Span[]>();
      if (shorthand) {
        for (const part of decl.value.matchAll(/\S+/g)) {
          const offset = start + part.index;
          const list = parts.get(part[0]) ?? [];
          list.push({ start: offset, end: offset + part[0].length, kind: 'css' });
          parts.set(part[0], list);
        }
      } else {
        parts.set(decl.value, [{ start, end: start + decl.value.length, kind: 'css' }]);
      }
      const contextual =
        shorthand ||
        path.length > 1 ||
        parent.nodes!.some((node) => node.type !== 'decl' && node.type !== 'comment');
      const label = path.reverse().join(' > ');
      const count = sites.length;
      for (const [before, ranges] of parts) {
        const match = optionsFor(prop, before);
        if (!match) continue;
        sites.push({
          ...match,
          file,
          line: decl.source!.start!.line,
          selector: label,
          property: prop,
          before,
          ...(shorthand ? { compound: decl.value } : {}),
          important: !!decl.important,
          ...(contextual ? { contextual: true } : {}),
        });
        spans.push(ranges);
      }
      if (sites.length === count) excluded.unmatched++;
    });
  }

  const destinations = [...sheets.keys()].filter((file) => /\.css$/i.test(file));
  // New variables belong next to the ones that the project already defines globally.
  const globals = new Map<string, number>();
  for (const list of definitions.values())
    for (const { file, selector } of list)
      if (selector === ':root' || selector === light)
        globals.set(file, (globals.get(file) ?? 0) + 1);
  const home = [...globals].sort((a, b) => b[1] - a[1])[0]?.[0];
  function preview(choices: [number, number][], destination: string) {
    const selected = new Set<number>();
    const needed = new Set<string>();
    const changed = new Set<string>();
    const patch: MigrationPatch = { replacements: [] };
    function include(name: string) {
      if (needed.has(name)) return;
      needed.add(name);
      const row = byName.get(name)!;
      for (const cell of [row.light, row.dark]) if (cell?.ref) include(cell.ref);
    }
    if (!choices.length || !destinations.includes(destination))
      throw new Error('Invalid migration selection.');
    const edits = new Map<string, (Span & { text: string })[]>();
    for (const [index, option] of choices) {
      const site = sites[index];
      const name = site?.options[option];
      if (!Number.isInteger(index) || !Number.isInteger(option) || !name || selected.has(index))
        throw new Error('Invalid migration selection.');
      selected.add(index);
      include(name);
      const after = 'var(' + name + ', ' + site.before + ')';
      if (after.length > 128) throw new Error('Token reference is too long.');
      const { key: _key, options: _options, ...target } = site;
      patch.replacements.push({ ...target, after });
      const [span] = spans[index];
      const text =
        span.kind === 'style'
          ? JSON.stringify(after)
          : span.kind === 'utility'
            ? site.property.slice(0, site.property.indexOf('[')) +
              '[var(' +
              name +
              ',' +
              site.before +
              ')]'
            : after;
      const list = edits.get(site.file) ?? [];
      for (const range of spans[index]) list.push({ ...range, text });
      edits.set(site.file, list);
      changed.add(site.file);
    }
    const missing = rows.filter((row) => needed.has(row.name) && !definitions.has(row.name));
    if (missing.length) {
      patch.definitions = { file: destination, rules: css(missing, false).split('\n\n') };
      changed.add(destination);
    }
    const changes = [...changed].map((file) => {
      const before = originals.get(file)!;
      let content = '';
      let offset = 0;
      for (const edit of (edits.get(file) ?? []).sort((a, b) => a.start - b.start)) {
        if (edit.start < offset) throw new Error('Overlapping migration edits.');
        content += before.slice(offset, edit.start) + edit.text;
        offset = edit.end;
      }
      content += before.slice(offset);
      if (file === destination && patch.definitions) {
        const newline = before.includes('\r\n') ? '\r\n' : '\n';
        content += (content.endsWith('\n') ? '' : '\n')
          .concat('\n', patch.definitions.rules.join('\n\n'), '\n')
          .replaceAll('\n', newline);
      }
      return { file, before, content };
    });
    return { changes, patch };
  }
  return {
    sites,
    home,
    destinations,
    targets: rows.filter((row) => usable(row.name)),
    excluded,
    preview,
  };
}
