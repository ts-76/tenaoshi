import { categoryOf, values } from './values.js';
import type { Occurrence, TokenCategory } from './index.js';
import type { TokenAnalysis } from './analysis.js';

export type ScaleKind = TokenCategory | 'typography';
export type ScaleEntry = {
  key: string;
  category: ScaleKind;
  value: string;
  suggested: string;
  existing: string[];
  count: number;
  example: string;
  group?: string;
  roles?: Evidence[];
};
export type DraftToken = {
  id: string;
  name: string;
  level: 'primitive' | 'semantic' | 'component';
  light: string;
  dark?: string;
  merge?: string[];
};
export type TokenPlan = {
  entries: ScaleEntry[];
  reservedNames?: string[];
  usage: TokenAnalysis['usage']['percent'];
  step: number | null;
  skipped: number;
  limited: boolean;
};

export function namedScale(name: string): ScaleKind | undefined {
  const key = name.replace(/^(--|\$)/, '');
  if (/^(space|spacing|gap|padding)(-|$)/i.test(key)) return 'spacing';
  if (/^(radius|rounded|border-radius)(-|$)/i.test(key)) return 'radius';
  if (/^(text|font-size)(-|$)/i.test(key)) return 'font-size';
  if (/^(weight|font-weight)(-|$)/i.test(key)) return 'font-weight';
  if (/^(leading|line-height)(-|$)/i.test(key)) return 'line-height';
}

type Evidence = { name: string; count: number; example: string };
function roleFor(category: ScaleKind, site: Occurrence) {
  const property = site.property.toLowerCase(),
    scope = site.selector.toLowerCase();
  const state = scope.match(
    /(?:^|[^a-z])(danger|error|warning|success|disabled|muted|primary|secondary|active|focus|hover|link|heading|caption)(?:[^a-z]|$)/,
  )?.[1];
  if (category === 'color') {
    const role =
      property === 'color'
        ? 'text'
        : property.startsWith('background')
          ? 'surface'
          : property.startsWith('border')
            ? 'border'
            : property.startsWith('outline')
              ? 'outline'
              : 'icon';
    return '--color-' + role + '-' + (state ?? (role === 'text' ? 'primary' : 'default'));
  }
  if (category === 'spacing')
    return (
      '--space-' +
      (property.includes('gap') ? 'gap' : property.startsWith('padding') ? 'inset' : 'stack') +
      '-' +
      (state ?? 'default')
    );
  if (category === 'radius')
    return '--radius-' + (state ?? (/button|btn/.test(scope) ? 'control' : 'container'));
  return (
    '--' + category + '-' + (state ?? (/(?:^|[^a-z])h[1-6]\b/.test(scope) ? 'heading' : 'body'))
  );
}
export class Scales {
  private roles = new Map<string, Map<string, Evidence>>();
  private note(key: string, category: ScaleKind, site: Occurrence) {
    const name = roleFor(category, site);
    const roles = this.roles.get(key) ?? new Map<string, Evidence>();
    const evidence = roles.get(name) ?? {
      name,
      count: 0,
      example: site.file + ':' + site.line + ' · ' + site.selector + ' · ' + site.property,
    };
    evidence.count++;
    roles.set(name, evidence);
    this.roles.set(key, roles);
  }
  // Keep the name even when a declaration is unresolved or changes between themes.
  private reserved = new Map<string, string | undefined>();
  reserve(name: string, value: string | undefined) {
    if (!this.reserved.has(name)) this.reserved.set(name, value);
    else if (this.reserved.get(name) !== value) this.reserved.set(name, undefined);
  }
  private rows = new Map<string, ScaleEntry>();
  add(category: ScaleKind, value: string, site: Occurrence, count = 1) {
    const key = category + ':' + value;
    const row = this.rows.get(key) ?? {
      category,
      key,
      value,
      suggested: '',
      existing: [],
      count: 0,
      example: site.file + ':' + site.line + ' · ' + site.selector,
    };
    if (count) this.note(key, category, site);
    row.count += count;
    this.rows.set(key, row);
    return row;
  }

  build(report: TokenAnalysis, definitions: Map<string, Occurrence[]>): TokenPlan {
    for (const group of report.palette) {
      for (const color of group) {
        const row = this.add('color', color.value, color.sites[0], 0);
        if (group.length > 1) row.group = group[0].value;
      }
    }
    for (const style of report.typography) {
      this.add(
        'typography',
        [style.size, style.weight || '–', style.lineHeight || '–'].join(' / '),
        style.sites[0],
        style.sites.length,
      );
    }
    for (const [value, sites] of definitions) {
      for (const site of sites) {
        const kind = namedScale(site.property);
        const length = /^(?:0|[\d.]+(?:px|em|rem|%|vh|vw|ch))$/.test(value);
        if (
          kind &&
          (kind === 'font-weight'
            ? /^\d+$/.test(value) && +value > 0 && +value <= 1000
            : length || (kind === 'line-height' && /^[\d.]+$/.test(value)))
        )
          this.add(kind, value, site, 0);
      }
    }
    for (const ref of report.usage.references) {
      const value = this.reserved.get(ref.value);
      if (!value) continue;
      for (const site of ref.sites) {
        const category = categoryOf(site.property.toLowerCase());
        if (category) this.note(category + ':' + value, category, site);
      }
    }
    const entries = [...this.rows.values()].sort(
      (a, b) =>
        a.category.localeCompare(b.category) ||
        a.value.localeCompare(b.value, 'en', { numeric: true }),
    );
    const reserved = this.reserved;
    const used = new Set<string>();
    const counters = new Map<string, number>();
    for (const row of entries) {
      const matches = definitions.get(row.value) ?? [];
      row.existing = [...new Set(matches.map((site) => site.property))].sort();
      const preferred = row.existing.filter(
        (name) =>
          reserved.get(name) === row.value &&
          (row.category === 'color' || !namedScale(name) || namedScale(name) === row.category),
      );
      preferred.sort(
        (a, b) => Number(namedScale(b) === row.category) - Number(namedScale(a) === row.category),
      );
      const existing = preferred.find(
        (name) => /^--[A-Za-z_][\w-]{0,61}$/.test(name) && !used.has(name),
      );
      const prefix = row.category === 'spacing' ? 'space' : row.category;
      let index = counters.get(prefix) ?? 0;
      let name = existing;
      if (!name) {
        do {
          name = '--' + prefix + '-' + ++index;
        } while (reserved.has(name) || used.has(name));
        counters.set(prefix, index);
      }
      const roles = [...(this.roles.get(row.key)?.values() ?? [])].sort(
        (a, b) => b.count - a.count || a.name.localeCompare(b.name),
      );
      if (roles.length) row.roles = roles.slice(0, 3);
      if (row.category === 'spacing' && /^\d+px$/.test(row.value)) {
        const n = parseInt(row.value),
          anchor = Math.round(n / 4) * 4;
        const match = this.rows.get('spacing:' + anchor + 'px');
        if (match && anchor > 0 && Math.abs(anchor - n) === 1) row.group = match.group = match.key;
      }
      row.suggested = name;
      used.add(name);
    }
    return {
      entries,
      reservedNames: [...reserved.keys()].filter((name) => name.startsWith('--')).sort(),
      usage: report.usage.percent,
      step: report.spacing.base,
      skipped: report.skipped,
      limited: report.limited,
    };
  }
}

export function customEntry(key: string, name: string): ScaleEntry | undefined {
  const match =
    /^custom:(color|spacing|radius|font-weight|font-size|line-height|typography):(.{1,128})$/.exec(
      key,
    );
  if (!match) return;
  const category = match[1] as ScaleKind,
    value = match[2];
  const valid = (kind: TokenCategory, v: string) => values(kind, v)[0] === v;
  if (category === 'typography') {
    const parts = value.split(' / ');
    if (
      parts.length !== 3 ||
      !valid('font-size', parts[0]) ||
      (parts[1] !== '–' && !valid('font-weight', parts[1])) ||
      (parts[2] !== '–' && !valid('line-height', parts[2]))
    )
      return;
  } else if (!valid(category, value)) return;
  return {
    key,
    category,
    value,
    count: 0,
    example: '',
    existing: [],
    suggested: name,
  };
}
// New selections must resolve against the scan. Saved drafts recover portable literals on load.
export function draftEntries(plan: TokenPlan, tokens: DraftToken[]) {
  const entries = new Map(plan.entries.map((e) => [e.key, e]));
  for (const token of tokens) {
    if (token.level !== 'primitive') continue;
    for (const key of [token.light, token.dark]) {
      if (!key || entries.has(key)) continue;
      const custom = customEntry(key, token.name);
      if (custom) entries.set(key, custom);
    }
  }
  return entries;
}

// Strictly descending references make cycles impossible, including dark overrides.
export function validateTokenDraft(plan: TokenPlan, tokens: DraftToken[]) {
  const entries = draftEntries(plan, tokens);
  const ids = new Map(tokens.map((t) => [t.id, t]));
  const names = new Set<string>();
  if (ids.size !== tokens.length) throw new Error('Duplicate token ID.');
  const merged = new Set<string>();
  const chosen = new Set(
    tokens.filter((t) => t.level === 'primitive').flatMap((t) => [t.light, t.dark]),
  );
  function resolve(token: DraftToken, dark: boolean): ScaleEntry {
    const key = (dark && token.dark) || token.light;
    if (token.level === 'primitive') {
      const entry = entries.get(key);
      if (!entry) throw new Error('Missing scale value. Refresh the draft.');
      return entry;
    }
    const ref = ids.get(key);
    if (!ref || ref.level !== (token.level === 'component' ? 'semantic' : 'primitive'))
      throw new Error('Invalid token reference.');
    return resolve(ref, dark);
  }
  for (const token of tokens) {
    if (!/^--[A-Za-z_][\w-]{0,61}$/.test(token.name) || names.has(token.name))
      throw new Error('Use unique CSS variable names.');
    names.add(token.name);
    const light = resolve(token, false);
    if (light.category !== resolve(token, true).category)
      throw new Error('Light and dark values must use the same category.');
    for (const key of token.merge ?? []) {
      if (
        token.level !== 'primitive' ||
        !light.group ||
        entries.get(key)?.group !== light.group ||
        entries.get(key)?.category !== light.category ||
        (light.category === 'spacing' && light.group !== light.key) ||
        chosen.has(key) ||
        merged.has(key)
      )
        throw new Error('Invalid token consolidation.');
      merged.add(key);
    }
  }
}
