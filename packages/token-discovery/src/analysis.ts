import { cssReferences } from './css-references.js';
import { converter } from 'culori';
import type { Occurrence, TokenCategory } from './index.js';

type Values = Map<string, Occurrence[]>;
function append(map: Values, value: string, site: Occurrence) {
  const list = map.get(value) ?? [];
  list.push(site);
  map.set(value, list);
}
function rows(map: Values) {
  return Array.from(map, ([value, sites]) => ({ value, sites })).sort(
    (a, b) => b.sites.length - a.sites.length || a.value.localeCompare(b.value),
  );
}

const oklab = converter('oklab');
function palette(map: Values) {
  // Compare to the most common representative, not transitive neighbors.
  const colors = rows(map);
  const groups: number[][] = [];
  const labs = colors.map(({ value }) => oklab(value)!);
  for (const [index, lab] of labs.entries()) {
    let closest: number[] | undefined;
    let best = 0.03;
    for (const group of groups) {
      const anchor = labs[group[0]];
      if ((lab.alpha ?? 1) !== (anchor.alpha ?? 1)) continue;
      const distance = Math.hypot(lab.l - anchor.l, lab.a - anchor.a, lab.b - anchor.b);
      if (distance <= best) {
        closest = group;
        best = distance;
      }
    }
    if (closest) closest.push(index);
    else groups.push([index]);
  }
  return groups.map((indices) => indices.map((i) => colors[i])).sort((a, b) => b.length - a.length);
}

function spacingScale(map: Values) {
  const steps = rows(map)
    .map((row) => ({ ...row, px: parseFloat(row.value) }))
    .sort((a, b) => a.px - b.px);
  // Require distinct evidence. Repeating a reset or one popular size is not a scale.
  const fits = (n: number) => steps.filter((step) => step.px % n === 0).length;
  const four = fits(4);
  const base = steps.length < 3 || four / steps.length < 2 / 3 ? null : fits(8) === four ? 8 : 4;
  return { base, steps };
}

type TextBlock = Partial<
  Record<'font-size' | 'font-weight' | 'line-height', { value: string; site: Occurrence }>
>;
function textStyles(blocks: Map<string, TextBlock>) {
  const styles = new Map<
    string,
    { size: string; weight: string; lineHeight: string; sites: Occurrence[] }
  >();
  for (const block of blocks.values()) {
    const size = block['font-size'];
    const weight = block['font-weight']?.value ?? '';
    const lineHeight = block['line-height']?.value ?? '';
    if (!size || (!weight && !lineHeight)) continue;
    const key = JSON.stringify([size.value, weight, lineHeight]);
    const style = styles.get(key) ?? {
      size: size.value,
      weight,
      lineHeight,
      sites: [] as Occurrence[],
    };
    style.sites.push(size.site);
    styles.set(key, style);
  }
  return [...styles.values()].sort((a, b) => b.sites.length - a.sites.length);
}

export class Analysis {
  private colors: Values = new Map();
  private spacing: Values = new Map();
  private blocks = new Map<string, TextBlock>();
  private references: Values = new Map();
  private literals = 0;
  private otherReferences: Values = new Map();
  private otherDeclarations = 0;

  // Compound values and properties outside the token categories are informative
  // but are not direct substitutions. Count each name once per declaration.
  recordOther(site: Occurrence, raw: string, remaining: number) {
    const names = new Set<string>();
    for (const match of cssReferences(raw)) names.add(match[1]);
    if (names.size > remaining) return false;
    if (names.size) this.otherDeclarations++;
    for (const name of names) append(this.otherReferences, name, site);
    return names.size;
  }

  record(
    site: Occurrence,
    category: TokenCategory,
    values: string[],
    block: number | undefined,
    kind: 'reference' | 'literal',
    original?: string,
  ) {
    if (kind === 'reference') {
      append(this.references, values[0], site);
      if (original && category === 'color') append(this.colors, original, site);
    } else {
      this.literals++;
      for (const value of values) {
        if (category === 'color') append(this.colors, value, site);
        if (category === 'spacing' && value.endsWith('px') && parseFloat(value) > 0)
          append(this.spacing, parseFloat(value) + 'px', site);
      }
    }
    if (
      block !== undefined &&
      (category === 'font-size' || category === 'font-weight' || category === 'line-height')
    ) {
      const key = JSON.stringify([site.file, block]);
      const style = this.blocks.get(key) ?? {};
      style[category] = { value: original ?? values[0], site };
      this.blocks.set(key, style);
    }
  }

  finish(definitions: Values, utilities: number) {
    for (const [value, sites] of definitions) {
      if (/^(#|rgb\(|oklch\()/.test(value))
        for (const site of sites) append(this.colors, value, site);
    }
    const references = rows(this.references);
    const variables = references.reduce((sum, row) => sum + row.sites.length, 0);
    const total = variables + this.literals;
    return {
      usage: {
        variables,
        literals: this.literals,
        utilities,
        percent: total ? Math.round((100 * variables) / total) : null,
        references,
        otherReferences: rows(this.otherReferences),
        otherDeclarations: this.otherDeclarations,
      },
      palette: palette(this.colors),
      spacing: spacingScale(this.spacing),
      typography: textStyles(this.blocks),
      duplicates: rows(definitions).filter(
        (row) => new Set(row.sites.map((site) => site.property)).size > 1,
      ),
    };
  }
}
export type TokenAnalysis = ReturnType<Analysis['finish']> & { limited: boolean; skipped: number };
