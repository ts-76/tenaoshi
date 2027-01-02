import type { Occurrence, TokenCategory } from './index.js';
import type { AuditRules } from './export.js';

export type Coverage = { covered: number; total: number; percent: number | null };
type Issue = 'literal' | 'outside' | 'unknown' | 'mismatch';
type Finding = Occurrence & { category: TokenCategory; issue: Issue; suggestions: string[] };
type ComponentSite = Pick<Occurrence, 'file' | 'line' | 'column' | 'selector'>;
function coverage(total = 0, covered = 0): Coverage {
  return { covered, total, percent: total ? Math.round((100 * covered) / total) : null };
}

export function collectAudit(
  rules: AuditRules,
  maxPatterns = Infinity,
  track?: {
    visit: (site: Occurrence) => void;
    count: (covered: boolean) => void;
  },
) {
  const registered = new Map<string, TokenCategory>();
  const matches = new Map<string, string[]>();
  if (rules.version !== 1 || !Array.isArray(rules.tokens) || !rules.tokens.length)
    throw new Error('Invalid audit rules.');
  for (const { name, category, values } of rules.tokens) {
    if (
      typeof name !== 'string' ||
      !/^--[\w-]+$/.test(name) ||
      registered.has(name) ||
      !['color', 'spacing', 'radius', 'font-size', 'font-weight', 'line-height'].includes(
        category,
      ) ||
      !Array.isArray(values) ||
      !values.length ||
      !values.every((v) => typeof v === 'string' && v.length)
    )
      throw new Error('Invalid audit token.');
    registered.set(name, category);
    for (const value of new Set(values)) {
      const key = category + ':' + value;
      const list = matches.get(key) ?? [];
      list.push(name);
      matches.set(key, list);
    }
  }
  const findings: Finding[] = [];
  const categories = new Map<TokenCategory, Coverage>();
  const files = new Map<string, Coverage>();
  type Group = {
    variantIndex?: number;
    secondIndex?: number;
    signature: string;
    sites: (ComponentSite & { variant?: string; secondVariant?: string })[];
  };
  const patterns = new Map<string, Group>();
  const variants = new Map<string, Group>();
  let patternCount = 0,
    componentsLimited = false;
  let total = 0,
    covered = 0;
  function record(site: Occurrence, category: TokenCategory, values: string[], reference: boolean) {
    const ref = reference ? values[0] : undefined;
    const valid = ref !== undefined && registered.get(ref) === category;
    track?.count(valid);
    total++;
    if (valid) covered++;
    function increment<K>(map: Map<K, Coverage>, key: K) {
      const counts = map.get(key) ?? coverage();
      map.set(key, coverage(counts.total + 1, counts.covered + Number(valid)));
    }
    increment(files, site.file);
    increment(categories, category);
    if (valid) return;
    const options = values.map((value) => matches.get(category + ':' + value) ?? []);
    const issue = ref
      ? registered.has(ref)
        ? 'mismatch'
        : 'unknown'
      : options.every((list) => list.length)
        ? 'literal'
        : 'outside';
    findings.push({
      ...site,
      category,
      issue,
      suggestions: ref ? [] : [...new Set(options.flat())],
    });
  }
  function component(site: ComponentSite, parts: string[]) {
    if (++patternCount > maxPatterns) {
      componentsLimited = true;
      return;
    }
    function add(
      groups: Map<string, Group>,
      keys: string[],
      variant?: string,
      variantIndex?: number,
      secondIndex?: number,
      secondVariant?: string,
    ) {
      const key = JSON.stringify([site.selector, keys, variantIndex, secondIndex]);
      const group = groups.get(key) ?? {
        variantIndex,
        secondIndex,
        signature: keys.join(' · '),
        sites: [],
      };
      group.sites.push(variant !== undefined ? { ...site, variant, secondVariant } : site);
      groups.set(key, group);
    }
    add(patterns, parts);
    // Keep at least one shared field for a pair of axes. Preserve property
    // order intact because shorthands and later declarations can overlap.
    if (parts.length < 3 || parts.length > 12) return;
    parts.forEach((part, index) => {
      const keys = parts.slice();
      const eq = part.indexOf('=');
      keys[index] = part.slice(0, eq + 1) + '…';
      add(variants, keys, part.slice(eq + 1), index);
      if (parts.length > 8) return;
      for (let j = index + 1; j < parts.length; j++) {
        const pair = keys.slice();
        const start = parts[j].indexOf('=') + 1;
        pair[j] = parts[j].slice(0, start) + '…';
        add(variants, pair, part.slice(eq + 1), index, j, parts[j].slice(start));
      }
    });
  }
  function finish() {
    return {
      coverage: coverage(total, covered),
      categories: [...categories].map(([category, c]) => ({ category, ...c })),
      files: [...files].map(([file, c]) => ({ file, ...c })),
      findings,
      componentsLimited,
      components: [
        ...patterns.values(),
        ...[...variants.values()].filter((g) => {
          if (g.secondIndex === undefined)
            return g.sites.some((s) => s.variant !== g.sites[0].variant);
          if (g.sites.length < 4) return false;
          const first = new Set(g.sites.map((s) => s.variant));
          const second = new Set(g.sites.map((s) => s.secondVariant));
          return (
            first.size > 1 &&
            second.size > 1 &&
            first.size * second.size ===
              new Set(g.sites.map((s) => JSON.stringify([s.variant, s.secondVariant]))).size
          );
        }),
      ]
        .filter((g) => g.sites.length > 1)
        .sort((a, b) => b.sites.length - a.sites.length),
    };
  }
  return { record, component, finish, visit: track?.visit };
}
