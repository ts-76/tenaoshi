import type { TokenCategory } from './index.js';
import { normalizeColor } from './colors.js';
export function categoryOf(prop: string): TokenCategory | undefined {
  if (
    /^(?:color|background|background-color|border(?:-(?:top|right|bottom|left))?-color|outline-color|fill|stroke)$/.test(
      prop,
    )
  )
    return 'color';
  if (
    /^(?:(?:margin|padding)(?:-(?:top|right|bottom|left|(?:inline|block)(?:-start|-end)?))?|(?:row-|column-)?gap)$/.test(
      prop,
    )
  )
    return 'spacing';
  if (/^border(?:-(?:top|bottom)-(?:left|right))?-radius$/.test(prop)) return 'radius';
  if (prop === 'font-size' || prop === 'font-weight' || prop === 'line-height') return prop;
  return undefined;
}

export const length = /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|%|vh|vw|ch))$/;
export function values(category: TokenCategory, raw: string, property?: string): string[] {
  const value = raw.trim().toLowerCase();
  if (category === 'color') {
    const color = normalizeColor(value);
    return color ? [color] : [];
  }
  if (category === 'font-weight')
    return /^\d{1,4}$/.test(value) && +value >= 1 && +value <= 1000 ? [value] : [];
  if (category === 'line-height' && /^(?:\d+|\d*\.\d+)$/.test(value)) return [value];
  const parts = value.split(/\s+/);
  const max = category === 'spacing' || category === 'radius' ? 4 : 1;
  if (
    category === 'spacing' &&
    property &&
    /^margin(?:-inline|-block)?$/.test(property) &&
    parts.includes('auto')
  ) {
    if (parts.length > (property === 'margin' ? 4 : 2)) return [];
    const lengths = parts.filter((part) => part !== 'auto');
    return lengths.every((part) => length.test(part)) ? [...new Set(lengths)] : [];
  }
  if (parts.length > max || !parts.every((part) => length.test(part))) return [];
  // A shorthand contributes at most one site per value.
  return [...new Set(parts)];
}
