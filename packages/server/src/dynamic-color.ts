import selectorParser from 'postcss-selector-parser';
import { parseExpression } from '@babel/parser';
import type { StyleSources } from '@tenaoshi/core';
import { inspectCssRule } from './css-rule-mutations.js';

// Restrict both arms to plain color tokens. In particular, SSR can serialize
// untrusted strings as CSS text containing additional declarations.
export function onlyDynamicColor(expression?: string) {
  if (!expression || expression.length > 1024) return false;
  try {
    const node = parseExpression(expression);
    if (node.type !== 'ObjectExpression' || node.properties.length !== 1) return false;
    const prop = node.properties[0];
    if (
      prop.type !== 'ObjectProperty' ||
      prop.computed ||
      prop.key.type !== 'Identifier' ||
      prop.key.name !== 'color' ||
      prop.value.type !== 'ConditionalExpression'
    )
      return false;
    return [prop.value.consequent, prop.value.alternate].every(
      (arm) => arm.type === 'StringLiteral' && /^(?:[a-z]+|#[0-9a-f]{3,8})$/i.test(arm.value),
    );
  } catch {
    return false;
  }
}

// A class may be referenced by a class selector or an attribute selector,
// including inside :is() or :not(). Other operators test the whole class
// attribute, whose order and spacing can change when a token is toggled.
export function usesDynamicClass(selector: string, names: string[]) {
  const root = selectorParser().astSync(selector);
  let matches = false;
  root.walkClasses(({ value }) => {
    if (names.includes(value)) matches = true;
  });
  root.walkAttributes(({ attribute, operator, value, insensitive }) => {
    // The required static class keeps [class] present in both states.
    if (attribute.toLowerCase() !== 'class' || operator === undefined) return;
    if (
      operator !== '~=' ||
      value === undefined ||
      names.some((n) => (insensitive ? n.toLowerCase() === value.toLowerCase() : n === value))
    )
      matches = true;
  });
  return matches;
}

type ColorRef = { file: string; line: number; column: number; expectedDigest: string };

export function verifyExternalWidthRule(
  change: {
    selector: string;
    media: string | null;
    property: string;
    value: unknown;
    dynamicColor?: ColorRef;
    astroSlot?: ColorRef & { layoutDigest: string };
  },
  css: string,
  file: string,
  inspect: (file: string, target: ColorRef) => StyleSources,
) {
  const slot = change.astroSlot;
  const ref = slot ?? change.dynamicColor;
  if (
    !ref ||
    (slot !== undefined && !slot?.layoutDigest) ||
    typeof ref.file !== 'string' ||
    !file.endsWith('.css') ||
    file.endsWith('.module.css') ||
    change.media !== null ||
    (change.property !== 'width' && (slot || change.property !== 'height')) ||
    typeof change.value !== 'string' ||
    !/^\.[a-zA-Z_][\w-]*$/.test(change.selector) ||
    Object.keys(change).some(
      (key) =>
        !['selector', 'media', 'property', 'value', slot ? 'astroSlot' : 'dynamicColor'].includes(
          key,
        ),
    )
  )
    throw new Error('UNSUPPORTED_OPERATION: Choose one existing external CSS dimension.');
  const sources = inspect(ref.file, ref);
  const { declarations } = inspectCssRule(css, change, file);
  if (
    (slot
      ? sources.capabilities?.astroSlot?.layoutDigest !== slot.layoutDigest ||
        sources.capabilities.astroSlot.stylesheet !== file ||
        !sources.dedicatedClasses?.includes(change.selector.slice(1))
      : !sources.capabilities?.dynamicColor) ||
    !sources.staticClasses.includes(change.selector.slice(1)) ||
    sources.capabilities?.conflictingDimensions?.includes(change.property) ||
    !Object.hasOwn(declarations, change.property) ||
    [
      'min-' + change.property,
      'max-' + change.property,
      'all',
      'inline-size',
      'block-size',
      'min-inline-size',
      'max-inline-size',
      'min-block-size',
      'max-block-size',
    ].some((key) => Object.hasOwn(declarations, key))
  )
    throw new Error('UNSUPPORTED_OPERATION: The source or CSS destination changed.');
}
