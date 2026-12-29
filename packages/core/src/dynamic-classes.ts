import { parseExpression } from '@babel/parser';
import type { Expression, JSXEmptyExpression } from '@babel/types';

// Only the keys of a literal map can contribute tokens. Values stay opaque.
export function classBindingKeys(value: string | Expression | JSXEmptyExpression) {
  if (typeof value === 'string') {
    try {
      value = parseExpression(value);
    } catch {
      return;
    }
  }
  if (value.type !== 'ObjectExpression') return;
  const keys: string[] = [];
  for (const property of value.properties) {
    if (property.type !== 'ObjectProperty' || property.computed) return;
    const { key } = property;
    if (key.type === 'Identifier') keys.push(key.name);
    else if (key.type === 'StringLiteral') keys.push(key.value);
    else return;
  }
  return keys;
}

// Include disabled names when proposing a new class, never in the authored literal.
export function independentClassTokens(
  literal: string | undefined,
  keys: string[] | undefined,
  reserved?: Set<string>,
): boolean {
  if (typeof literal !== 'string' || !keys) return false;
  const tokens = literal.split(/\s+/).filter(Boolean);
  const all = [...tokens, ...keys];
  if (
    new Set(all).size !== all.length ||
    keys.some((key) => !/^[-_a-zA-Z][\w-]*$/.test(key) || key === '__proto__') ||
    /[&'"<>]/.test(literal)
  )
    return false;
  for (const key of keys) reserved?.add(key);
  return true;
}
