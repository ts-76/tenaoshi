import type { ComponentCatalog, ComponentDoc } from './components.js';
import type { StandardizationCandidate } from './standardize.js';
import type { MultiAxisConsolidation, VariantAxis } from './multi-axis.js';

const category = (key: string) =>
  /color$|^(?:background|fill|stroke)$/i.test(key)
    ? 'tone'
    : /^(?:padding|margin|gap|fontSize|lineHeight|height|width|minHeight|minWidth|borderRadius)/.test(
          key,
        )
      ? 'size'
      : 'variant';

function words(name: string) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .split(/[-_]+/);
}
function labels(a: string, b: string): [string, string] {
  const left = words(a),
    right = words(b);
  while (left.length > 1 && right.length > 1 && left[0] === right[0]) {
    left.shift();
    right.shift();
  }
  while (left.length > 1 && right.length > 1 && left.at(-1) === right.at(-1)) {
    left.pop();
    right.pop();
  }
  const values = [left.join('-'), right.join('-')];
  return values[0] !== values[1] && values.every((x) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(x))
    ? [values[0], values[1]]
    : ['first', 'second'];
}
function sizeLabels(a: unknown, b: unknown): [string, string] | undefined {
  if (typeof a === 'number' && typeof b === 'number' && a !== b)
    return a < b ? ['sm', 'lg'] : ['lg', 'sm'];
}
export function suggestVariantAxis(
  pair: Pick<StandardizationCandidate, 'left' | 'right' | 'styleDifferences'>,
): VariantAxis {
  const kinds = new Set(pair.styleDifferences.map((d) => category(d.name)));
  const prop = kinds.size === 1 ? [...kinds][0] : 'variant';
  const field = pair.styleDifferences[0];
  const sizes =
    prop === 'size'
      ? sizeLabels(field.left?.values[0]?.value, field.right?.values[0]?.value)
      : undefined;
  return { prop, values: sizes ?? labels(pair.left.name, pair.right.name) };
}

type Grid = Omit<MultiAxisConsolidation, 'name'>;
// Group by all non-axis fields. Require every combination exactly once and
// leave any ambiguous families for manual review.
export function suggestVariantGrids(catalog: ComponentCatalog): Grid[] {
  if (catalog.limited || catalog.skipped) return [];
  const groups = new Map<string, ComponentDoc[]>();
  for (const doc of catalog.components) {
    if (
      doc.exportName ||
      !doc.uses.length ||
      !doc.tag ||
      !/[.][jt]sx$/.test(doc.file) ||
      doc.fields.some((f) => f.prop || f.values.length !== 1)
    )
      continue;
    const key = JSON.stringify([
      doc.file,
      doc.tag,
      doc.fields.map((f) => [
        f.property,
        category(f.property) === 'variant' ? f.values[0].value : null,
      ]),
    ]);
    const group = groups.get(key) ?? [];
    group.push(doc);
    groups.set(key, group);
  }
  const grids: Grid[] = [];
  for (const group of groups.values()) {
    if (group.length !== 4) continue;
    function keysFor(axis: string) {
      return group.map((doc) =>
        JSON.stringify(
          doc.fields.filter((f) => category(f.property) === axis).map((f) => f.values[0].value),
        ),
      );
    }
    const tones = keysFor('tone'),
      sizes = keysFor('size');
    if (new Set(tones).size !== 2 || new Set(sizes).size !== 2) continue;
    const a = group[0],
      b = group.find((_, i) => tones[i] === tones[0] && sizes[i] !== sizes[0]),
      c = group.find((_, i) => tones[i] !== tones[0] && sizes[i] === sizes[0]),
      d = group.find((_, i) => tones[i] !== tones[0] && sizes[i] !== sizes[0]);
    if (!b || !c || !d) continue;
    const index = a.fields.findIndex(
      (f, i) =>
        category(f.property) === 'size' && f.values[0].value !== b.fields[i].values[0].value,
    );
    const size =
      sizeLabels(a.fields[index].values[0].value, b.fields[index].values[0].value) ??
      labels(a.name, b.name);
    grids.push({
      file: a.file,
      members: [a.name, b.name, c.name, d.name],
      axes: [
        { prop: 'tone', values: labels(a.name, c.name) },
        { prop: 'size', values: size },
      ],
    });
  }
  return grids;
}
