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

export function solidLiteral(node: t.JSXElement, scope: NodePath['scope']) {
  if (!solidOwnText(node.openingElement)) return;
  const parts = node.children.filter(
    (c) =>
      !(t.isJSXText(c) && !c.value.trim()) &&
      !(t.isJSXExpressionContainer(c) && t.isJSXEmptyExpression(c.expression)),
  );
  if (parts.length !== 2) return;
  // mutateText uses a quoted JSX expression to preserve special characters.
  const index = parts.findIndex(
    (c) => t.isJSXExpressionContainer(c) && t.isCallExpression(c.expression),
  );
  if (index < 0) return;
  const other = parts[index],
    text = parts[1 - index];
  const literalText = t.isJSXText(text)
    ? text.value.trim()
    : t.isJSXExpressionContainer(text) && t.isStringLiteral(text.expression)
      ? text.expression.value.trim()
      : undefined;
  if (
    !literalText ||
    !t.isJSXExpressionContainer(other) ||
    !t.isCallExpression(other.expression) ||
    other.expression.arguments.length ||
    !t.isIdentifier(other.expression.callee)
  )
    return;
  const binding = scope.getBinding(other.expression.callee.name);
  if (!binding?.constant || !binding.path.isVariableDeclarator()) return;
  const { id, init } = binding.path.node;
  if (
    !t.isArrayPattern(id) ||
    !t.isIdentifier(id.elements[0], { name: other.expression.callee.name }) ||
    !t.isCallExpression(init) ||
    !t.isIdentifier(init.callee) ||
    (!t.isNumericLiteral(init.arguments[0]) && !t.isStringLiteral(init.arguments[0]))
  )
    return;
  const signal = binding.path.scope.getBinding(init.callee.name)?.path;
  if (
    !signal?.isImportSpecifier() ||
    !t.isIdentifier(signal.node.imported, { name: 'createSignal' }) ||
    !signal.parentPath.isImportDeclaration() ||
    signal.parentPath.node.source.value !== 'solid-js'
  )
    return;
  return {
    literalText,
    literalEdge: index === 1 ? ('start' as const) : ('end' as const),
    mixedText: true,
  };
}

export function solidStyleBinding(
  code: string,
  opening: t.JSXOpeningElement,
  reserved: Set<string>,
) {
  let literal: string | undefined;
  let dynamic: string[] | undefined;
  let binding: string | undefined;
  for (const attr of opening.attributes) {
    if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name)) return;
    if (
      /^(?:id|title|role|(?:data|aria)-[\w-]+)$/.test(attr.name.name) &&
      t.isStringLiteral(attr.value)
    )
      continue;
    if (attr.name.name === 'class' && t.isStringLiteral(attr.value) && literal === undefined) {
      literal = attr.value.value;
      continue;
    }
    if (attr.name.name === 'classList' && !dynamic && t.isJSXExpressionContainer(attr.value)) {
      dynamic = classBindingKeys(attr.value.expression);
      if (!independentClassTokens(literal, dynamic, reserved)) return;
      continue;
    }
    if (
      attr.name.name !== 'style' ||
      binding !== undefined ||
      !t.isJSXExpressionContainer(attr.value)
    )
      return;
    binding = code.slice(attr.value.expression.start!, attr.value.expression.end!);
  }
  return literal ? binding : undefined;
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
