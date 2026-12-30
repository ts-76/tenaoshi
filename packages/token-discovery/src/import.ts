import { figmaVariables } from './figma-import.js';
import postcss from 'postcss';
import { validateTokenDraft, type DraftToken, type TokenPlan } from './organize.js';
import { normalizeColor } from './colors.js';
import { values } from './values.js';
import type { TokenCategory } from './index.js';

type Cell = { ref: string } | { key: string };
type Input = { name: string; light?: Cell; dark?: Cell };
type Mode = 'light' | 'dark';
type Add = (path: string, name: string, mode: Mode, cell: Cell | undefined) => void;

function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function scalar(
  name: string,
  raw: unknown,
  type?: unknown,
  explicit?: TokenCategory,
): Cell | undefined {
  if (typeof raw !== 'string' && typeof raw !== 'number') return;
  const value = String(raw).trim();
  if (!value || value.length > 128) return;
  const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value);
  if (ref) return { ref: ref[1] };
  const color = normalizeColor(value);
  if (color) return { key: 'custom:color:' + color };
  if (type === 'color' || /\s/.test(value)) return;
  const n = name.replace(/^--(?:tn-source-)?/, '');
  const category: TokenCategory =
    explicit ??
    (type === 'fontWeight' || /(^|-)(font-?weight|weight)(-|$)/i.test(n)
      ? 'font-weight'
      : type === 'number' || /(^|-)(line-?height|leading)(-|$)/i.test(n)
        ? 'line-height'
        : /(^|-)(radius|rounded|border-?radius)(-|$)/i.test(n)
          ? 'radius'
          : /(^|-)(font-?size|text)(-|$)/i.test(n)
            ? 'font-size'
            : 'spacing');
  const normalized = values(category, value)[0];
  if (normalized) return { key: 'custom:' + category + ':' + normalized };
}
function dtcgValue(name: string, v: unknown, type: unknown, extensions: unknown) {
  const category =
    object(extensions) && (type === 'dimension' || type === 'string')
      ? extensions['dev.tenaoshi.category']
      : undefined;
  if (
    category !== undefined &&
    category !== 'radius' &&
    category !== 'font-size' &&
    category !== 'line-height' &&
    category !== 'spacing' &&
    category !== 'font-weight'
  )
    return;
  if (typeof v === 'string') {
    const alias = /^\{([^{}]+)\}$/.exec(v);
    if (alias) return { ref: alias[1] };
  }
  if (object(v)) {
    if (typeof v.value === 'number' && (v.unit === 'px' || v.unit === 'rem'))
      return scalar(name, v.value + v.unit, type, category);
    const { components: c, colorSpace, alpha = 1 } = v;
    if (
      !Array.isArray(c) ||
      c.length !== 3 ||
      !c.every(Number.isFinite) ||
      typeof alpha !== 'number' ||
      alpha < 0 ||
      alpha > 1
    )
      return;
    if (colorSpace === 'srgb' && c.every((x) => x >= 0 && x <= 1))
      return scalar(name, 'rgb(' + c.map((x) => x * 255).join(' ') + ' / ' + alpha + ')');
    if (colorSpace === 'oklch') return scalar(name, 'oklch(' + c.join(' ') + ' / ' + alpha + ')');
    return;
  }
  return scalar(name, v, type, category);
}
function dtcg(
  group: Record<string, unknown>,
  add: Add,
  mode: Mode,
  path: string[] = [],
  type: unknown = group.$type,
) {
  if (path.length > 24 || path.join('.').length > 512)
    throw Error('Token groups are nested too deeply.');
  for (const [key, item] of Object.entries(group)) {
    if (key.startsWith('$') && key !== '$root') continue;
    if (!object(item) || key.includes('.') || !key) throw Error('Invalid DTCG group or token.');
    const next = [...path, key];
    const kind = item.$type ?? type;
    if (!Object.hasOwn(item, '$value')) {
      dtcg(item, add, mode, next, kind);
      continue;
    }
    const name = key.startsWith('--') ? key : '--' + next.filter((k) => k !== '$root').join('-');
    add(next.join('.'), name, mode, dtcgValue(name, item.$value, kind, item.$extensions));
  }
}
function tailwind(config: Record<string, unknown>, add: Add) {
  const theme = config.theme;
  if (!object(theme)) throw Error('Expected a static Tailwind theme JSON object.');
  function walk(group: Record<string, unknown>, prefix: string, depth = 0) {
    if (depth > 24 || prefix.length > 512) throw Error('Token groups are nested too deeply.');
    for (const [key, value] of Object.entries(group)) {
      const name = key === 'DEFAULT' ? prefix : prefix + '-' + key.replaceAll('.', '_');
      if (object(value)) walk(value, name, depth + 1);
      else add(name, name, 'light', scalar(name, value));
    }
  }
  const sections = new Map(
    Object.entries({
      colors: 'color',
      spacing: 'spacing',
      borderRadius: 'radius',
      fontSize: 'text',
      fontWeight: 'font-weight',
      lineHeight: 'leading',
    }),
  );
  for (const group of [theme, theme.extend]) {
    if (!object(group)) continue;
    for (const [key, value] of Object.entries(group)) {
      const prefix = sections.get(key);
      if (prefix && object(value)) walk(value, '--' + prefix);
    }
  }
}
function stylesheet(text: string, add: Add) {
  const sheet = postcss.parse(text);
  for (const rule of sheet.nodes) {
    const modes = new Set<Mode>();
    if (rule.type === 'atrule' && rule.name === 'theme') modes.add('light');
    else if (rule.type === 'rule') {
      for (const selector of rule.selectors) {
        if (/^(:root|\.light|\[data-theme=(?:"light"|'light'|light)\])$/.test(selector))
          modes.add('light');
        if (/^(\.dark|\[data-theme=(?:"dark"|'dark'|dark)\])$/.test(selector)) modes.add('dark');
      }
    } else continue;
    for (const node of rule.nodes ?? []) {
      if (node.type !== 'decl' || !node.prop.startsWith('--')) continue;
      for (const mode of modes) add(node.prop, node.prop, mode, scalar(node.prop, node.value));
    }
  }
}

export function importTokens(
  plan: TokenPlan,
  current: DraftToken[],
  format: 'css' | 'dtcg' | 'tailwind' | 'figma',
  content: string,
  darkContent?: string,
): { tokens: DraftToken[]; warnings: string[] } {
  validateTokenDraft(plan, current);
  if (current.length > 200) throw Error('Token limit exceeded.');
  if (darkContent !== undefined && format !== 'dtcg') throw Error('A second file requires DTCG.');
  for (const file of [content, darkContent])
    if (file !== undefined && new TextEncoder().encode(file).length > 512 * 1024)
      throw Error('Choose a token file up to 512 KiB.');
  const inputs = new Map<string, Input>();
  const warnings: string[] = [];
  const invalid = new Set<string>();
  const add: Add = (path, name, mode, cell) => {
    if (inputs.size >= 2000 && !inputs.has(path)) throw Error('Too many import candidates.');
    const item = inputs.get(path) ?? { name };
    if (!cell || item[mode] || !/^--[A-Za-z_][\w-]{0,61}$/.test(name)) invalid.add(path);
    item[mode] = cell;
    inputs.set(path, item);
  };
  if (format === 'figma') {
    for (const row of figmaVariables(JSON.parse(content), warnings)) {
      for (const mode of ['light', 'dark'] as const) {
        if (!(mode in row)) continue;
        const value = row[mode];
        add(row.path, row.name, mode, typeof value === 'string' ? scalar(row.name, value) : value);
      }
    }
  } else if (format === 'dtcg') {
    for (const mode of ['light', 'dark'] as const) {
      const file = mode === 'dark' ? darkContent : content;
      if (file === undefined) continue;
      const data: unknown = JSON.parse(file);
      if (!object(data)) throw Error('Expected a DTCG JSON object.');
      dtcg(data, add, mode);
    }
  } else if (format === 'tailwind' && content.trimStart().startsWith('{')) {
    const data: unknown = JSON.parse(content);
    if (!object(data)) throw Error('Expected a Tailwind JSON object.');
    tailwind(data, add);
  } else if (format === 'css' || format === 'tailwind') stylesheet(content, add);
  else throw Error('Unknown token format.');
  if (!inputs.size && !warnings.length) throw Error('No supported tokens found.');

  const tokens = [...current];
  const names = new Set(current.map((t) => t.name));
  const ids = new Set(current.map((t) => t.id));
  const resolved = new Map<string, DraftToken>();
  for (const row of current) if (!inputs.has(row.name)) resolved.set(row.name, row);
  let counter = 1;
  // Resolve one level at a time. Cycles and deeper chains never gain references.
  for (const level of ['primitive', 'semantic', 'component'] as const) {
    for (const [path, { name, light, dark }] of inputs) {
      if (
        invalid.has(path) ||
        resolved.has(path) ||
        !light ||
        names.has(name) ||
        tokens.length === 200
      )
        continue;
      const resolve = (cell: Cell) => {
        if ('key' in cell) return level === 'primitive' ? cell.key : undefined;
        const target = resolved.get(cell.ref);
        if (
          (level === 'semantic' && target?.level === 'primitive') ||
          (level === 'component' && target?.level === 'semantic')
        )
          return target.id;
      };
      const a = resolve(light),
        b = dark ? resolve(dark) : undefined;
      if (!a || (dark && !b)) continue;
      while (ids.has('import' + counter)) counter++;
      const id = 'import' + counter++;
      const token = { name, id, level, light: a, ...(b && b !== a ? { dark: b } : {}) };
      try {
        validateTokenDraft(plan, [...tokens, token]);
      } catch {
        invalid.add(path);
        continue;
      }
      ids.add(id);
      names.add(name);
      tokens.push(token);
      resolved.set(path, token);
    }
  }
  for (const [path, { name }] of inputs) {
    if (resolved.has(path)) continue;
    const reason = invalid.has(path)
      ? 'Invalid or duplicate value'
      : names.has(name)
        ? 'Name already in use'
        : tokens.length >= 200
          ? 'Token limit reached'
          : 'Missing or incompatible reference';
    warnings.push(reason + ': ' + name.slice(0, 80));
  }
  return { tokens, warnings };
}
