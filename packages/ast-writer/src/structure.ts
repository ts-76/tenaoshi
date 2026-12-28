// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import * as t from '@babel/types';
import traverse, { type NodePath } from '@babel/traverse';
import {
  canContainImage,
  clipboardMarkup,
  type ClipboardNode,
  svgGeometry,
  type SvgDraft,
  forbiddenFrameAncestor,
  sectioningTags,
  textTags,
  type StructureStyleTarget,
} from '@tenaoshi/core';
import { cloneJsxElement } from './tsx-parser.js';

function literalAttribute(attr: t.JSXAttribute) {
  const value = t.isJSXExpressionContainer(attr.value) ? attr.value.expression : attr.value;
  return t.isStringLiteral(value) ? value.value : undefined;
}

function callsImport(call: NodePath<t.CallExpression>, source: string, name: string) {
  let callee: NodePath = call.get('callee');
  const seen = new Set<t.Node>();
  while (!seen.has(callee.node)) {
    seen.add(callee.node);
    if (isImportedValue(callee, source, name)) return true;
    if (isValueWrapper(callee.node)) callee = callee.get('expression') as NodePath;
    else if (callee.isIdentifier()) callee = callee.resolve();
    else break;
  }
  return false;
}

function isImportedValue(callee: NodePath, source: string, name: string) {
  return (
    callee.referencesImport(source, name) ||
    (callee.isMemberExpression() &&
      !callee.node.computed &&
      t.isIdentifier(callee.node.property, { name }) &&
      callee.get('object').referencesImport(source, 'default'))
  );
}

function isReactRootRender(call: NodePath<t.CallExpression>) {
  const callee = call.get('callee');
  if (
    !callee.isMemberExpression() ||
    callee.node.computed ||
    !t.isIdentifier(callee.node.property, { name: 'render' })
  )
    return false;
  let root: NodePath = callee.get('object');
  if (root.isIdentifier()) {
    const binding = root.scope.getBinding(root.node.name);
    if (
      !binding?.constant ||
      !binding.path.isVariableDeclarator() ||
      !t.isIdentifier(binding.path.node.id)
    )
      return false;
    const init = binding.path.get('init');
    if (!init.isCallExpression()) return false;
    root = init;
  }
  return (
    root.isCallExpression() &&
    (callsImport(root, 'react-dom/client', 'createRoot') ||
      callsImport(root, 'react-dom/client', 'hydrateRoot'))
  );
}

// The file-wide scan below already checks JSX siblings. Other expressions
// can supply elements without leaving a JSX id attribute in this file.
function maySupplyLabel(node: t.Node | null): boolean {
  if (!node || t.isLiteral(node) || t.isJSXElement(node) || t.isJSXFragment(node)) return false;
  if (isValueWrapper(node)) return maySupplyLabel(node.expression);
  if (t.isArrayExpression(node)) return node.elements.some(maySupplyLabel);
  if (t.isLogicalExpression(node, { operator: '&&' })) return maySupplyLabel(node.right);
  if (t.isConditionalExpression(node))
    return maySupplyLabel(node.consequent) || maySupplyLabel(node.alternate);
  return true;
}

function isValueWrapper(node: t.Node) {
  return (
    t.isTSAsExpression(node) ||
    t.isTSSatisfiesExpression(node) ||
    t.isTSNonNullExpression(node) ||
    t.isTSTypeAssertion(node) ||
    t.isParenthesizedExpression(node)
  );
}

function outerValue(path: NodePath) {
  while (path.parentPath && path.key === 'expression' && isValueWrapper(path.parentPath.node))
    path = path.parentPath;
  return path;
}

// A list of alternatives is not rendered together when every use selects
// just this entry. The normal walk still checks siblings of the selected value.
function selectsOnlyEntry(array: NodePath<t.ArrayExpression>, entry: t.Node) {
  const index = array.node.elements.findIndex((node) => node === entry);
  if (index < 0 || array.node.elements.slice(0, index).some((node) => t.isSpreadElement(node)))
    return false;
  function selectsEntry(ref: NodePath) {
    const value = outerValue(ref);
    const access = value.parentPath;
    if (!access?.isMemberExpression() || access.node.object !== value.node || !access.node.computed)
      return false;
    let key: t.Node = access.node.property;
    while (isValueWrapper(key)) key = key.expression;
    return t.isNumericLiteral(key, { value: index });
  }
  const value = outerValue(array);
  const declaration = value.parentPath;
  if (!declaration?.isVariableDeclarator()) return selectsEntry(value);
  if (declaration.node.init !== value.node || !t.isIdentifier(declaration.node.id)) return false;
  const binding = declaration.scope.getBinding(declaration.node.id.name);
  return (
    binding?.constant &&
    binding.referencePaths.length > 0 &&
    binding.referencePaths.every(selectsEntry)
  );
}

// Follow stable local JSX values to every use, including aliases. A single
// use alongside a factory-produced heading is enough to reject the move.
function hasPossibleLabelSibling(form: NodePath<t.JSXElement>, unused: Set<t.Node>) {
  const pending: NodePath[] = [form];
  const visited = new Set<t.Node>();
  while (pending.length) {
    for (let child = pending.pop()!; child.parentPath; child = child.parentPath) {
      if (visited.has(child.node)) break;
      visited.add(child.node);
      const path = child.parentPath;
      // Both a JSX value and a component that returns it can reach a
      // factory through a local binding. Resolve declarations in their outer scope.
      const id = child.isFunctionDeclaration()
        ? child.node.id
        : path.isVariableDeclarator() && path.node.init === child.node
          ? path.node.id
          : null;
      if (id) {
        if (!t.isIdentifier(id)) return true;
        const binding = path.scope.getBinding(id.name);
        if (!binding?.constant) return true;
        for (const ref of binding.referencePaths) pending.push(ref);
        break;
      }
      if (path.isArrayExpression()) {
        const indexed = selectsOnlyEntry(path, child.node);
        for (const sibling of path.node.elements) {
          if (!sibling || sibling === child.node) continue;
          if (indexed) unused.add(sibling);
          else if (maySupplyLabel(sibling)) return true;
        }
      }
      if (path.isOptionalCallExpression()) return true;
      if (!path.isCallExpression()) continue;
      const [first, second] = path.node.arguments;
      if (first === child.node && isReactRootRender(path)) break;
      if (second === child.node && callsImport(path, 'react-dom/client', 'hydrateRoot')) break;
      // Wrapping or instantiating a component without props or children
      // adds no label. Keep checking the resulting element's render context.
      if (first === child.node && (child.isFunction() || child.isIdentifier())) {
        if (callsImport(path, 'react', 'memo')) continue;
        if (
          path.node.arguments.length <= 2 &&
          (!second ||
            t.isNullLiteral(second) ||
            (t.isObjectExpression(second) && !second.properties.length)) &&
          callsImport(path, 'react', 'createElement')
        )
          continue;
      }
      return true;
    }
  }
  return false;
}

// The document scan visits explicit JSX and factory IDs separately. A
// Fragment may also receive children whose markup is outside this file.
function opaqueChild(path: NodePath): boolean {
  if (!path.node || path.isLiteral() || path.isJSXElement() || path.isJSXFragment()) return false;
  if (path.isIdentifier()) {
    // Babel resolves stable local bindings and aliases. Leave dynamic and
    // imported values opaque and let the document scan inspect JSX IDs.
    let resolved: NodePath = path.resolve();
    const visited = new Set<t.Node>();
    while (isValueWrapper(resolved.node)) {
      if (visited.has(resolved.node)) return true;
      visited.add(resolved.node);
      resolved = (resolved.get('expression') as NodePath).resolve();
    }
    return !resolved.isJSXElement() && !resolved.isJSXFragment() && !resolved.isLiteral();
  }
  if (isValueWrapper(path.node)) return opaqueChild(path.get('expression') as NodePath);
  if (path.isArrayExpression())
    return path.get('elements').some((child) => !!child.node && opaqueChild(child as NodePath));
  if (path.isConditionalExpression())
    return opaqueChild(path.get('consequent')) || opaqueChild(path.get('alternate'));
  if (path.isLogicalExpression({ operator: '&&' })) return opaqueChild(path.get('right'));
  // Nested factories get their own visit in the document scan.
  if (path.isCallExpression() && callsImport(path, 'react', 'createElement')) return false;
  return true;
}

// Expand only literal argument spreads. Unknown lengths make even the
// boundary between props and children uncertain.
function factoryArguments(call: NodePath<t.CallExpression>): NodePath[] | undefined {
  const args: NodePath[] = [];
  function append(arg: NodePath): boolean {
    if (!arg.isSpreadElement()) {
      args.push(arg);
      return true;
    }
    let value: NodePath = arg.get('argument');
    while (isValueWrapper(value.node)) value = value.get('expression') as NodePath;
    return (
      value.isArrayExpression() &&
      value.get('elements').every((entry) => !!entry.node && append(entry as NodePath))
    );
  }
  return call.get('arguments').every(append) ? args : undefined;
}

// Undefined means absent, null means unknown. Later keys take precedence
// across inline spreads, just as they do on the surrounding object.
function inlineProp(
  props: NodePath | undefined,
  name: string,
  authored?: Set<t.Node>,
): NodePath | null | undefined {
  if (!props) return undefined;
  while (isValueWrapper(props.node)) props = props.get('expression') as NodePath;
  if (props.isNullLiteral()) return undefined;
  if (!props.isObjectExpression()) return null;
  let value: NodePath | null | undefined;
  for (const prop of props.get('properties')) {
    if (prop.isSpreadElement()) {
      const spread = inlineProp(prop.get('argument'), name, authored);
      if (spread === undefined) continue;
      value = spread;
      continue;
    }
    const node = prop.node;
    if (t.isSpreadElement(node)) return null;
    const { key, computed } = node;
    if (computed && !t.isStringLiteral(key)) {
      value = null;
      continue;
    }
    if (!t.isIdentifier(key, { name }) && !t.isStringLiteral(key, { value: name })) continue;
    value = prop.isObjectProperty() ? prop.get('value') : null;
    if (value) authored?.add(value.node);
  }
  return value;
}

// Only plain data is transparent here. Getters, calls and unresolved
// spreads can supply elements even when nested inside another prop.
function isStaticData(node: t.Node): boolean {
  if (isValueWrapper(node)) return isStaticData(node.expression);
  if (t.isUnaryExpression(node) && (node.operator === '-' || node.operator === '+'))
    return t.isNumericLiteral(node.argument);
  if (t.isArrayExpression(node)) return node.elements.every((item) => !item || isStaticData(item));
  if (t.isObjectExpression(node))
    return node.properties.every((prop) => {
      if (t.isSpreadElement(prop)) return isStaticData(prop.argument);
      return (
        t.isObjectProperty(prop) &&
        (!prop.computed || isStaticData(prop.key)) &&
        isStaticData(prop.value)
      );
    });
  return (
    t.isStringLiteral(node) ||
    t.isNumericLiteral(node) ||
    t.isBooleanLiteral(node) ||
    t.isNullLiteral(node) ||
    (t.isTemplateLiteral(node) && node.expressions.length === 0)
  );
}

// Local components may render any prop, not just children. Inspect only
// effective values, so a later explicit property can replace a spread.
function opaqueComponentProps(props: NodePath | undefined): boolean {
  const names = new Set<string>();
  function collect(path: NodePath): boolean {
    while (isValueWrapper(path.node)) path = path.get('expression') as NodePath;
    if (path.isNullLiteral()) return true;
    if (!path.isObjectExpression()) return false;
    for (const prop of path.get('properties')) {
      if (prop.isSpreadElement()) {
        if (!collect(prop.get('argument'))) return false;
      } else if (prop.isObjectProperty()) {
        const { key, computed } = prop.node;
        if (t.isStringLiteral(key)) names.add(key.value);
        else if (!computed && t.isIdentifier(key)) names.add(key.name);
        else return false;
      } else return false;
    }
    return true;
  }
  if (!props) return false;
  if (!collect(props)) return true;
  names.delete('children');
  names.delete('key');
  for (const name of names) {
    const value = inlineProp(props, name);
    // A const binding does not freeze its properties. Only exempt data
    // written directly in the prop, never an object's earlier initializer.
    if (!value || (opaqueChild(value) && !isStaticData(value.node))) return true;
  }
  return false;
}

function factoryMayProvideId(
  call: NodePath<t.CallExpression>,
  ids: Set<string>,
  unused: Set<t.Node>,
) {
  if (!callsImport(call, 'react', 'createElement')) return false;
  const args = factoryArguments(call);
  if (!args) return true;
  // A spread may obscure the effective prop, but positional children
  // replace every authored children value, including those before the spread.
  const authored = new Set<t.Node>();
  const children = inlineProp(args[1], 'children', authored);
  if (args.length > 2) {
    if (args.slice(2).some(opaqueChild)) return true;
  } else {
    if (children === null || (children && opaqueChild(children))) return true;
    if (children) authored.delete(children.node);
  }
  for (const value of authored) unused.add(value);
  // A component from another module may render an ID without receiving
  // it as a prop. Follow local aliases and namespace member accesses.
  let type: NodePath | undefined = args[0];
  const seen = new Set<t.Node>();
  while (type && !seen.has(type.node)) {
    seen.add(type.node);
    // Fragments have no host element. The visitor still checks their children.
    if (isImportedValue(type, 'react', 'Fragment')) return false;
    if (isValueWrapper(type.node)) {
      type = type.get('expression') as NodePath;
    } else if (type.isMemberExpression()) {
      type = type.get('object');
    } else if (type.isIdentifier()) {
      const binding = type.scope.getBinding(type.node.name);
      if (binding?.kind === 'module') return true;
      if (!binding?.constant || !binding.path.isVariableDeclarator()) break;
      const init: NodePath<t.Expression | null> = binding.path.get('init');
      if (!init.isExpression()) break;
      type = init;
    } else break;
  }
  if (!type?.isStringLiteral() && opaqueComponentProps(args[1])) return true;
  const html = inlineProp(args[1], 'dangerouslySetInnerHTML');
  if (html === null) return true;
  if (html && !html.isNullLiteral()) {
    const content = inlineProp(html, '__html');
    if (!content || !(content.isNullLiteral() || content.isStringLiteral({ value: '' })))
      return true;
  }
  const idProp = inlineProp(args[1], 'id');
  if (idProp === null) return true;
  let id = idProp?.node;
  if (!id) return false;
  while (isValueWrapper(id)) id = id.expression;
  return !t.isStringLiteral(id) || ids.has(id.value);
}

function hasFormName(form: NodePath<t.JSXElement>) {
  return form.node.openingElement.attributes.some((attr) => {
    if (
      !t.isJSXAttribute(attr) ||
      !t.isJSXIdentifier(attr.name) ||
      !['aria-label', 'aria-labelledby', 'title'].includes(attr.name.name)
    )
      return false;
    const value = literalAttribute(attr)?.trim();
    if (value === undefined) return true;
    if (!value || attr.name.name !== 'aria-labelledby') return !!value;

    const unused = new Set<t.Node>();
    if (hasPossibleLabelSibling(form, unused)) return true;

    // IDs are document-wide. Only treat a reference as missing when the
    // source is static enough to rule out a label in another JSX subtree.
    const ids = new Set(value.split(/\s+/));
    let possible = false;
    form.scope.getProgramParent().path.traverse({
      enter(path: NodePath) {
        const node = path.node;
        // A discarded element still evaluates its props and children. Pass
        // the unused flag through element construction, but never through
        // arbitrary calls: their arguments may mount an independent root.
        if (unused.has(node)) {
          if (t.isJSXElement(node)) unused.add(node.openingElement);
          if (t.isJSXElement(node) || t.isJSXFragment(node))
            for (const child of node.children) unused.add(child);
          if (t.isJSXOpeningElement(node)) for (const attr of node.attributes) unused.add(attr);
          if (t.isJSXSpreadAttribute(node) || t.isSpreadElement(node)) unused.add(node.argument);
          if (t.isJSXAttribute(node) && node.value) unused.add(node.value);
          if (t.isJSXExpressionContainer(node) || isValueWrapper(node)) unused.add(node.expression);
          if (path.isCallExpression() && callsImport(path, 'react', 'createElement'))
            for (const arg of path.node.arguments) unused.add(arg);
          if (t.isObjectExpression(node))
            for (const prop of node.properties)
              if (t.isObjectProperty(prop)) unused.add(prop.value);
              else if (t.isSpreadElement(prop)) unused.add(prop.argument);
          if (t.isArrayExpression(node))
            for (const entry of node.elements) if (entry) unused.add(entry);
          if (t.isConditionalExpression(node)) {
            unused.add(node.consequent);
            unused.add(node.alternate);
          }
          if (t.isLogicalExpression(node)) unused.add(node.right);
          return;
        }
        if (path.isCallExpression()) possible = factoryMayProvideId(path, ids, unused);
        else if (t.isJSXAttribute(node) && t.isJSXIdentifier(node.name, { name: 'id' })) {
          const id = literalAttribute(node);
          possible = id === undefined || ids.has(id);
        } else if (t.isJSXOpeningElement(node)) {
          possible = !t.isJSXIdentifier(node.name) || !/^[a-z]/.test(node.name.name);
        } else if (t.isJSXElement(node) || t.isJSXFragment(node)) {
          possible = node.children.some(
            (child) =>
              t.isJSXExpressionContainer(child) &&
              !t.isJSXEmptyExpression(child.expression) &&
              !t.isLiteral(child.expression),
          );
        } else if (t.isJSXAttribute(node) && t.isJSXIdentifier(node.name)) {
          possible = ['children', 'dangerouslySetInnerHTML'].includes(node.name.name);
        } else {
          possible = t.isJSXSpreadAttribute(node) || t.isJSXSpreadChild(node);
        }
        if (possible) path.stop();
      },
    });
    return possible;
  });
}

export interface StructuralChange {
  type: string;
  source?: string;
  sources?: string[];
  parentId?: string;
  siblingId?: string;
  position?: 'before' | 'after';
  newIndex?: number;
  action?: string;
  elementType?: string;
  svg?: SvgDraft;
  needsPaint?: boolean;
  resetFillOpacity?: boolean;
  transparentColor?: boolean;
  markup?: string;
  embed?: boolean;
  src?: string;
  alt?: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  /** The insert point inside the container, used when the container can become the containing block. */
  parentX?: number;
  parentY?: number;
  detached?: boolean;
  workspaceId?: string;
  direction?: 'row' | 'column';
  /** The HTML element name for a frame insertion or `retag`. */
  tag?: string;
  flow?: { position?: boolean; translate?: boolean };
  styleTarget?: StructureStyleTarget;
}

export type StructureStyleWriter = (node: t.JSXElement, styles: Record<string, string>) => void;

export const structuralKinds = new Set([
  'delete',
  'duplicate',
  'paste',
  'insert',
  'svg-shape',
  'clipboard-markup',
  'image',
  'group',
  'auto-layout',
  'ungroup',
  'remove-auto-layout',
  'reorder',
  'reorder-sibling',
  'reparent',
  'arrange',
  'detach',
  'attach',
  'workspace-position',
  'retag',
]);

const flowContainers = new Set([
  'article',
  'aside',
  'body',
  'dd',
  'div',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'header',
  'li',
  'main',
  'nav',
  'section',
  'td',
  'th',
]);

const textElements = new Set(textTags);
const retaggableElements = new Set([...sectioningTags, ...textTags]);
const inlineTags = new Set([
  ...textTags.filter((tag) => !/^(p|h\d)$/.test(tag)),
  'a',
  'b',
  'i',
  'u',
  's',
  'code',
  'kbd',
  'mark',
  'abbr',
  'cite',
  'q',
  'sub',
  'sup',
  'time',
  'br',
  'wbr',
  'img',
  'svg',
  'data',
  'var',
  'samp',
  'bdi',
  'bdo',
  'label',
]);
const restrictedParents = new Set([
  'ol',
  'ul',
  'menu',
  'dl',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'colgroup',
  'select',
  'optgroup',
  'option',
  'picture',
  'svg',
  'math',
]);

const workspaceAttributes = ['data-gl-workspace-id', 'data-gl-workspace-x', 'data-gl-workspace-y'];
const autoLayoutMarker = 'data-gl-auto-layout';

function isAutoLayoutWrapper(node: t.JSXElement): boolean {
  const { name, attributes } = node.openingElement;
  if (!t.isJSXIdentifier(name, { name: 'div' })) return false;
  let marked = false;
  let className = false;
  let styles: Map<string, string | number> | undefined;
  for (const attribute of attributes) {
    if (!t.isJSXAttribute(attribute)) return false;
    if (
      t.isJSXIdentifier(attribute.name, { name: autoLayoutMarker }) &&
      !marked &&
      t.isStringLiteral(attribute.value, { value: '' })
    ) {
      marked = true;
      continue;
    }
    if (t.isJSXIdentifier(attribute.name, { name: 'className' }) && !className) {
      className = true;
      continue;
    }
    if (
      !t.isJSXIdentifier(attribute.name, { name: 'style' }) ||
      styles ||
      !t.isJSXExpressionContainer(attribute.value) ||
      !t.isObjectExpression(attribute.value.expression)
    )
      return false;
    styles = new Map();
    for (const property of attribute.value.expression.properties) {
      if (
        !t.isObjectProperty(property) ||
        property.computed ||
        (!t.isIdentifier(property.key) && !t.isStringLiteral(property.key)) ||
        (!t.isStringLiteral(property.value) && !t.isNumericLiteral(property.value))
      )
        return false;
      const name = t.isIdentifier(property.key) ? property.key.name : property.key.value;
      if (styles.has(name)) return false;
      styles.set(name, property.value.value);
    }
  }
  return (
    marked ||
    (!className &&
      styles?.get('display') === 'flex' &&
      ['row', 'column', 'row-reverse', 'column-reverse'].includes(
        String(styles.get('flexDirection')),
      ))
  );
}

export function workspaceAttribute(node: t.JSXElement, name: string): string | undefined {
  const attribute = node.openingElement.attributes.find(
    (item) => t.isJSXAttribute(item) && t.isJSXIdentifier(item.name, { name }),
  );
  return t.isJSXAttribute(attribute) && t.isStringLiteral(attribute.value)
    ? attribute.value.value
    : undefined;
}

export function dormantElement(child: t.Node): t.JSXElement | null {
  return t.isJSXExpressionContainer(child) &&
    t.isLogicalExpression(child.expression, { operator: '&&' }) &&
    t.isBooleanLiteral(child.expression.left, { value: false }) &&
    t.isJSXElement(child.expression.right) &&
    workspaceAttribute(child.expression.right, workspaceAttributes[0])
    ? child.expression.right
    : null;
}

/** Structural edits deliberately require direct JSX children, never inferred runtime instances. */
export function mutateStructure(
  ast: any,
  target: t.JSXElement,
  change: StructuralChange,
  resolve: (source: string) => t.JSXElement,
  writeStyles?: StructureStyleWriter,
  refuseInline?: () => never,
): void {
  function slotOf(node: t.JSXElement) {
    let result:
      | { parent: t.JSXElement | t.JSXFragment; child: t.JSXElement | t.JSXExpressionContainer }
      | undefined;
    t.traverseFast(ast, (item) => {
      if (!t.isJSXElement(item) && !t.isJSXFragment(item)) return;
      for (const child of item.children) {
        if (child === node || dormantElement(child) === node)
          result = { parent: item, child: child as t.JSXElement | t.JSXExpressionContainer };
      }
    });
    if (!result)
      throw new Error(
        'UNSUPPORTED_OPERATION: Select a direct JSX child; roots and repeated expression instances cannot be changed structurally.',
      );
    return result;
  }
  function parentOf(node: t.JSXElement): t.JSXElement | t.JSXFragment {
    return slotOf(node).parent;
  }
  function sameScope(first: t.JSXElement, second: t.JSXElement): boolean {
    let a: unknown, b: unknown;
    traverse(ast, {
      JSXElement(p: any) {
        if (p.node === first) a = p.scope;
        if (p.node === second) b = p.scope;
      },
    });
    return !!a && a === b;
  }
  function coordinates(required = false) {
    if (
      (change.x === undefined) !== (change.y === undefined) ||
      (required && change.x === undefined)
    ) {
      throw new Error('INVALID_OPERATION: Both canvas coordinates are required.');
    }
    for (const value of [change.x, change.y]) {
      if (
        value !== undefined &&
        (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1000000)
      ) {
        throw new Error('INVALID_OPERATION: Invalid canvas coordinates.');
      }
    }
  }
  function setWorkspace(node: t.JSXElement) {
    coordinates(true);
    const id = change.workspaceId || workspaceAttribute(node, workspaceAttributes[0]);
    if (!id || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))
      throw new Error('INVALID_OPERATION: A stable workspace ID is required.');
    t.traverseFast(ast, (item) => {
      if (
        t.isJSXElement(item) &&
        item !== node &&
        workspaceAttribute(item, workspaceAttributes[0]) === id
      ) {
        throw new Error('INVALID_OPERATION: The workspace ID already exists.');
      }
    });
    node.openingElement.attributes = node.openingElement.attributes.filter(
      (item) =>
        !t.isJSXAttribute(item) ||
        !t.isJSXIdentifier(item.name) ||
        !workspaceAttributes.includes(item.name.name),
    );
    [id, String(change.x), String(change.y)].forEach((value, index) =>
      node.openingElement.attributes.push(
        t.jsxAttribute(t.jsxIdentifier(workspaceAttributes[index]), t.stringLiteral(value)),
      ),
    );
  }
  function place(node: t.JSXElement, initial?: Record<string, string>) {
    coordinates();
    if (writeStyles) {
      const position =
        change.x === undefined
          ? {}
          : { position: 'absolute', left: `${change.x}px`, top: `${change.y}px` };
      if (initial || change.x !== undefined)
        writeStyles(node, { ...initial, ...position } as Record<string, string>);
      return;
    }
    if (change.x === undefined) return;
    const attributes = node.openingElement.attributes;
    const style = attributes.filter(
      (item) => t.isJSXAttribute(item) && t.isJSXIdentifier(item.name, { name: 'style' }),
    );
    if (style.length > 1 || attributes.some(t.isJSXSpreadAttribute))
      throw new Error('UNSUPPORTED_OPERATION: Positioning requires unambiguous style props.');
    const properties = Object.entries({
      position: 'absolute',
      left: `${change.x}px`,
      top: `${change.y}px`,
    }).map(([key, value]) => t.objectProperty(t.identifier(key), t.stringLiteral(value)));
    if (!style.length)
      attributes.push(
        t.jsxAttribute(
          t.jsxIdentifier('style'),
          t.jsxExpressionContainer(t.objectExpression(properties)),
        ),
      );
    else {
      const attribute = style[0] as t.JSXAttribute;
      if (
        !t.isJSXExpressionContainer(attribute.value) ||
        !t.isObjectExpression(attribute.value.expression)
      ) {
        throw new Error('UNSUPPORTED_OPERATION: Positioning requires an authored style object.');
      }
      const object = attribute.value.expression;
      // Preserve unrelated expressions and spreads, but put explicit placement last.
      object.properties = object.properties.filter(
        (item) =>
          !(
            t.isObjectProperty(item) &&
            !item.computed &&
            (t.isIdentifier(item.key) || t.isStringLiteral(item.key)) &&
            ['position', 'left', 'top'].includes(
              t.isIdentifier(item.key) ? item.key.name : item.key.value,
            )
          ),
      );
      object.properties.push(...properties);
    }
  }
  /** Rename an HTML element when its children and its parent allow the new element. */
  function retag(node: t.JSXElement, tag: string | undefined) {
    const name = node.openingElement.name;
    if (!t.isJSXIdentifier(name) || !retaggableElements.has(name.name)) {
      throw new Error('UNSUPPORTED_OPERATION: Only layout and text elements can change their tag.');
    }
    if (!tag || !retaggableElements.has(tag))
      throw new Error('INVALID_OPERATION: Choose a supported tag.');
    if (tag === name.name) return;
    const narrowsContent = textElements.has(tag) && !textElements.has(name.name);
    if (
      narrowsContent &&
      node.openingElement.attributes.some(
        (attribute) =>
          t.isJSXSpreadAttribute(attribute) ||
          (t.isJSXAttribute(attribute) &&
            t.isJSXIdentifier(attribute.name) &&
            ['children', 'dangerouslySetInnerHTML'].includes(attribute.name.name)),
      )
    ) {
      throw new Error(
        'UNSUPPORTED_OPERATION: This layer’s children are controlled by props or a spread.',
      );
    }
    const textOnly = textElements.has(tag);
    const landmark = tag === 'header' || tag === 'footer';
    traverse(ast, {
      JSXElement(path: NodePath<t.JSXElement>) {
        if (path.node !== node) return;
        let direct = true;
        for (let parent: NodePath | null = path.parentPath; parent; parent = parent.parentPath) {
          if (parent.isJSXAttribute() || parent.isJSXSpreadAttribute()) break;
          if (!parent.isJSXElement()) continue;
          const parentName = parent.node.openingElement.name;
          if (!t.isJSXIdentifier(parentName) || /^[A-Z]/.test(parentName.name)) break;
          const parentNeedsPhrasing =
            textElements.has(parentName.name) ||
            (inlineTags.has(parentName.name) && parentName.name !== 'a');
          if (
            (direct && restrictedParents.has(parentName.name)) ||
            (!inlineTags.has(tag) && parentNeedsPhrasing) ||
            forbiddenFrameAncestor(tag, parentName.name)
          ) {
            throw new Error(
              `UNSUPPORTED_OPERATION: <${tag}> cannot go inside <${parentName.name}>.`,
            );
          }
          direct = false;
        }
        if (textOnly || landmark || name.name === 'figure')
          path.traverse({
            JSXOpeningElement(opening) {
              opening.skip();
            },
            JSXElement(child) {
              const childName = child.node.openingElement.name;
              if (
                landmark &&
                t.isJSXIdentifier(childName) &&
                ['header', 'footer', 'main'].includes(childName.name)
              ) {
                throw new Error(
                  `UNSUPPORTED_OPERATION: <${tag}> cannot contain <${childName.name}>.`,
                );
              }
              if (name.name === 'figure' && t.isJSXIdentifier(childName, { name: 'figcaption' })) {
                throw new Error(
                  'UNSUPPORTED_OPERATION: Keep the <figure> tag to preserve its caption.',
                );
              }
              if (!textOnly) return;
              if (t.isJSXIdentifier(childName) && inlineTags.has(childName.name)) {
                if (childName.name === 'svg') child.skip();
                return;
              }
              const found = !t.isJSXIdentifier(childName)
                ? 'a component'
                : /^[A-Z]/.test(childName.name)
                  ? `the component <${childName.name}>`
                  : `<${childName.name}>`;
              throw new Error(
                `UNSUPPORTED_OPERATION: <${tag}> holds only text and inline elements, and this layer contains ${found}.`,
              );
            },
            JSXExpressionContainer({ node: { expression } }) {
              if (
                !narrowsContent ||
                t.isJSXEmptyExpression(expression) ||
                t.isStringLiteral(expression) ||
                t.isNumericLiteral(expression) ||
                t.isBooleanLiteral(expression) ||
                t.isNullLiteral(expression) ||
                t.isTemplateLiteral(expression) ||
                t.isJSXElement(expression) ||
                t.isJSXFragment(expression)
              )
                return;
              throw new Error(
                `UNSUPPORTED_OPERATION: Tenaoshi cannot verify that the dynamic content fits inside <${tag}>.`,
              );
            },
          });
        path.stop();
      },
    });
    node.openingElement.name = t.jsxIdentifier(tag);
    if (node.closingElement) node.closingElement.name = t.jsxIdentifier(tag);
  }
  /**
   * Make a static container the containing block of what is drawn in it, so the new layer moves with it.
   * If the existing position cannot be verified, the caller keeps its original offsets.
   */
  function containingBlock(parent: t.JSXElement): boolean {
    for (const value of [change.parentX, change.parentY]) {
      if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1000000) {
        throw new Error('INVALID_OPERATION: Invalid canvas coordinates.');
      }
    }
    const attributes = parent.openingElement.attributes;
    if (attributes.some((item) => t.isJSXSpreadAttribute(item))) return false;
    const styles = attributes.filter(
      (item) => t.isJSXAttribute(item) && t.isJSXIdentifier(item.name, { name: 'style' }),
    ) as t.JSXAttribute[];
    if (styles.length > 1) return false;
    const relative = () => t.objectProperty(t.identifier('position'), t.stringLiteral('relative'));
    if (!styles.length) {
      if (writeStyles) {
        writeStyles(parent, { position: 'relative' });
        return true;
      }
      attributes.push(
        t.jsxAttribute(
          t.jsxIdentifier('style'),
          t.jsxExpressionContainer(t.objectExpression([relative()])),
        ),
      );
      return true;
    }
    const value = styles[0].value;
    if (!t.isJSXExpressionContainer(value) || !t.isObjectExpression(value.expression)) return false;
    const object = value.expression;
    if (object.properties.some((item) => !t.isObjectProperty(item) || item.computed)) return false;
    const position = (object.properties as t.ObjectProperty[]).filter(
      (item) =>
        (t.isIdentifier(item.key)
          ? item.key.name
          : t.isStringLiteral(item.key)
            ? item.key.value
            : '') === 'position',
    );
    if (
      position.length > 1 ||
      (position[0] && !t.isStringLiteral(position[0].value, { value: 'static' }))
    )
      return false;
    if (writeStyles) {
      writeStyles(parent, { position: 'relative' });
      if (position[0]) {
        object.properties = object.properties.filter((item) => item !== position[0]);
        if (!object.properties.length) attributes.splice(attributes.indexOf(styles[0]), 1);
      }
      return true;
    }
    if (position[0]) position[0].value = t.stringLiteral('relative');
    else object.properties.push(relative());
    return true;
  }
  function checkPlacement(parent: t.JSXElement, child: string | t.JSXElement) {
    const name = typeof child === 'string' ? child : child.openingElement.name;
    const tag = typeof name === 'string' ? name : t.isJSXIdentifier(name) ? name.name : '';
    const frame =
      sectioningTags.includes(tag) ||
      (change.type === 'clipboard-markup' && /^(p|h[1-6])$/.test(tag));
    const descendants = new Set([tag]);
    if (typeof child !== 'string') {
      function collect(node: t.Node): void | typeof t.traverseFast.skip {
        if (t.isJSXOpeningElement(node)) return t.traverseFast.skip;
        if (!t.isJSXElement(node)) return;
        const { name, attributes } = node.openingElement;
        if (!t.isJSXIdentifier(name)) return;
        descendants.add(name.name);
        // Babel drops formatting whitespace and JSX comments before overriding props.
        if (!/^[a-z]/.test(name.name) || t.react.buildChildren(node).length) return;
        for (const attr of attributes) {
          if (
            t.isJSXAttribute(attr) &&
            t.isJSXIdentifier(attr.name, { name: 'children' }) &&
            attr.value
          )
            t.traverseFast(attr.value, collect);
        }
      }
      t.traverseFast(child, collect);
    }
    traverse(ast, {
      JSXElement(path: NodePath<t.JSXElement>) {
        if (path.node !== parent) return;
        for (let current: NodePath | null = path; current; current = current.parentPath) {
          if (current.isJSXAttribute() || current.isJSXSpreadAttribute()) break;
          if (!current.isJSXElement()) continue;
          const outer = current.node.openingElement.name;
          if (!t.isJSXIdentifier(outer) || /^[A-Z]/.test(outer.name)) break;
          const namedForm = outer.name === 'form' && hasFormName(current);
          const forbidden = [...descendants].find((inner) =>
            forbiddenFrameAncestor(inner, outer.name, namedForm),
          );
          const phrasing =
            textElements.has(outer.name) ||
            (inlineTags.has(outer.name) && outer.name !== 'a') ||
            outer.name === 'button' ||
            (change.type === 'clipboard-markup' &&
              ['label', 'pre', 'summary', 'legend'].includes(outer.name));
          if (
            forbidden ||
            (frame && phrasing) ||
            (current === path &&
              (frame || typeof child === 'string') &&
              restrictedParents.has(outer.name))
          )
            throw new Error(
              `UNSUPPORTED_OPERATION: <${forbidden ?? tag}> cannot go inside <${outer.name}>.`,
            );
        }
        path.stop();
      },
    });
  }

  function appendIndex(parent: t.JSXElement | t.JSXFragment) {
    if (
      t.isJSXElement(parent) &&
      t.isJSXIdentifier(parent.openingElement.name, { name: 'figure' })
    ) {
      const child = parent.children
        .filter(
          (node) =>
            !(t.isJSXText(node) && !node.value.trim()) &&
            !(
              t.isJSXExpressionContainer(node) &&
              (t.isJSXEmptyExpression(node.expression) ||
                t.isNullLiteral(node.expression) ||
                t.isBooleanLiteral(node.expression) ||
                t.isStringLiteral(node.expression, { value: '' }))
            ),
        )
        .at(-1);
      if (
        t.isJSXElement(child) &&
        t.isJSXIdentifier(child.openingElement.name, { name: 'figcaption' })
      )
        return parent.children.indexOf(child);
    }
    return parent.children.length;
  }

  function openParent(parent: t.JSXElement, child: string | t.JSXElement) {
    const tag = parent.openingElement.name;
    if (
      !t.isJSXIdentifier(tag) ||
      /^[A-Z]/.test(tag.name) ||
      [
        'img',
        'input',
        'br',
        'hr',
        'meta',
        'link',
        'area',
        'base',
        'embed',
        'param',
        'source',
        'track',
        'wbr',
      ].includes(tag.name)
    ) {
      throw new Error(
        'UNSUPPORTED_OPERATION: Choose an authored HTML container as the destination.',
      );
    }
    if (
      parent.openingElement.attributes.some(
        (attribute) =>
          t.isJSXSpreadAttribute(attribute) ||
          (t.isJSXAttribute(attribute) &&
            t.isJSXIdentifier(attribute.name) &&
            ['children', 'dangerouslySetInnerHTML'].includes(attribute.name.name)),
      )
    ) {
      throw new Error(
        'UNSUPPORTED_OPERATION: Destination children are controlled by props or a spread.',
      );
    }
    checkPlacement(parent, child);
    parent.openingElement.selfClosing = false;
    parent.closingElement ||= t.jsxClosingElement(t.cloneNode(tag));
  }
  function cloneStatic(node: t.JSXElement, acrossScope = false, copying = true): t.JSXElement {
    function staticExpression(expression: t.Node): boolean {
      if (
        t.isStringLiteral(expression) ||
        t.isNumericLiteral(expression) ||
        t.isBooleanLiteral(expression) ||
        t.isNullLiteral(expression)
      )
        return true;
      if (t.isUnaryExpression(expression) && ['+', '-'].includes(expression.operator))
        return t.isNumericLiteral(expression.argument);
      if (t.isArrayExpression(expression))
        return expression.elements.every((item) => item === null || staticExpression(item));
      return (
        t.isObjectExpression(expression) &&
        expression.properties.every(
          (item) =>
            t.isObjectProperty(item) &&
            !item.computed &&
            !item.shorthand &&
            (t.isIdentifier(item.key) ||
              t.isStringLiteral(item.key) ||
              t.isNumericLiteral(item.key)) &&
            staticExpression(item.value),
        )
      );
    }
    t.traverseFast(node, (item) => {
      if (copying && t.isJSXAttribute(item) && t.isJSXIdentifier(item.name, { name: 'style' }))
        refuseInline?.();
      if (
        acrossScope &&
        t.isJSXOpeningElement(item) &&
        (!t.isJSXIdentifier(item.name) || /^[A-Z]/.test(item.name.name))
      ) {
        throw new Error(
          'UNSUPPORTED_OPERATION: Moving component references needs verified lexical bindings.',
        );
      }
      if (
        t.isJSXSpreadAttribute(item) ||
        t.isJSXSpreadChild(item) ||
        (t.isJSXAttribute(item) &&
          t.isJSXIdentifier(item.name) &&
          ['id', 'key', 'ref', 'data-source', ...workspaceAttributes].includes(item.name.name)) ||
        (t.isJSXExpressionContainer(item) && !staticExpression(item.expression))
      ) {
        throw new Error(
          'UNSUPPORTED_OPERATION: Copying dynamic bindings or identity attributes needs an explicit authored boundary.',
        );
      }
    });
    return cloneJsxElement(node);
  }
  if (change.type === 'svg-shape') {
    const draft = change.svg;
    if (!draft) throw Error('INVALID_OPERATION: Missing SVG geometry.');
    const geometry = svgGeometry(draft);
    const { name, attributes } = target.openingElement;
    const insert = t.isJSXIdentifier(name, { name: 'svg' });
    if (!insert && !t.isJSXIdentifier(name, { name: draft.tool }))
      throw Error('INVALID_TARGET: Select the matching SVG shape.');
    const output = insert ? [] : attributes;
    for (const attr of attributes) {
      if (t.isJSXSpreadAttribute(attr))
        throw Error('UNSUPPORTED_OPERATION: Cannot edit spread SVG props.');
      if (!t.isJSXIdentifier(attr.name)) continue;
      const key = attr.name.name;
      if (insert && ['children', 'dangerouslySetInnerHTML'].includes(key))
        throw Error('UNSUPPORTED_OPERATION: SVG children are controlled by props.');
      if (insert || !Object.hasOwn(geometry, key)) continue;
      const value = t.isJSXExpressionContainer(attr.value) ? attr.value.expression : attr.value;
      if (
        !t.isNumericLiteral(value) &&
        !t.isStringLiteral(value) &&
        !(t.isUnaryExpression(value, { operator: '-' }) && t.isNumericLiteral(value.argument))
      )
        throw Error('UNSUPPORTED_OPERATION: Cannot replace dynamic SVG geometry.');
      attr.value = t.stringLiteral(geometry[key]);
    }
    if (insert) {
      if (draft.tool === 'line' || draft.tool === 'path')
        Object.assign(geometry, { fill: 'none', stroke: 'currentColor' });
      else {
        // Prefer the rendered cascade. Source-only callers can inspect literal presentation attributes.
        const paint = (key: string) => {
          const attr = attributes.find(
            (a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: key }),
          );
          return t.isJSXAttribute(attr) ? literalAttribute(attr)?.trim().toLowerCase() : undefined;
        };
        if (
          change.needsPaint ??
          (paint('fill') === 'none' && (paint('stroke') ?? 'none') === 'none')
        ) {
          geometry.fill = change.transparentColor ? 'black' : 'currentColor';
          if (change.resetFillOpacity) geometry.fillOpacity = '1';
        }
      }
    }
    for (const [key, value] of Object.entries(geometry)) {
      if (!output.some((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: key })))
        output.push(t.jsxAttribute(t.jsxIdentifier(key), t.stringLiteral(value)));
    }
    if (insert) {
      target.openingElement.selfClosing = false;
      target.closingElement ||= t.jsxClosingElement(t.jsxIdentifier('svg'));
      target.children.push(
        t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier(draft.tool), output, true), null, []),
      );
    }
    return;
  }
  if (change.type === 'clipboard-markup') {
    const name = target.openingElement.name;
    if (!t.isJSXIdentifier(name) || !canContainImage(name.name))
      throw Error('UNSUPPORTED_OPERATION: Choose an HTML container.');
    function jsx(node: ClipboardNode): t.JSXElement {
      const tag = t.jsxIdentifier(node.tag);
      const attrs = node.attributes.map(([key, value]) =>
        t.jsxAttribute(t.jsxIdentifier(key), t.jsxExpressionContainer(t.stringLiteral(value))),
      );
      const children = node.children.map((child) =>
        typeof child === 'string' ? t.jsxExpressionContainer(t.stringLiteral(child)) : jsx(child),
      );
      return t.jsxElement(
        t.jsxOpeningElement(tag, attrs, !children.length),
        children.length ? t.jsxClosingElement(t.cloneNode(tag)) : null,
        children,
      );
    }
    const child = jsx(clipboardMarkup(change.markup ?? ''));
    openParent(target, child);
    target.children.splice(appendIndex(target), 0, child);
    return;
  }
  if (change.type === 'image') {
    const { src, alt } = change;
    const embedded = /^data:image\/(png|jpeg|gif|webp|avif);base64,[a-zA-Z0-9+/]+={0,2}$/;
    if (
      typeof src !== 'string' ||
      (!/^\/(?!\/)/.test(src) && !(change.embed === true && embedded.test(src)))
    )
      throw new Error('INVALID_TARGET: Choose a public image.');
    const { name, attributes } = target.openingElement;
    if (alt === undefined) {
      const sources = attributes.filter(
        (a): a is t.JSXAttribute =>
          t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'src' }),
      );
      const old = sources[0]?.value;
      let picture = false;
      traverse(ast, {
        JSXElement(path: NodePath<t.JSXElement>) {
          if (path.node === target) {
            picture = !!path.findParent(
              (p) =>
                p.isJSXElement() &&
                t.isJSXIdentifier(p.node.openingElement.name, { name: 'picture' }),
            );
            path.stop();
          }
        },
      });
      if (
        !t.isJSXIdentifier(name, { name: 'img' }) ||
        picture ||
        sources.length !== 1 ||
        !t.isStringLiteral(old) ||
        (!/^\/(?!\/)/.test(old.value) && !embedded.test(old.value)) ||
        attributes.some(
          (a) =>
            t.isJSXSpreadAttribute(a) ||
            (t.isJSXIdentifier(a.name) && a.name.name.toLowerCase() === 'srcset'),
        )
      )
        throw new Error(
          'UNSUPPORTED_OPERATION: Replace a plain img with a literal /path or embedded raster and no spread, srcSet or picture.',
        );
      sources[0].value = t.stringLiteral(src);
      return;
    }
    if (typeof alt !== 'string' || alt.length > 1000)
      throw new Error('INVALID_OPERATION: Supply alternative text or mark the image decorative.');
    if (!t.isJSXIdentifier(name) || !canContainImage(name.name))
      throw new Error('UNSUPPORTED_OPERATION: Choose an HTML container that accepts images.');
    openParent(target, 'img');
    const image = t.jsxElement(
      t.jsxOpeningElement(
        t.jsxIdentifier('img'),
        [
          t.jsxAttribute(t.jsxIdentifier('src'), t.stringLiteral(src)),
          t.jsxAttribute(t.jsxIdentifier('alt'), t.jsxExpressionContainer(t.stringLiteral(alt))),
        ],
        true,
      ),
      null,
      [],
    );
    target.children.splice(appendIndex(target), 0, image);
    return;
  }
  if (change.type === 'insert') {
    if (!['rectangle', 'ellipse', 'frame', 'text'].includes(change.elementType || ''))
      throw new Error('UNSUPPORTED_OPERATION: Unknown inserted element type.');
    const text = change.elementType === 'text';
    if (
      change.tag !== undefined &&
      (change.elementType !== 'frame' || !sectioningTags.includes(change.tag))
    )
      throw new Error('INVALID_OPERATION: Choose a supported frame tag.');
    const tag = text ? 'span' : (change.tag ?? 'div');
    const styles: Record<string, string> = {
      width: `${Math.round(change.width || (text ? 120 : 100))}px`,
      height: `${Math.round(change.height || (text ? 32 : 100))}px`,
      ...(text
        ? { display: 'inline-block' }
        : { backgroundColor: change.elementType === 'frame' ? 'transparent' : '#38bdf8' }),
    };
    for (const size of [change.width, change.height]) {
      if (
        size !== undefined &&
        (typeof size !== 'number' || !Number.isFinite(size) || size <= 0 || size > 10000)
      )
        throw new Error('INVALID_OPERATION: Invalid inserted dimensions.');
    }
    if (change.elementType === 'ellipse') styles.borderRadius = '50%';
    const attributes = !writeStyles
      ? [
          t.jsxAttribute(
            t.jsxIdentifier('style'),
            t.jsxExpressionContainer(
              t.objectExpression(
                Object.entries(styles).map(([key, value]) =>
                  t.objectProperty(t.identifier(key), t.stringLiteral(value)),
                ),
              ),
            ),
          ),
        ]
      : [];
    openParent(target, tag);
    if (
      !change.detached &&
      (change.parentX !== undefined || change.parentY !== undefined) &&
      containingBlock(target)
    ) {
      change = { ...change, x: change.parentX, y: change.parentY };
    }
    const inserted = t.jsxElement(
      t.jsxOpeningElement(t.jsxIdentifier(tag), attributes),
      t.jsxClosingElement(t.jsxIdentifier(tag)),
      text ? [t.jsxText('New text')] : [],
    );
    if (change.detached) {
      writeStyles?.(inserted, styles);
      setWorkspace(inserted);
      target.children.splice(
        appendIndex(target),
        0,
        t.jsxExpressionContainer(t.logicalExpression('&&', t.booleanLiteral(false), inserted)),
      );
    } else {
      place(inserted, styles);
      target.children.splice(appendIndex(target), 0, inserted);
    }
    return;
  }
  if (change.type === 'retag') {
    retag(target, change.tag);
    return;
  }
  if (change.type === 'paste') {
    if (!change.source) throw new Error('INVALID_OPERATION: Paste needs a copied source.');
    const copy = cloneStatic(resolve(change.source), true);
    openParent(target, copy);
    target.children.splice(appendIndex(target), 0, copy);
    return;
  }
  const { parent, child } = slotOf(target);
  const index = parent.children.indexOf(child);
  if ((change.type === 'delete' || change.type === 'duplicate') && change.sources) {
    const nodes = change.sources.map(resolve);
    const remaining = new Set<t.Node>(nodes);
    const indices: number[] = [];
    if (nodes.length >= 2 && remaining.has(target) && remaining.size === nodes.length) {
      for (const [position, node] of parent.children.entries()) {
        if (remaining.delete(node)) indices.push(position);
        if (!remaining.size) break;
      }
    }
    if (indices.length !== nodes.length || nodes.length < 2) {
      throw new Error(
        'INVALID_TARGET: Select distinct direct JSX siblings including the primary layer.',
      );
    }
    // Resolve before editing and work backwards so gaps and unselected siblings stay in place.
    for (const position of indices.reverse()) {
      if (change.type === 'delete') parent.children.splice(position, 1);
      else
        parent.children.splice(
          position + 1,
          0,
          cloneStatic(parent.children[position] as t.JSXElement),
        );
    }
    return;
  }
  if (change.type === 'delete') {
    parent.children.splice(index, 1);
    return;
  }
  if (change.type === 'workspace-position') {
    if (child === target) throw new Error('INVALID_TARGET: Select a detached workspace object.');
    setWorkspace(target);
    return;
  }
  if (change.type === 'detach') {
    if (child !== target) throw new Error('INVALID_TARGET: This object is already detached.');
    setWorkspace(target);
    parent.children.splice(
      index,
      1,
      t.jsxExpressionContainer(t.logicalExpression('&&', t.booleanLiteral(false), target)),
    );
    return;
  }
  if (change.type === 'attach') {
    if (child === target) throw new Error('INVALID_TARGET: Select a detached workspace object.');
    const destination = change.parentId ? resolve(change.parentId) : parent;
    let cycle = destination === target;
    t.traverseFast(target, (item) => {
      if (item === destination) cycle = true;
    });
    if (cycle)
      throw new Error('INVALID_TARGET: An element cannot move into itself or its descendants.');
    if (
      destination !== parent &&
      (!t.isJSXElement(destination) || !sameScope(target, destination))
    ) {
      throw new Error(
        'UNSUPPORTED_OPERATION: Attaching across lexical scopes could change authored bindings.',
      );
    }
    if (t.isJSXElement(destination)) openParent(destination, target);
    place(target);
    target.openingElement.attributes = target.openingElement.attributes.filter(
      (item) =>
        !t.isJSXAttribute(item) ||
        !t.isJSXIdentifier(item.name) ||
        !workspaceAttributes.includes(item.name.name),
    );
    if (destination === parent) parent.children.splice(index, 1, target);
    else {
      parent.children.splice(index, 1);
      destination.children.splice(appendIndex(destination), 0, target);
    }
    return;
  }
  if (child !== target)
    throw new Error(
      'UNSUPPORTED_OPERATION: Attach the workspace object before changing its structure.',
    );
  if (change.type === 'duplicate') {
    parent.children.splice(index + 1, 0, cloneStatic(target));
    return;
  }
  if (change.type === 'ungroup') {
    if (
      !t.isJSXIdentifier(target.openingElement.name, { name: 'div' }) ||
      target.openingElement.attributes.length
    ) {
      throw new Error(
        'UNSUPPORTED_OPERATION: Ungroup only a plain wrapper without props or styles.',
      );
    }
    parent.children.splice(index, 1, ...target.children);
    return;
  }
  if (change.type === 'remove-auto-layout') {
    if (!isAutoLayoutWrapper(target)) {
      throw new Error(
        'UNSUPPORTED_OPERATION: Remove auto layout only from a wrapper without other attributes or dynamic styles.',
      );
    }
    parent.children.splice(index, 1, ...target.children);
    return;
  }
  if (change.type === 'group' || change.type === 'auto-layout') {
    const auto = change.type === 'auto-layout';
    if (!change.sources || change.sources.length < (auto ? 1 : 2)) {
      throw new Error(
        auto
          ? 'INVALID_OPERATION: Select authored children to wrap.'
          : 'INVALID_OPERATION: Group needs at least two source children.',
      );
    }
    const attributes: t.JSXAttribute[] = [];
    if (auto) {
      const tag = t.isJSXElement(parent) ? parent.openingElement.name : null;
      if (!t.isJSXIdentifier(tag) || !flowContainers.has(tag.name)) {
        throw new Error(
          'UNSUPPORTED_OPERATION: This JSX parent cannot contain an auto-layout wrapper.',
        );
      }
      if (change.direction !== 'row' && change.direction !== 'column') {
        throw new Error('INVALID_OPERATION: Invalid auto-layout direction.');
      }
      const properties = Object.entries({ display: 'flex', flexDirection: change.direction }).map(
        ([key, value]) => t.objectProperty(t.identifier(key), t.stringLiteral(value)),
      );
      if (!writeStyles)
        attributes.push(
          t.jsxAttribute(
            t.jsxIdentifier('style'),
            t.jsxExpressionContainer(t.objectExpression(properties)),
          ),
        );
      attributes.push(t.jsxAttribute(t.jsxIdentifier(autoLayoutMarker), t.stringLiteral('')));
    }
    const nodes = change.sources.map(resolve);
    const selected = new Set<t.Node>(nodes);
    if (!selected.has(target))
      throw new Error('INVALID_TARGET: The group must include the selected target.');
    const positions = new Map<t.Node, number>();
    parent.children.forEach((node, position) => {
      if (selected.has(node)) positions.set(node, position);
    });
    // Only indirect children need slot validation (including dormant workspace elements).
    if (
      selected.size !== nodes.length ||
      nodes.some((node) => !positions.has(node) && parentOf(node) !== parent)
    )
      throw new Error('INVALID_TARGET: Group targets must be distinct siblings.');
    const indices = nodes.map((node) => positions.get(node) ?? -1).sort((a, b) => a - b);
    const first = indices[0],
      last = indices[indices.length - 1];
    const children = parent.children.slice(first, last + 1);
    if (
      children.some((node) => !selected.has(node) && !(t.isJSXText(node) && !node.value.trim()))
    ) {
      throw new Error(
        'UNSUPPORTED_OPERATION: Group only adjacent siblings without interleaved expressions or text.',
      );
    }
    const wrapper = t.jsxElement(
      t.jsxOpeningElement(t.jsxIdentifier('div'), attributes),
      t.jsxClosingElement(t.jsxIdentifier('div')),
      children,
    );
    if (auto) writeStyles?.(wrapper, { display: 'flex', flexDirection: change.direction! });
    parent.children.splice(first, last - first + 1, wrapper);
    return;
  }
  if (change.type === 'arrange') {
    if (!['front', 'back', 'forward', 'backward'].includes(change.action || ''))
      throw new Error('INVALID_OPERATION: Unknown arrange action.');
    const siblings = parent.children.filter(t.isJSXElement);
    const at = siblings.indexOf(target);
    const next =
      change.action === 'front'
        ? siblings.length - 1
        : change.action === 'back'
          ? 0
          : change.action === 'forward'
            ? Math.min(at + 1, siblings.length - 1)
            : Math.max(at - 1, 0);
    if (next === at) return;
    const anchor = siblings[next];
    parent.children.splice(index, 1);
    parent.children.splice(parent.children.indexOf(anchor) + (next > at ? 1 : 0), 0, target);
    return;
  }
  if (change.type === 'reorder-sibling') {
    if (!change.siblingId || (change.position !== 'before' && change.position !== 'after')) {
      throw new Error('INVALID_OPERATION: Choose a position before or after a sibling.');
    }
    const sibling = resolve(change.siblingId);
    const siblingIndex = parent.children.indexOf(sibling);
    if (siblingIndex < 0 || sibling === target) {
      throw new Error('INVALID_TARGET: Drag layers that share the same authored parent.');
    }
    const first = Math.min(index, siblingIndex);
    const last = Math.max(index, siblingIndex);
    const slots = parent.children.slice(first, last + 1);
    if (slots.some((node) => !t.isJSXElement(node) && !(t.isJSXText(node) && !node.value.trim()))) {
      throw new Error(
        'UNSUPPORTED_OPERATION: Interleaved text or expressions must be rearranged in source.',
      );
    }
    const ordered = slots.filter(t.isJSXElement).filter((node) => node !== target);
    ordered.splice(ordered.indexOf(sibling) + (change.position === 'after' ? 1 : 0), 0, target);
    let next = 0;
    parent.children.splice(
      first,
      slots.length,
      ...slots.map((node) => (t.isJSXElement(node) ? ordered[next++] : node)),
    );
    return;
  }
  if (change.type === 'reorder' || change.type === 'reparent') {
    if (!change.parentId) throw new Error('INVALID_TARGET: A destination parent is required.');
    const destination = resolve(change.parentId);
    let cycle = destination === target;
    t.traverseFast(target, (node) => {
      if (node === destination) cycle = true;
    });
    if (cycle)
      throw new Error('INVALID_TARGET: An element cannot move into itself or its descendants.');
    if (destination !== parent && !sameScope(target, destination)) cloneStatic(target, true, false);
    const sibling = change.siblingId ? resolve(change.siblingId) : null;
    if (sibling && (sibling === target || !destination.children.includes(sibling)))
      throw new Error('INVALID_TARGET: The sibling must belong to the destination.');
    if (change.position !== undefined && !['before', 'after'].includes(change.position))
      throw new Error('INVALID_OPERATION: Invalid sibling position.');
    openParent(destination, target);
    parent.children.splice(index, 1);
    let next = appendIndex(destination);
    if (sibling)
      next = destination.children.indexOf(sibling) + (change.position === 'before' ? 0 : 1);
    else if (change.newIndex !== undefined) {
      const children = destination.children.filter(t.isJSXElement);
      if (
        !Number.isInteger(change.newIndex) ||
        change.newIndex < 0 ||
        change.newIndex > children.length
      )
        throw new Error('INVALID_TARGET: Invalid destination index.');
      next =
        change.newIndex === children.length
          ? appendIndex(destination)
          : destination.children.indexOf(children[change.newIndex]);
    }
    destination.children.splice(next, 0, target);
    return;
  }
  throw new Error('UNSUPPORTED_OPERATION: Unknown structural operation.');
}
