import type { Candidate, CssSource, TokenCategory } from './index.js';
import { scalar } from './export.js';
import { fitsReference, planTokenMigration, type Use } from './migration.js';
import {
  namedScale,
  validateTokenDraft,
  type DraftToken,
  type ScaleEntry,
  type TokenPlan,
} from './organize.js';

export type TriageAction = 'reuse' | 'create' | 'merge' | 'decide' | 'ignore';
export type TriageReason =
  | 'variable'
  | 'repeated'
  | 'near'
  | 'purpose'
  | 'compound'
  | 'scope'
  | 'scale'
  | 'relative'
  | 'utility'
  | 'zero'
  | 'shape'
  | 'local'
  | 'coincidence';
export type TriageChoice = { action: TriageAction; name?: string };
/** A suggestion from a coding agent that the user has not reviewed yet. */
export type TriageAdvice = TriageChoice & { key: string; reason: string };
export type TriageTarget = { key: string; value: string; name: string; count: number };
export type TriagedCandidate = Candidate & {
  key: string;
  /** The recommendation, or the saved choice when it is still available. */
  action: TriageAction;
  recommended: TriageAction;
  reason: TriageReason;
  /** Actions that can be completed for this value. */
  actions: TriageAction[];
  /** Suggested name for a new token. */
  name: string;
  /** Existing variable that a literal can be replaced with. */
  variable?: string;
  /** Number of sites that can reference the variable and suit its name. */
  suited: number;
  /** Uses that can be rewritten. Missing after an incomplete scan. */
  replaceable?: Use[];
  target?: TriageTarget;
  /** Neighboring multiples of four pixels that the project already uses. */
  steps?: { value: string; count: number; variable?: string }[];
  drafted: boolean;
};

const purposes: [RegExp, TokenCategory, RegExp][] = [
  [/^(?:text|foreground|fg|ink)$/, 'color', /^(?:color|fill)$/],
  [/^(?:surface|background|bg|canvas)$/, 'color', /^background/],
  [/^(?:border|line|divider|outline|stroke)$/, 'color', /^(?:border|outline|stroke)/],
  [/^gap$/, 'spacing', /gap$/],
  [/^(?:padding|inset)$/, 'spacing', /^padding/],
  [/^(?:margin|stack)$/, 'spacing', /^margin/],
];
/** A name without a recognized purpose suits every property. */
export function tokenSuitsProperty(name: string, category: string, property: string) {
  const words = name.toLowerCase().split('-');
  for (const word of words)
    for (const [pattern, kind, properties] of purposes)
      if (kind === category && pattern.test(word)) return properties.test(property.toLowerCase());
  return true;
}

const pixels = (value: string) => (/^\d+px$/.test(value) ? parseInt(value) : undefined);
const slug = (value: string) => value.replace(/\./g, '-').replace('%', 'pct').replace(/^-/, '0-');
function bytes(value: string) {
  if (!/^#[\da-f]{6}$/.test(value)) return;
  return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
}
function difference(a: string, b: string) {
  const left = bytes(a),
    right = bytes(b);
  return left && right
    ? Math.max(...left.map((channel, i) => Math.abs(channel - right[i])))
    : Infinity;
}

const weights: Record<string, string> = {
  100: 'thin',
  200: 'extralight',
  300: 'light',
  400: 'normal',
  500: 'medium',
  600: 'semibold',
  700: 'bold',
  800: 'extrabold',
  900: 'black',
};
// Overriding a Tailwind theme variable would restyle existing utilities.
const tailwindName =
  /^--(?:radius-(?:xs|sm|md|lg|\dxl|xl)|font-weight-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black))$/;

function sizeName(index: number, anchor: number) {
  const step = index - anchor;
  if (!step) return 'md';
  if (Math.abs(step) === 1) return step < 0 ? 'sm' : 'lg';
  const size = Math.abs(step) - 1;
  return (size > 1 ? size : '') + (step < 0 ? 'xs' : 'xl');
}
function comparable(value: string) {
  const match = /^([\d.]+)(px|rem)$/.exec(value);
  return match ? +match[1] * (match[2] === 'rem' ? 16 : 1) : undefined;
}

function colorName(item: Candidate, entry?: ScaleEntry) {
  const root = item.sites.find((site) =>
    /(?:^|,)\s*(?::root|html|body)\s*(?:,|$)/.test(site.selector),
  );
  if (root?.property === 'color') return '--color-text';
  if (root?.property.startsWith('background')) return '--color-background';
  return (entry?.roles?.[0]?.name ?? '--color').replace(/-(?:default|primary)$/, '');
}

function baseNames(items: Candidate[], entries: Map<string, ScaleEntry>) {
  const names = new Map<string, string>();
  for (const category of ['font-size', 'radius'] as const) {
    const sizes = items
      .filter((item) => item.category === category && comparable(item.value) !== undefined)
      .sort((a, b) => comparable(a.value)! - comparable(b.value)!);
    // Body text is the most frequent size. Radii have no such anchor.
    const most = Math.max(...sizes.map((item) => item.sites.length));
    const anchor =
      category === 'font-size'
        ? sizes.findIndex((item) => item.sites.length === most)
        : Math.floor(sizes.length / 2);
    for (const [i, item] of sizes.entries())
      names.set(keyOf(item), '--' + category + '-' + sizeName(i, anchor));
  }
  return (item: Candidate) => {
    const key = keyOf(item);
    const named = names.get(key);
    if (named) return named;
    if (item.category === 'color') return colorName(item, entries.get(key));
    if (item.category === 'spacing') return '--space-' + slug(item.value).replace(/px$/, '');
    if (item.category === 'font-weight')
      return '--font-weight-' + (weights[item.value] ?? item.value);
    return '--' + item.category + '-' + slug(item.value);
  };
}
function keyOf(item: Pick<Candidate, 'category' | 'value' | 'utility'>) {
  return (item.utility ? 'utility:' : '') + item.category + ':' + item.value;
}

/** Existing variables that any literal with the same value can safely reference. */
function reusableVariables(sources: CssSource[], plan: TokenPlan) {
  const names = new Map<string, string>();
  for (const { key, category, existing, suggested } of plan.entries)
    if (
      existing.includes(suggested) &&
      (category === 'color' || namedScale(suggested) === category)
    )
      names.set(key, suggested);
  const suited = new Map<string, number>();
  if (!names.size || plan.skipped || plan.limited)
    return { variables: new Map<string, string>(), suited };
  const { sites, targets } = planTokenMigration(
    sources,
    plan,
    variableTokens(plan, [...names.values()]),
    { compound: false },
  );
  const usable = new Map(targets.map((row) => [row.name, row.category]));
  for (const { options, property } of sites)
    for (const name of options)
      if (tokenSuitsProperty(name, usable.get(name)!, property))
        suited.set(name, (suited.get(name) ?? 0) + 1);
  return { variables: new Map([...names].filter(([, name]) => usable.has(name))), suited };
}

/**
 * Count the uses that the migration selects for a candidate. A use stays as it is when the
 * name describes another purpose, so pass the current name after the user edits it.
 */
export function countReplaceable(
  item: TriagedCandidate,
  name = item.action === 'merge' && item.target ? item.target.name : item.name,
) {
  if (item.action === 'reuse') return item.suited;
  return item.replaceable?.filter(
    (use) => tokenSuitsProperty(name, item.category, use.property) && fitsReference(name, use),
  ).length;
}

/** The uses that a new token can replace, by the rules of the migration itself. */
function replaceableUses(sources: CssSource[], plan: TokenPlan, keys: string[]) {
  if (plan.skipped || plan.limited) return;
  const uses = new Map<string, Use[]>();
  const known = new Set(
    plan.entries.filter((entry) => scalar.test(entry.value)).map((entry) => entry.key),
  );
  const probes = keys
    .filter((key) => known.has(key))
    .map((light, i): DraftToken => {
      return { id: 'probe' + i, name: '--tenaoshi-probe-' + i, level: 'primitive', light };
    });
  if (probes.length)
    for (const { key, property, before } of planTokenMigration(sources, plan, probes, {
      compound: false,
    }).sites)
      uses.set(key, [...(uses.get(key) ?? []), { property, before }]);
  return uses;
}

/** Tokens for existing variables. They describe the source and need no saved draft. */
export function variableTokens(plan: TokenPlan, names: string[]): DraftToken[] {
  return names.map((name, index) => {
    const entry = plan.entries.find((e) => e.suggested === name && e.existing.includes(name));
    if (!entry) throw new Error('Source changed. Reopen Discover.');
    return { id: 'variable' + index, name, level: 'primitive', light: entry.key };
  });
}

/** Find the value that each candidate can align with. A dense palette asks for the same ones often. */
function mergeTargets(
  listed: Map<string, Candidate>,
  variables: Map<string, string>,
  plan: TokenPlan,
) {
  const entries = new Map(plan.entries.map((entry) => [entry.key, entry]));
  const known = new Map<string, ScaleEntry | undefined>();
  function targetOf(item: Candidate) {
    const key = keyOf(item);
    if (!known.has(key)) known.set(key, find(item, entries.get(key)));
    return known.get(key);
  }
  function find(item: Candidate, entry?: ScaleEntry) {
    if (!entry?.group || item.utility) return;
    if (item.category === 'spacing')
      return entry.group === entry.key ? undefined : entries.get(entry.group);
    // A shade that others can align with stays where it is. Otherwise A → B → C would ask the
    // draft to keep B and to merge it away.
    if (item.category !== 'color' || variables.has(entry.key)) return;
    let best: ScaleEntry | undefined;
    let closest = Infinity;
    for (const other of plan.entries) {
      if (other === entry || other.category !== 'color' || other.group !== entry.group) continue;
      const middle = listed.get(other.key);
      if (!variables.has(other.key) && (!middle || other.count <= entry.count)) continue;
      const distance = difference(entry.value, other.value);
      // Repeated shades are usually deliberate, and so are tints of white and black.
      const identical = distance <= 4;
      if (!identical && (item.sites.length > 1 || /^#(?:ffffff|000000)$/.test(other.value)))
        continue;
      if (identical && item.definitions.length) continue;
      if (distance >= closest || (middle && targetOf(middle))) continue;
      best = other;
      closest = distance;
    }
    return best;
  }
  return targetOf;
}

export function triage(
  sources: CssSource[],
  groups: Iterable<Candidate>,
  candidates: Candidate[],
  plan: TokenPlan,
  draft: DraftToken[],
  choices: Record<string, TriageChoice>,
): TriagedCandidate[] {
  const entries = new Map(plan.entries.map((entry) => [entry.key, entry]));
  const listed = new Map(candidates.map((item) => [keyOf(item), item]));
  const { variables, suited } = reusableVariables(sources, plan);
  const targetOf = mergeTargets(listed, variables, plan);
  const items = [...candidates];
  // A candidate can also be a single value that happens to equal an unrelated variable.
  const repeated = (key: string) => (listed.get(key)?.sites.length ?? 0) > 1;
  // One-off values matter only when they are close to a value that is already listed.
  for (const item of groups) {
    const key = keyOf(item);
    if (item.utility || listed.has(key)) continue;
    const target = targetOf(item);
    if (target && (repeated(target.key) || variables.has(target.key))) items.push(item);
  }
  const drafted = new Set(
    draft.flatMap((row) =>
      row.level === 'primitive'
        ? [row.light, ...(row.dark ? [row.dark] : []), ...(row.merge ?? [])]
        : [],
    ),
  );

  function steps(item: Candidate) {
    const size = pixels(item.value);
    if (size === undefined) return;
    const lower = Math.floor(size / 4) * 4;
    return [lower, size % 4 ? lower + 4 : lower]
      .filter((value, i, all) => value > 0 && value !== size && all.indexOf(value) === i)
      .map((value) => entries.get('spacing:' + value + 'px'))
      .filter(
        (entry): entry is ScaleEntry => !!entry && (entry.count > 0 || variables.has(entry.key)),
      )
      .map(({ key, value, count }) => {
        const variable = variables.get(key);
        return { value, count, ...(variable ? { variable } : {}) };
      });
  }
  function classify(item: Candidate, target?: ScaleEntry): [TriageAction, TriageReason] {
    const count = item.sites.length;
    if (item.utility) return ['ignore', 'utility'];
    if (/^0(?:px|rem|em|%)?$/.test(item.value) || /^#[\da-f]{6}00$/.test(item.value))
      return ['ignore', 'zero'];
    if (item.category === 'radius' && (item.value.endsWith('%') || comparable(item.value)! >= 999))
      return ['ignore', 'shape'];
    const variable = variables.get(keyOf(item));
    if (variable) {
      if (suited.get(variable)) return ['reuse', 'variable'];
      const fits = item.sites.some((site) =>
        tokenSuitsProperty(variable, item.category, site.property),
      );
      return ['decide', fits ? 'compound' : 'purpose'];
    }
    const related = item.definitions.filter((site) => {
      const scale = namedScale(site.property);
      return item.category === 'color' || scale === item.category || (!scale && count === 1);
    });
    if (related.length)
      return [
        'decide',
        item.category === 'color' || related.some((site) => namedScale(site.property))
          ? 'scope'
          : 'purpose',
      ];
    if (target) return ['merge', 'near'];
    if (count < 2) return ['ignore', 'coincidence'];
    if (new Set(item.sites.map((site) => site.file + '\n' + site.selector)).size === 1)
      return ['ignore', 'local'];
    if (item.category !== 'spacing') return ['create', 'repeated'];
    const size = pixels(item.value);
    if (size === undefined)
      return item.value.endsWith('rem') ? ['create', 'repeated'] : ['decide', 'relative'];
    return size % 4 === 0 || steps(item)!.every((step) => !step.variable && count > step.count)
      ? ['create', 'repeated']
      : ['decide', 'scale'];
  }
  const rows = items.map((item) => {
    const target = targetOf(item);
    const [action, reason] = classify(item, target);
    return { item, target, action, reason };
  });
  const base = baseNames(
    rows.filter((row) => row.action === 'create').map((row) => row.item),
    entries,
  );
  const tailwind = sources.some(({ css }) =>
    /@import\s+["']tailwindcss|@tailwind\b|@theme\b/.test(css),
  );
  const used = new Set([
    ...(plan.reservedNames ?? []),
    ...plan.entries.flatMap((entry) => entry.existing),
    ...draft.map((row) => row.name),
  ]);
  const names = new Map<string, string>();
  function nameFor(item: Candidate) {
    const key = keyOf(item);
    const known = names.get(key) ?? draft.find((row) => row.light === key)?.name;
    if (known) return known;
    let name = base(item);
    if (tailwind && tailwindName.test(name)) name = '--app-' + name.slice(2);
    const stem = name.slice(0, 57);
    for (let i = 2; used.has(name); i++) name = stem + '-' + i;
    used.add(name);
    names.set(key, name);
    return name;
  }
  for (const { item } of rows) {
    const key = keyOf(item);
    const name = choices[key]?.name;
    if (!name || used.has(name) || item.utility) continue;
    used.add(name);
    names.set(key, name);
  }
  // Recommended tokens get the plain names before alternatives.
  for (const row of rows) if (row.action === 'create') nameFor(row.item);

  const replaceable = replaceableUses(
    sources,
    plan,
    rows.filter(({ item }) => !item.utility).map(({ item }) => keyOf(item)),
  );
  return rows.map(({ item, target, action, reason }) => {
    const key = keyOf(item);
    const variable = variables.get(key);
    const actions: TriageAction[] = item.utility
      ? ['ignore']
      : [
          ...(action === 'reuse' ? (['reuse'] as const) : []),
          'create',
          ...(target ? (['merge'] as const) : []),
          'decide',
          'ignore',
        ];
    const choice = choices[key];
    const nearby = item.category === 'spacing' ? steps(item) : undefined;
    const current = choice && actions.includes(choice.action) ? choice.action : action;
    const name = item.utility ? '' : nameFor(item);
    const targetName =
      target &&
      (variables.get(target.key) ??
        nameFor(
          listed.get(target.key) ?? {
            category: item.category,
            value: target.value,
            sites: [],
            definitions: [],
          },
        ));
    return {
      ...item,
      key,
      action: current,
      recommended: action,
      reason,
      actions,
      name,
      ...(variable ? { variable } : {}),
      suited: (variable && suited.get(variable)) || 0,
      ...(replaceable ? { replaceable: replaceable.get(key) ?? [] } : {}),
      ...(target && targetName
        ? {
            target: {
              key: target.key,
              value: target.value,
              count: target.count,
              name: targetName,
            },
          }
        : {}),
      ...(nearby?.length ? { steps: nearby } : {}),
      drafted: drafted.has(key),
    };
  });
}

/** Append reviewed choices to a draft. Merges extend the token for their target value. */
export function addTriagedTokens(
  plan: TokenPlan,
  draft: DraftToken[],
  additions: { key: string; name: string; target?: { key: string; name: string } }[],
) {
  const tokens = draft.map((row) => ({ ...row }));
  function primitive(key: string, name: string) {
    const existing = tokens.find((row) => row.level === 'primitive' && row.light === key);
    if (existing) return existing;
    let index = tokens.length;
    while (tokens.some((row) => row.id === 't' + index)) index++;
    const token: DraftToken = { id: 't' + index, name, level: 'primitive', light: key };
    tokens.push(token);
    return token;
  }
  // Create tokens first so that a merge in the same batch finds its target.
  for (const { key, name, target } of additions) if (!target) primitive(key, name);
  for (const { key, target } of additions) {
    if (!target) continue;
    const token = primitive(target.key, target.name);
    if (!token.merge?.includes(key)) token.merge = [...(token.merge ?? []), key];
  }
  validateTokenDraft(plan, tokens);
  return tokens;
}
