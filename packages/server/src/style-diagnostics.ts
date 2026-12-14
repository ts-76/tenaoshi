import { camelToKebab, type InlineStyleFinding } from '@tenaoshi/core';
import postcss from 'postcss';

type Declaration = { property: string; value: string; important?: boolean };
type Location = { declarations: string | Declaration[] };

function literals({ declarations }: Location): Declaration[] {
  if (typeof declarations !== 'string')
    return declarations.map(({ property, value }) => ({
      property: property.startsWith('--') ? property : camelToKebab(property),
      value: property.startsWith('--') ? value : value.trim(),
    }));
  try {
    const root = postcss.parse('a{' + declarations + '}');
    const rule = root.first;
    if (root.nodes.length === 1 && rule?.type === 'rule') {
      return rule.nodes.flatMap((node) =>
        node.type === 'decl'
          ? [
              {
                property: node.prop.startsWith('--') ? node.prop : node.prop.toLowerCase(),
                value: node.value,
                important: node.important || undefined,
              },
            ]
          : [],
      );
    }
  } catch {
    // Malformed strings still belong in the original location list.
  }
  return [];
}

const color =
  /^(?:#[a-f\d]{3,4}|#[a-f\d]{6}(?:[a-f\d]{2})?|(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color)\([^()]+\)|black|silver|gr[ae]y|white|maroon|red|purple|fuchsia|green|lime|olive|yellow|navy|blue|teal|aqua|orange|pink|rebeccapurple)$/i;
const spacing =
  /^(?:(?:margin|padding)(?:-(?:top|right|bottom|left|(?:inline|block)(?:-start|-end)?))?|(?:row-|column-)?gap)$/;
const length = /^[+-]?(?:\d*\.)?\d+(?:px|r?em|%|v[wh]|vmin|vmax|ch|pt)?$/i;

export function diagnoseStyles(locations: Location[]) {
  const counts = new Map<string, number>();
  const groups = locations.map((location) => {
    const declarations = literals(location);
    // Never present part of a repeated property as the complete static sequence.
    const oversized = new Set(
      declarations.filter((d) => d.value.length > 160).map((d) => d.property),
    );
    const group = declarations.filter(
      ({ property, value }) =>
        property.length <= 100 &&
        value.length <= 160 &&
        (value.length > 0 || typeof location.declarations !== 'string'),
    );
    const values = new Map<string, string[]>();
    for (const { property, value, important } of group) {
      if (oversized.has(property)) continue;
      const entries = values.get(property) ?? [];
      entries.push(important ? value + ' !important' : value);
      values.set(property, entries);
    }
    const eligible = new Set<string>();
    for (const declaration of group) {
      if (!declaration.value || values.get(declaration.property)?.length !== 1) continue;
      const key = JSON.stringify(declaration);
      eligible.add(key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return { group, values, eligible };
  });
  return groups.map(({ group, values, eligible }) => {
    const issues: InlineStyleFinding['issues'] = [];
    const reported = new Set<string>();
    for (const declaration of group) {
      const key = JSON.stringify(declaration);
      if (reported.has(key)) continue;
      reported.add(key);
      const { property, value } = declaration;
      const literal = { property, value: declaration.important ? value + ' !important' : value };
      if (/^(?:background|fill|stroke|color|.+-color)$/.test(property) && color.test(value))
        issues.push({ kind: 'color', ...literal });
      if (
        spacing.test(property) &&
        value.split(/\s+/).some((part) => length.test(part) && parseFloat(part) !== 0)
      )
        issues.push({ kind: 'spacing', ...literal });
      if (eligible.has(key) && counts.get(key)! > 1) issues.push({ kind: 'duplicate', ...literal });
    }
    for (const [property, entries] of values) {
      if (entries.length > 1) issues.push({ kind: 'repeated', property, values: entries });
    }
    return issues;
  });
}
