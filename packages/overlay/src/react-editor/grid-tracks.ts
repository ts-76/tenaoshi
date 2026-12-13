import { camelToKebab } from '@tenaoshi/core';
import {
  destinationReadOnly,
  resolveStyleDestination,
  type DestinationContext,
} from './style-destinations.js';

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

export function gridSource(context: DestinationContext, field: GridField) {
  const target = resolveStyleDestination(context, field);
  if (target?.kind !== 'css' || destinationReadOnly(target, field, context.state)) return;
  const { rule, source } = target.destination;
  if (rule.media && !rule.matchesViewport && !rule.matchesMedia) return;
  const value = source.declarations[camelToKebab(field)];
  if (!value || !staticGridValue(field, value)) return;
  // A shorthand and longhand in the same rule can mask one another.
  if (field === 'gap' && (source.declarations['row-gap'] || source.declarations['column-gap']))
    return;
  return { value, rule };
}
