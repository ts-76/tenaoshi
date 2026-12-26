// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
/**
 * Facts the editor needs to offer edit scopes for a component instance: whether
 * an element passes its component's className through, and which cva variant
 * options it renders with.
 */

import { parse as babelParse } from '@babel/parser';
import traverse, { type Binding, type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import {
  CLASS_HELPERS,
  cvaDefinition,
  propertyName,
  readClassExpression,
  type BindingScope,
  type VariantOption,
} from './class-expression.js';
import type { ActiveVariant } from '@tenaoshi/core';
import { restWithout } from './writer.js';
import type { ExternalCvaDefinition } from './cva-resolver.js';

type ResolveCva = (name: string, scope: BindingScope) => ExternalCvaDefinition | undefined;

function elementAt(source: string, line: number, column: number) {
  const ast = babelParse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'] });
  let found: NodePath<t.JSXElement> | undefined;
  traverse(ast, {
    JSXElement(path) {
      const start = path.node.loc?.start;
      if (start?.line === line && start.column === column - 1) {
        found = path;
        path.stop();
      }
    },
  });
  if (!found) throw new Error(`NODE_NOT_FOUND: No JSX element exists at ${line}:${column}.`);
  return found;
}

function isPropsParameter(binding: Binding) {
  const fn = binding.scope.path;
  if (!fn.isFunction()) return false;
  const param = fn.node.params[0];
  if (
    param !== binding.path.node &&
    !(t.isAssignmentPattern(param) && param.left === binding.path.node)
  )
    return false;
  if (
    (fn.isFunctionDeclaration() || fn.isFunctionExpression()) &&
    fn.node.id &&
    /^[A-Z_$]/.test(fn.node.id.name)
  )
    return true;
  let current: NodePath = fn;
  while (
    current.parentPath?.isCallExpression() &&
    current.parentPath.node.arguments[0] === current.node
  ) {
    const callee = current.parentPath.node.callee;
    const wrapper = t.isIdentifier(callee)
      ? callee.name
      : t.isMemberExpression(callee) &&
          !callee.computed &&
          t.isIdentifier(callee.object, { name: 'React' }) &&
          t.isIdentifier(callee.property)
        ? callee.property.name
        : undefined;
    if (wrapper !== 'memo' && wrapper !== 'forwardRef') return false;
    current = current.parentPath;
  }
  const parent = current.parentPath;
  return !!(
    parent?.isExportDefaultDeclaration() ||
    (parent?.isVariableDeclarator() &&
      t.isIdentifier(parent.node.id) &&
      /^[A-Z_$]/.test(parent.node.id.name))
  );
}

function immutableProps(binding: Binding, checked = new Set<Binding>()): boolean {
  if (!binding.constant) return false;
  if (checked.has(binding)) return true;
  checked.add(binding);
  return binding.referencePaths.every((ref) => {
    const parent = ref.parentPath;
    if (parent?.isMemberExpression() && parent.node.object === ref.node) {
      const use = parent.parentPath;
      return !(
        (use?.isAssignmentExpression() && use.node.left === parent.node) ||
        use?.isUpdateExpression() ||
        use?.isUnaryExpression({ operator: 'delete' })
      );
    }
    if (
      parent?.isVariableDeclarator() &&
      parent.node.init === ref.node &&
      t.isIdentifier(parent.node.id)
    ) {
      const alias = parent.scope.getBinding(parent.node.id.name);
      return !!alias && immutableProps(alias, checked);
    }
    if (parent?.isCallExpression() && parent.node.arguments[0] === ref.node) {
      const callee = parent.node.callee;
      return !(
        t.isMemberExpression(callee) &&
        !callee.computed &&
        t.isIdentifier(callee.object) &&
        ['Object', 'Reflect'].includes(callee.object.name) &&
        t.isIdentifier(callee.property) &&
        ['assign', 'defineProperty', 'defineProperties', 'deleteProperty', 'set'].includes(
          callee.property.name,
        )
      );
    }
    return true;
  });
}

/** A direct props object or a constant alias of it. */
function propsObject(scope: BindingScope, name: string, depth = 0): boolean {
  const binding = scope.getBinding(name);
  if (!binding || depth > 4 || !immutableProps(binding)) return false;
  const node = binding.path?.node;
  if (binding.kind === 'param') {
    return (
      isPropsParameter(binding) &&
      (t.isIdentifier(node) || (t.isAssignmentPattern(node) && t.isIdentifier(node.left)))
    );
  }
  return (
    binding.kind === 'const' &&
    t.isVariableDeclarator(node) &&
    t.isIdentifier(node.id, { name }) &&
    t.isIdentifier(node.init) &&
    propsObject(binding.path.scope, node.init.name, depth + 1)
  );
}

function propsSpread(
  scope: BindingScope,
  name: string,
  key = 'className',
  depth = 0,
): 'forwards' | 'omits' | undefined {
  const binding = scope.getBinding(name);
  if (!binding || depth > 4 || !immutableProps(binding)) return;
  const declaration = binding.path.node;
  if (propsObject(scope, name)) return 'forwards';
  if (
    binding.kind === 'const' &&
    t.isVariableDeclarator(declaration) &&
    t.isIdentifier(declaration.id, { name }) &&
    t.isIdentifier(declaration.init)
  )
    return propsSpread(binding.path.scope, declaration.init.name, key, depth + 1);
  const pattern = t.isVariableDeclarator(declaration)
    ? declaration.id
    : t.isAssignmentPattern(declaration)
      ? declaration.left
      : declaration;
  if (!t.isObjectPattern(pattern)) return;
  const rest = pattern.properties.at(-1);
  if (!t.isRestElement(rest) || !t.isIdentifier(rest.argument, { name })) return;
  if (binding.kind === 'param') {
    if (!isPropsParameter(binding)) return;
  } else if (
    binding.kind !== 'const' ||
    !t.isVariableDeclarator(declaration) ||
    !t.isIdentifier(declaration.init) ||
    !propsObject(binding.path.scope, declaration.init.name)
  )
    return;
  const keys = pattern.properties
    .slice(0, -1)
    .map((property) => (t.isObjectProperty(property) ? propertyName(property) : null));
  if (keys.includes(key)) return 'omits';
  if (keys.every((key) => key !== null)) return 'forwards';
}

function propReference(
  node: t.Node,
  scope: BindingScope,
  depth = 0,
): { name: string; fallback?: t.Expression } | undefined {
  if (
    t.isMemberExpression(node) &&
    t.isIdentifier(node.object) &&
    propsObject(scope, node.object.name)
  ) {
    if (!node.computed && t.isIdentifier(node.property)) return { name: node.property.name };
    if (t.isStringLiteral(node.property)) return { name: node.property.value };
  }
  if (!t.isIdentifier(node) || depth > 4) return;
  const binding = scope.getBinding(node.name);
  if (!binding?.constant) return;
  if (binding.kind === 'param' && !isPropsParameter(binding)) return;
  const declaration = binding.path?.node;
  if (
    binding.kind === 'const' &&
    t.isVariableDeclarator(declaration) &&
    t.isIdentifier(declaration.id, { name: node.name }) &&
    declaration.init
  ) {
    return propReference(declaration.init, binding.path.scope, depth + 1);
  }
  const pattern = t.isVariableDeclarator(declaration)
    ? declaration.id
    : t.isAssignmentPattern(declaration)
      ? declaration.left
      : declaration;
  if (
    !t.isObjectPattern(pattern) ||
    (binding.kind !== 'param' &&
      (!t.isVariableDeclarator(declaration) ||
        !t.isIdentifier(declaration.init) ||
        !propsObject(binding.path.scope, declaration.init.name)))
  )
    return;
  for (const prop of pattern.properties) {
    if (!t.isObjectProperty(prop)) continue;
    const local = t.isAssignmentPattern(prop.value) ? prop.value.left : prop.value;
    const name = propertyName(prop);
    if (name && t.isIdentifier(local, { name: node.name })) {
      return { name, fallback: t.isAssignmentPattern(prop.value) ? prop.value.right : undefined };
    }
  }
}

function forwardsExpression(node: t.Node, scope: BindingScope, resolve?: ResolveCva): boolean {
  if (propReference(node, scope)?.name === 'className') return true;
  if (t.isTemplateLiteral(node))
    return node.expressions.some((expression, index) => {
      const before = node.quasis[index].value.cooked ?? node.quasis[index].value.raw;
      const after = node.quasis[index + 1].value.cooked ?? node.quasis[index + 1].value.raw;
      return (
        ((index === 0 && !before) || /\s$/.test(before)) &&
        ((index === node.expressions.length - 1 && !after) || /^\s/.test(after)) &&
        forwardsExpression(expression, scope, resolve)
      );
    });
  if (t.isArrayExpression(node))
    return node.elements.some((item) => item && forwardsExpression(item, scope, resolve));
  if (!t.isCallExpression(node) || !t.isIdentifier(node.callee)) return false;
  if (CLASS_HELPERS.has(node.callee.name)) {
    return node.arguments.some((argument) => forwardsExpression(argument, scope, resolve));
  }
  const argument = node.arguments[0];
  if (!(cvaDefinition(node.callee.name, scope) ?? resolve?.(node.callee.name, scope))) return false;
  if (t.isIdentifier(argument)) return propsSpread(scope, argument.name) === 'forwards';
  if (!t.isObjectExpression(argument)) return false;
  return ['class', 'className'].some((key) => forwardsCvaField(argument, key, scope, resolve));
}

function forwardsCvaField(
  object: t.ObjectExpression,
  name: string,
  scope: BindingScope,
  resolve?: ResolveCva,
): boolean {
  for (let index = object.properties.length - 1; index >= 0; index--) {
    const property = object.properties[index];
    if (t.isSpreadElement(property)) {
      const argument = property.argument;
      const origin = t.isIdentifier(argument) ? propsSpread(scope, argument.name, name) : undefined;
      if (origin === 'omits') continue;
      return name === 'className' && origin === 'forwards';
    }
    if (property.computed) return false;
    const key = property.key;
    if (t.isIdentifier(key, { name }) || t.isStringLiteral(key, { value: name })) {
      return t.isObjectProperty(property) && forwardsExpression(property.value, scope, resolve);
    }
  }
  return false;
}

function objectField(object: t.ObjectExpression, name: string) {
  return object.properties.find(
    (prop): prop is t.ObjectProperty => t.isObjectProperty(prop) && propertyName(prop) === name,
  )?.value;
}

/**
 * Whether the element at line:column applies the className its component receives,
 * as `cn(base, className)`, `props.className` or a `{...props}` spread do. A class
 * added where the component is used only reaches the element when this holds.
 */
export function forwardsClassName(
  source: string,
  line: number,
  column: number,
  resolve?: ResolveCva,
): boolean {
  return elementForwardsClassName(elementAt(source, line, column), resolve);
}

function elementForwardsClassName(element: NodePath<t.JSXElement>, resolve?: ResolveCva): boolean {
  const attributes = element.get('openingElement').get('attributes');
  const index = attributes.reduce(
    (index, attr, next) =>
      attr.isJSXAttribute() && t.isJSXIdentifier(attr.node.name, { name: 'className' })
        ? next
        : index,
    -1,
  );
  const attribute = attributes[index]?.node;
  const value = t.isJSXAttribute(attribute) ? attribute.value : undefined;
  // A spread after the attribute (or anywhere, without one) passes className on unless it was taken out.
  const spreads = attributes.slice(index + 1).filter((attr) => attr.isJSXSpreadAttribute());
  for (const spread of spreads.reverse()) {
    if (!spread.isJSXSpreadAttribute()) continue;
    const { argument } = spread.node;
    const origin = t.isIdentifier(argument) ? propsSpread(spread.scope, argument.name) : undefined;
    if (origin === 'omits' || restWithout(spread.node, 'className', spread.scope)) continue;
    return origin === 'forwards';
  }
  return (
    t.isJSXExpressionContainer(value) &&
    forwardsExpression(value.expression, element.scope, resolve)
  );
}

/** Inspect both the usage's own write target and the next forwarding link. */
export function inspectUsage(source: string, line: number, column: number) {
  const element = elementAt(source, line, column);
  const name = element.node.openingElement.name;
  if (!t.isJSXMemberExpression(name) && (!t.isJSXIdentifier(name) || !/^[A-Z_$]/.test(name.name))) {
    throw new Error('The component usage moved. Select the layer again.');
  }
  const attributes = element.get('openingElement').get('attributes');
  const classes = attributes.filter(
    (attr) => attr.isJSXAttribute() && t.isJSXIdentifier(attr.node.name, { name: 'className' }),
  );
  const later = attributes.slice(attributes.indexOf(classes[0]) + 1);
  let reason =
    classes.length > 1
      ? 'This usage has duplicate className attributes.'
      : later.some(
            (attr) =>
              attr.isJSXSpreadAttribute() && !restWithout(attr.node, 'className', attr.scope),
          )
        ? 'This usage gets className from a spread.'
        : undefined;
  const attribute = classes[0]?.node;
  if (
    !reason &&
    t.isJSXAttribute(attribute) &&
    t.isJSXExpressionContainer(attribute.value) &&
    !t.isJSXEmptyExpression(attribute.value.expression) &&
    !t.isStringLiteral(attribute.value.expression)
  ) {
    const { pieces, prepend } = readClassExpression(attribute.value.expression, element.scope);
    if (!prepend && !pieces.some((piece) => !piece.condition && piece.canAdd && !piece.lockedBy)) {
      reason = 'This usage has a className expression that Tenaoshi cannot edit.';
    }
  }
  return { forwards: elementForwardsClassName(element), reason };
}

/**
 * The cva variant options the element at line:column renders with, from the props
 * its component received and the definition's defaultVariants.
 */
export function activeVariants(
  source: string,
  line: number,
  column: number,
  props: Record<string, unknown>,
  resolveExternal?: ResolveCva,
): ActiveVariant[] {
  const element = elementAt(source, line, column);
  const attribute = element.node.openingElement.attributes.find(
    (attr): attr is t.JSXAttribute =>
      t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name: 'className' }),
  );
  if (
    !t.isJSXExpressionContainer(attribute?.value) ||
    t.isJSXEmptyExpression(attribute.value.expression)
  )
    return [];
  const result: ActiveVariant[] = [];
  const seen = new Set<t.Node>();
  let ambiguous = false;
  const visit = (node: t.Node) => {
    if (t.isCallExpression(node) && t.isIdentifier(node.callee)) {
      const definition =
        cvaDefinition(node.callee.name, element.scope) ??
        resolveExternal?.(node.callee.name, element.scope);
      if (definition && seen.has(definition.call)) ambiguous = true;
      if (definition && !seen.has(definition.call)) {
        seen.add(definition.call);
        result.push(
          ...optionsOf(definition.call, node, element.scope, props).map((option) => ({
            ...option,
            definition: (node.callee as t.Identifier).name,
            shared: definition.usedElsewhere,
          })),
        );
      }
    }
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child = (node as any)[key];
      for (const item of Array.isArray(child) ? child : [child])
        if (item && typeof item.type === 'string') visit(item);
    }
  };
  visit(attribute.value.expression);
  // Only options that hold a class string can be edited.
  if (ambiguous) return [];
  const editable = readClassExpression(
    attribute.value.expression,
    element.scope,
    resolveExternal,
  ).pieces;
  return result.filter((option) => {
    const matches = editable.filter(
      (piece) => piece.variant?.group === option.group && piece.variant.option === option.option,
    );
    return (
      matches.length === 1 &&
      matches[0].canAdd &&
      matches[0].condition === `by the \`${option.group}\` variant`
    );
  });
}

const unknown = Symbol('Unknown cva prop');

function literal(node: t.Node | undefined | null) {
  if (!node || t.isIdentifier(node, { name: 'undefined' })) return undefined;
  if (t.isNullLiteral(node)) return null;
  if (t.isStringLiteral(node) || t.isNumericLiteral(node) || t.isBooleanLiteral(node))
    return node.value;
  return unknown;
}

function optionsOf(
  call: t.CallExpression,
  invocation: t.CallExpression,
  scope: BindingScope,
  props: Record<string, unknown>,
): VariantOption[] {
  const config = call.arguments[1];
  const args = invocation.arguments[0];
  if (
    !t.isObjectExpression(config) ||
    (args &&
      (!t.isObjectExpression(args) ||
        args.properties.some((prop) => !t.isObjectProperty(prop) || prop.computed)))
  )
    return [];
  const variants = objectField(config, 'variants'),
    defaults = objectField(config, 'defaultVariants');
  if (!t.isObjectExpression(variants)) return [];
  const options: VariantOption[] = [];
  for (const group of variants.properties) {
    if (!t.isObjectProperty(group) || !t.isObjectExpression(group.value)) continue;
    const name = propertyName(group);
    if (!name) continue;
    const argument = t.isObjectExpression(args) ? objectField(args, name) : undefined;
    const prop = argument && propReference(argument, scope);
    let value =
      prop && Object.hasOwn(props, prop.name)
        ? props[prop.name]
        : prop
          ? literal(prop.fallback)
          : literal(argument);
    if (value === undefined || value === '')
      value = literal(t.isObjectExpression(defaults) ? objectField(defaults, name) : undefined);
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      options.push({ group: name, option: String(value) });
    }
  }
  return options;
}
