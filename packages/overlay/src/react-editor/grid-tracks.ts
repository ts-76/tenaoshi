import { camelToKebab } from '@tenaoshi/core';
import { destinationReadOnly, ruleKey, type DestinationContext } from './style-destinations.js';

import { previewOrigin } from './style-cascade.js';

export const gridFields = {
  gridTemplateColumns: 'Columns',
  gridTemplateRows: 'Rows',
  gap: 'Gap',
  columnGap: 'Column gap',
  rowGap: 'Row gap',
};
export type GridField = keyof typeof gridFields;

// Keep computed track pixels separate from the authored units and repeat counts.
const length = String.raw`(?:0|(?:\d+\.?\d*|\.\d+)(?:px|rem|em|%))`;
const track = String.raw`(?:${length}|(?:\d+\.?\d*|\.\d+)fr|auto|min-content|max-content)`;
const size = String.raw`(?:${track}|minmax\(\s*${track}\s*,\s*${track}\s*\))`;
const slot = String.raw`(?:${size}|repeat\(\s*[1-9]\d?\s*,\s*${size}\s*\))`;
const tracks = new RegExp(`^${slot}(?:\\s+${slot})*$`, 'i');
const gaps = new RegExp(`^${length}(?:\\s+${length})?$`, 'i');
const singleGap = new RegExp(`^${length}$`, 'i');

export function staticGridValue(field: GridField, value: string) {
  const pattern = field === 'gap' ? gaps : field.endsWith('Gap') ? singleGap : tracks;
  return value.length <= 256 && pattern.test(value.trim());
}

// Count authored tracks using the same grammar as staticGridValue. Spaces
// inside repeat() and minmax() do not delimit tracks.
export function explicitTrackCount(value: string) {
  if (!tracks.test(value.trim())) return;
  let count = 0;
  for (const [item] of value.matchAll(new RegExp(slot + '(?=\\s|$)', 'gi'))) {
    count += Number(item.match(/^repeat\(\s*(\d+)/i)?.[1] ?? 1);
  }
  return count;
}

export function gridContainerBlocked(rules: DestinationContext['matchedRules'], field: GridField) {
  const properties = field === 'gap' ? ['rowGap', 'columnGap'] : [field];
  return properties.some((property) => {
    const winner = previewOrigin(rules ?? [], undefined, property);
    if (typeof winner === 'object' && winner.container) return true;
    // Importance is decided before scope proximity. A normal scoped rule
    // cannot override an important base declaration even at a closer root.
    const key = camelToKebab(property);
    const important = typeof winner === 'object' && winner.cascade?.important.includes(key);
    return !!rules?.some(
      (rule) =>
        rule.container === 'unknown' &&
        !(
          rule.layered &&
          typeof winner === 'object' &&
          !winner.layered &&
          !rule.cascade?.important.some((name) => name === key || name === 'all')
        ) &&
        (!important || rule.cascade?.important.some((name) => name === key || name === 'all')) &&
        previewOrigin([rule], undefined, property),
    );
  });
}

export function gridSource(context: DestinationContext, field: GridField) {
  // Grid edits an existing declaration. Never redirect a base track into
  // an unrelated media override, or skip an uneditable cascade winner.
  if (context.cascadeIncomplete || gridContainerBlocked(context.matchedRules, field)) return;
  const rules = context.matchedRules ?? [];
  const winner = previewOrigin(rules, undefined, field === 'gap' ? 'rowGap' : field);
  if (!winner || typeof winner === 'string' || winner.cascadeOnly) return;
  if (field === 'gap' && previewOrigin(rules, undefined, 'columnGap') !== winner) return;
  const key = ruleKey(winner);
  if (context.preferred !== 'auto' && context.preferred !== key) return;
  const destination = context.rules.find((entry) => ruleKey(entry.rule) === key);
  if (!destination || destinationReadOnly({ kind: 'css', destination }, field, context.state))
    return;
  const { rule, source } = destination;
  if (rule.media && !rule.matchesViewport && !rule.matchesMedia) return;
  const value = source.declarations[camelToKebab(field)];
  if (!value || !staticGridValue(field, value)) return;
  // A shorthand and longhand in the same rule can mask one another.
  if (field === 'gap' && (source.declarations['row-gap'] || source.declarations['column-gap']))
    return;
  return { value, rule, digest: source.digest };
}
