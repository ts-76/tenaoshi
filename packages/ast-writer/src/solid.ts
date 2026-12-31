import { classBindingKeys, independentClassTokens } from '@tenaoshi/core';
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

export function solidStyleBinding(code: string, opening: t.JSXOpeningElement) {
  if (opening.attributes.length !== 2) return;
  let binding: string | undefined;
  for (const attr of opening.attributes) {
    if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name)) return;
    if (attr.name.name === 'class' && t.isStringLiteral(attr.value)) continue;
    if (
      attr.name.name !== 'style' ||
      binding !== undefined ||
      !t.isJSXExpressionContainer(attr.value)
    )
      return;
    binding = code.slice(attr.value.expression.start!, attr.value.expression.end!);
  }
  return binding;
}

export function solidStaticClass(
  opening: t.JSXOpeningElement,
  allowClassList = false,
  reserved?: Set<string>,
) {
  let literal: string | undefined;
  let hasClassList = false;
  for (const attribute of opening.attributes) {
    if (t.isJSXSpreadAttribute(attribute)) return false;
    if (!t.isJSXIdentifier(attribute.name)) continue;
    const { name } = attribute.name;
    if (name === 'className') return false;
    if (name === 'style' && !t.isStringLiteral(attribute.value)) return false;
    const value = attribute.value;
    if (name === 'classList') {
      // A later class assignment could replace the tokens managed by Solid.
      if (
        !allowClassList ||
        hasClassList ||
        !t.isJSXExpressionContainer(value) ||
        !independentClassTokens(literal, classBindingKeys(value.expression), reserved)
      )
        return false;
      hasClassList = true;
    }
    if (name !== 'class') continue;
    const text = t.isJSXExpressionContainer(value) ? value.expression : value;
    if (literal !== undefined || !t.isStringLiteral(text)) return false;
    literal = text.value;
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
