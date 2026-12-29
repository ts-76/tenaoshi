import * as t from '@babel/types';
import type { NodePath } from '@babel/traverse';

// Component children (including aliased For and Show) and expressions may
// evaluate in a different owner or more than once.
export function solidDynamicContext(node: t.Node) {
  if (t.isJSXExpressionContainer(node)) return true;
  if (!t.isJSXElement(node)) return false;
  const name = node.openingElement.name;
  return !t.isJSXIdentifier(name) || !/^[a-z]/.test(name.name);
}

export function solidOwnText(opening: t.JSXOpeningElement) {
  return !opening.attributes.some(
    (attr) =>
      t.isJSXSpreadAttribute(attr) ||
      (t.isJSXIdentifier(attr.name) &&
        ['children', 'innerHTML', 'textContent'].includes(attr.name.name)),
  );
}

export function solidStaticClass(opening: t.JSXOpeningElement) {
  let found = false;
  for (const attribute of opening.attributes) {
    if (t.isJSXSpreadAttribute(attribute)) return false;
    if (!t.isJSXIdentifier(attribute.name)) continue;
    if (['classList', 'className'].includes(attribute.name.name)) return false;
    if (attribute.name.name === 'style' && !t.isStringLiteral(attribute.value)) return false;
    if (attribute.name.name !== 'class') continue;
    const value = attribute.value;
    if (found || !t.isStringLiteral(t.isJSXExpressionContainer(value) ? value.expression : value))
      return false;
    found = true;
  }
  return true;
}

function staticElement(node: t.Node, checkedChild?: t.JSXElement): boolean {
  return (
    t.isJSXElement(node) &&
    !solidDynamicContext(node) &&
    solidStaticClass(node.openingElement) &&
    node.openingElement.attributes.every(
      (attr) =>
        t.isJSXAttribute(attr) &&
        t.isJSXIdentifier(attr.name) &&
        !['children', 'innerHTML', 'textContent', 'dangerouslySetInnerHTML'].includes(
          attr.name.name,
        ) &&
        (!attr.value || t.isStringLiteral(attr.value)),
    ) &&
    node.children.every(
      (child) => child === checkedChild || t.isJSXText(child) || staticElement(child),
    )
  );
}

// A static island can receive children. Its root cannot move out of a
// dynamic parent, even into another island in the same lexical scope.
export function solidStructureRoot(path: NodePath) {
  if (!t.isJSXElement(path.node) || !staticElement(path.node)) return null;
  let root = path.node;
  for (
    let parent = path.parentPath;
    parent && t.isJSXElement(parent.node);
    parent = parent.parentPath
  ) {
    if (!staticElement(parent.node, root)) break;
    root = parent.node;
  }
  return root;
}
