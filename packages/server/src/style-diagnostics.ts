import { camelToKebab, type InlineStyleFinding } from '@tenaoshi/core';
import postcss from 'postcss';

type Declaration = { property: string; value: string };
type Location = { declarations: string | Declaration[] };

function literals({ declarations }: Location): Declaration[] {
  if (typeof declarations !== 'string')
    return declarations.map(({ property, value }) => ({
      property: property.startsWith('--') ? property : camelToKebab(property),
      value: value.trim(),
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
  const groups = locations.map((location) =>
    literals(location).filter(
      ({ property, value }) => property.length <= 100 && value.length > 0 && value.length <= 160,
    ),
  );
  const counts = new Map<string, number>();
  for (const group of groups) {
    for (const declaration of group) {
      const key = JSON.stringify(declaration);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return groups.map((group) => {
    const issues: InlineStyleFinding['issues'] = [];
    const reported = new Set<string>();
    const seen = new Set<string>();
    for (const declaration of group) {
      const key = JSON.stringify(declaration);
      if (reported.has(key)) continue;
      reported.add(key);
      const { property, value } = declaration;
      if (/^(?:background|fill|stroke|color|.+-color)$/.test(property) && color.test(value))
        issues.push({ kind: 'color', ...declaration });
      if (
        spacing.test(property) &&
        value.split(/\s+/).some((part) => length.test(part) && parseFloat(part) !== 0)
      )
        issues.push({ kind: 'spacing', ...declaration });
      if (seen.has(property) || counts.get(key)! > 1)
        issues.push({ kind: 'duplicate', ...declaration });
      seen.add(property);
    }
    return issues;
  });
}
