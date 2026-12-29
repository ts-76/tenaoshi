import * as t from '@babel/types';

// Component children (including aliased For and Show) and expressions may
// evaluate in a different owner or more than once.
export function solidDynamicContext(node: t.Node) {
  if (t.isJSXExpressionContainer(node)) return true;
  if (!t.isJSXElement(node)) return false;
  const name = node.openingElement.name;
  return !t.isJSXIdentifier(name) || !/^[a-z]/.test(name.name);
}

export function solidStaticClass(opening: t.JSXOpeningElement) {
  let found = false;
  for (const attribute of opening.attributes) {
    if (t.isJSXSpreadAttribute(attribute)) return false;
    if (!t.isJSXIdentifier(attribute.name)) continue;
    if (['classList', 'className'].includes(attribute.name.name)) return false;
    if (attribute.name.name !== 'class') continue;
    const value = attribute.value;
    if (found || !t.isStringLiteral(t.isJSXExpressionContainer(value) ? value.expression : value))
      return false;
    found = true;
  }
  return true;
}
