import type { TokenPolicy } from './governance.js';
import { htmlCatalog } from './catalog.js';
import { converter, parse } from 'culori';
import {
  draftEntries,
  validateTokenDraft,
  type TokenPlan,
  type DraftToken,
  type ScaleEntry,
} from './organize.js';
import type { TokenCategory } from './index.js';

export type TokenFormat =
  | 'css'
  | 'tailwind'
  | 'dtcg'
  | 'typescript'
  | 'figma'
  | 'audit'
  | 'html'
  | 'catalog';
export type TokenFile = { name: string; content: string };
type Mode = 'light' | 'dark';
type Cell = { value: string; ref?: string };
type Row = {
  name: string;
  level: DraftToken['level'];
  category: TokenCategory;
  light?: Cell;
  dark?: Cell;
};
const modes = ['light', 'dark'] as const;
const typeParts = ['font-size', 'font-weight', 'line-height'] as const;
const namespaces = {
  color: 'color',
  spacing: 'spacing',
  radius: 'radius',
  'font-size': 'text',
  'font-weight': 'font-weight',
  'line-height': 'leading',
};
const srgb = converter('rgb');
const json = (value: unknown) => JSON.stringify(value, null, 2);
const file = (name: string, content: string): TokenFile => ({ name, content: content + '\n' });

/** Values that a CSS custom property can hold as they are. */
export const scalar =
  /^(?:#[\da-f]{3,8}|(?:rgb|oklch)\([\d.e+% /-]+\)|[\d.]+(?:px|rem|em|%|vh|vw|ch)?|--[\w-]+|\$[\w-]+)$/i;
export function expand(plan: TokenPlan, tokens: DraftToken[]) {
  validateTokenDraft(plan, tokens);
  if (!tokens.length) throw new Error('Save a non-empty token draft first.');
  const entries = draftEntries(plan, tokens);
  const ids = new Map(tokens.map((t) => [t.id, t]));
  function resolve(token: DraftToken, mode: Mode): ScaleEntry {
    const key = token[mode] ?? token.light;
    return token.level === 'primitive' ? entries.get(key)! : resolve(ids.get(key)!, mode);
  }
  const rows = new Map<string, Row>();
  for (const token of tokens) {
    const light = resolve(token, 'light');
    const dark = resolve(token, 'dark');
    const parts = light.category === 'typography' ? typeParts : [light.category];
    for (const [index, category] of parts.entries()) {
      const suffix = light.category === 'typography' ? '-' + category : '';
      const name = token.name + suffix;
      const row: Row = { name, level: token.level, category };
      for (const mode of modes) {
        const entry = mode === 'light' ? light : dark;
        const value = suffix ? entry.value.split(' / ')[index] : entry.value;
        if (!value || value === '–') continue;
        // A caller can supply a plan manually. Accept only scalar CSS syntax.
        if (!scalar.test(value)) throw new Error('Invalid scale value: ' + name);
        const ref =
          token.level === 'primitive'
            ? undefined
            : ids.get(token[mode] ?? token.light)!.name + suffix;
        row[mode] = { value, ref };
      }
      if (!row.light && !row.dark) continue;
      if (rows.has(name)) throw new Error('Expanded token name collision: ' + name);
      rows.set(name, row);
    }
  }
  return [...rows.values()];
}

export function css(rows: Row[], tailwind: boolean) {
  const source = (name: string) => (tailwind ? '--tn-source-' + name.slice(2) : name);
  const blocks = modes.map((mode) => {
    const declarations = rows.map((row) => {
      const cell = row[mode];
      let value = cell?.value ?? 'initial';
      if (cell?.ref) value = 'var(' + source(cell.ref) + ')';
      else if (value.startsWith('--')) value = 'var(' + value + ')';
      else if (value.startsWith('$'))
        throw new Error('Resolve the Sass reference before CSS export: ' + value);
      return '  ' + source(row.name) + ': ' + value + ';';
    });
    const selector = mode === 'light' ? ':root, [data-theme="light"]' : '[data-theme="dark"]';
    return selector + ' {\n' + declarations.join('\n') + '\n}';
  });
  if (tailwind) {
    const seen = new Set<string>();
    const bindings = rows.map((row) => {
      const prefix = '--' + namespaces[row.category] + '-';
      const name = row.name.startsWith(prefix) ? row.name : prefix + row.name.slice(2);
      if (seen.has(name)) throw new Error('Tailwind theme name collision: ' + name);
      seen.add(name);
      return '  ' + name + ': var(' + source(row.name) + ');';
    });
    blocks.push('@theme inline {\n' + bindings.join('\n') + '\n}');
  }
  return blocks.join('\n\n');
}

function typed(category: TokenCategory, value: string) {
  if (category === 'color') {
    const color = parse(value);
    if (!color) throw new Error('Invalid color: ' + value);
    const alpha = color.alpha ?? 1;
    if (color.mode === 'oklch')
      return {
        $type: 'color',
        $value: {
          colorSpace: 'oklch',
          components: [color.l, color.c, (((color.h ?? 0) % 360) + 360) % 360],
          alpha,
        },
      };
    const { r, g, b } = srgb(color);
    return { $type: 'color', $value: { colorSpace: 'srgb', components: [r, g, b], alpha } };
  }
  if (category === 'font-weight' && Number.isFinite(Number(value)))
    return { $type: 'fontWeight', $value: Number(value) };
  if (category === 'line-height' && Number.isFinite(Number(value)))
    return { $type: 'number', $value: Number(value) };
  const dimension = /^([\d.]+)(px|rem)$/.exec(value);
  if (dimension || value === '0')
    return {
      $type: 'dimension',
      $value: { value: parseFloat(value), unit: dimension?.[2] ?? 'px' },
    };
  return { $type: 'string', $value: value };
}

function dtcg(rows: Row[], mode: Mode) {
  const levels = new Map(rows.map((row) => [row.name, row.level]));
  const groups: Record<string, Record<string, unknown>> = {};
  for (const row of rows) {
    const cell = row[mode];
    if (!cell) continue;
    const token = typed(row.category, cell.value);
    const group = (groups[row.level] ??= {});
    group[row.name] = {
      ...token,
      ...(token.$type === 'dimension' || token.$type === 'string'
        ? { $extensions: { 'dev.tenaoshi.category': row.category } }
        : {}),
      $value: cell.ref ? '{' + levels.get(cell.ref) + '.' + cell.ref + '}' : token.$value,
    };
  }
  return json(groups);
}

function bindings(rows: Row[]) {
  return modes.flatMap((mode) => {
    const values = Object.fromEntries(
      rows.flatMap((row) => (row[mode] ? [[row.name, row[mode].value]] : [])),
    );
    const refs = Object.fromEntries(
      rows.flatMap((row) => (row[mode]?.ref ? [[row.name, row[mode].ref]] : [])),
    );
    return [
      { name: mode, data: values },
      { name: mode + 'References', data: refs },
    ];
  });
}

export function moduleFiles(rows: Row[]) {
  const entries = bindings(rows);
  const js = entries.map(({ name, data }) => 'export const ' + name + ' = ' + json(data) + ';');
  const types = entries.map(
    ({ name, data }) => 'export declare const ' + name + ': Readonly<' + json(data) + '>;',
  );
  types.push('export type TokenName = keyof typeof light | keyof typeof dark;');
  return [file('index.js', js.join('\n')), file('index.d.ts', types.join('\n'))];
}

function typescript(rows: Row[]) {
  const exports = bindings(rows).map(
    ({ name, data }) => 'export const ' + name + ' = ' + json(data) + ' as const;',
  );
  return (
    exports.slice(0, 2).join('\n') +
    '\n\n' +
    exports.slice(2).join('\n') +
    '\n\nexport type TokenName = keyof typeof light | keyof typeof dark;'
  );
}

function figma(rows: Row[]) {
  // Figma uses one type per variable across modes. Keep units and wide-gamut
  // values as strings throughout an alias chain when no lossless mapping exists.
  const formats = new Map<string, string>();
  const byName = new Map(rows.map((row) => [row.name, row]));
  for (const row of rows) {
    const values = [row.light?.value, row.dark?.value].filter((v): v is string => v !== undefined);
    const type =
      row.category === 'color' &&
      values.every((v) => {
        const color = srgb(v);
        return color && [color.r, color.g, color.b].every((c) => c >= 0 && c <= 1);
      })
        ? 'COLOR'
        : values.every((v) => /^[\d.]+(?:px)?$/.test(v))
          ? 'FLOAT'
          : 'STRING';
    formats.set(row.name, type);
  }
  // If a link crosses incompatible types, materialize its value for that mode.
  const variables = rows.map((row) => {
    const resolvedType = formats.get(row.name)!;
    const valuesByMode = Object.fromEntries(
      modes.map((mode) => {
        const cell = row[mode];
        if (!cell) return [mode, null];
        if (cell.ref && formats.get(cell.ref) === resolvedType)
          return [mode, { type: 'VARIABLE_ALIAS', id: cell.ref }];
        if (resolvedType === 'COLOR') {
          const { r, g, b, alpha = 1 } = srgb(cell.value)!;
          return [mode, { r, g, b, a: alpha }];
        }
        return [mode, resolvedType === 'FLOAT' ? parseFloat(cell.value) : cell.value];
      }),
    );
    const references = Object.fromEntries(
      modes.flatMap((mode) =>
        row[mode]?.ref && byName.has(row[mode].ref!) ? [[mode, row[mode].ref]] : [],
      ),
    );
    return {
      id: row.name,
      name: row.level + '/' + row.name.slice(2),
      category: row.category,
      resolvedType,
      valuesByMode,
      references,
    };
  });
  return json({ version: 1, collection: 'Tenaoshi', modes, variables });
}

export type AuditRules = {
  policy?: TokenPolicy;
  version: 1;
  tokens: { name: string; category: TokenCategory; values: string[] }[];
};
export function auditRules(plan: TokenPlan, tokens: DraftToken[]): AuditRules {
  const rows = expand(plan, tokens);
  const ids = new Map(tokens.map((t) => [t.name, t]));
  return {
    version: 1,
    tokens: rows.map((row) => ({
      name: row.name,
      category: row.category,
      values: [
        ...new Set(
          [
            row.light?.value,
            row.dark?.value,
            ...(ids.get(row.name)?.merge ?? []).map((k) => k.slice(k.indexOf(':') + 1)),
          ].filter((v): v is string => !!v),
        ),
      ],
    })),
  };
}

function catalog(rows: Row[]) {
  const lines = ['# Design tokens'];
  for (const category of new Set(rows.map((r) => r.category))) {
    lines.push(
      '',
      '## ' + category,
      '',
      '| Token | Level | Light | Dark |',
      '| --- | --- | --- | --- |',
    );
    const format = (cell?: Cell) =>
      cell ? '`' + cell.value + '`' + (cell.ref ? ' ← `' + cell.ref + '`' : '') : '—';
    for (const row of rows.filter((r) => r.category === category))
      lines.push(
        '| `' +
          row.name +
          '` | ' +
          row.level +
          ' | ' +
          format(row.light) +
          ' | ' +
          format(row.dark) +
          ' |',
      );
  }
  return lines.join('\n');
}

export function exportTokens(
  plan: TokenPlan,
  tokens: DraftToken[],
  format: TokenFormat,
): TokenFile[] {
  if (format === 'audit') return [file('token-audit.json', json(auditRules(plan, tokens)))];
  const rows = expand(plan, tokens);
  switch (format) {
    case 'html':
      return [file('tokens.html', htmlCatalog(rows))];
    case 'catalog':
      return [file('tokens.md', catalog(rows))];
    case 'css':
      return [file('tokens.css', css(rows, false))];
    case 'tailwind':
      return [file('theme.css', css(rows, true))];
    case 'dtcg':
      return modes.map((mode) => file(mode + '.tokens.json', dtcg(rows, mode)));
    case 'typescript':
      return [file('tokens.ts', typescript(rows))];
    case 'figma':
      return [file('figma-variables.json', figma(rows))];
    default:
      throw new Error('Unknown token format.');
  }
}
