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

type ColorRef = { file: string; line: number; column: number; expectedDigest: string };

export function verifyDynamicColorRule(
  change: {
    selector: string;
    media: string | null;
    property: string;
    value: unknown;
    dynamicColor: ColorRef;
  },
  css: string,
  file: string,
  inspect: (file: string, target: ColorRef) => StyleSources,
) {
  const ref = change.dynamicColor;
  if (
    !ref ||
    typeof ref.file !== 'string' ||
    !file.endsWith('.css') ||
    file.endsWith('.module.css') ||
    change.media !== null ||
    change.property !== 'width' ||
    typeof change.value !== 'string' ||
    !/^\.[a-zA-Z_][\w-]*$/.test(change.selector) ||
    Object.keys(change).some(
      (key) => !['selector', 'media', 'property', 'value', 'dynamicColor'].includes(key),
    )
  )
    throw new Error('UNSUPPORTED_OPERATION: Choose one existing external CSS width.');
  const sources = inspect(ref.file, ref);
  const { declarations } = inspectCssRule(css, change, file);
  if (
    !sources.capabilities?.dynamicColor ||
    !sources.staticClasses.includes(change.selector.slice(1)) ||
    !Object.hasOwn(declarations, 'width') ||
    ['all', 'inline-size', 'block-size'].some((key) => Object.hasOwn(declarations, key))
  )
    throw new Error('UNSUPPORTED_OPERATION: The dynamic style or CSS destination changed.');
}
