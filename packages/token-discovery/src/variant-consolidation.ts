import * as t from '@babel/types';
import { planLocalConsolidation, type Consolidation } from './consolidation.js';
import type { DiscoverySource } from './index.js';

function reject(): never {
  throw Error('Choose local JSX components that differ only in static styles.');
}

type Literal = t.StringLiteral | t.NumericLiteral;

// Slice around literals instead of normalizing the JSX. All remaining text,
// including children, attributes and event handlers, must match.
function read(before: string, stmt: t.Statement, props: string[]) {
  if (
    t.isVariableDeclaration(stmt) &&
    t.isIdentifier(stmt.declarations[0].id) &&
    stmt.declarations[0].id.typeAnnotation
  )
    reject();
  const fn = t.isVariableDeclaration(stmt) ? stmt.declarations[0].init : stmt;
  if (
    (!t.isFunctionDeclaration(fn) && !t.isArrowFunctionExpression(fn)) ||
    fn.async ||
    fn.generator ||
    fn.typeParameters ||
    fn.returnType ||
    fn.params.length > 1
  )
    reject();
  const param = fn.params[0];
  if (param && (!t.isIdentifier(param, { name: 'props' }) || param.optional)) reject();
  const type =
    param && t.isTSTypeAnnotation(param.typeAnnotation)
      ? param.typeAnnotation.typeAnnotation
      : undefined;
  if (
    type &&
    (!t.isTSTypeLiteral(type) ||
      type.members.some((m) => !t.isTSPropertySignature(m) || m.computed))
  )
    reject();
  const annotation = type ? before.slice(type.start!, type.end!) : '';
  const body = fn.body;
  const root = t.isBlockStatement(body)
    ? body.body.length === 1 && t.isReturnStatement(body.body[0]) && !body.directives.length
      ? body.body[0].argument
      : null
    : body;
  if (
    !t.isJSXElement(root) ||
    !t.isJSXIdentifier(root.openingElement.name) ||
    !/^[a-z]/.test(root.openingElement.name.name)
  )
    reject();
  // Non-computed style keys such as {color: 'blue'} do not capture a color prop.
  const keys = new Set<t.Node>();
  t.traverseFast(fn, (node) => {
    if (t.isObjectProperty(node) && !node.computed && !node.shorthand) keys.add(node.key);
    if (keys.has(node)) return;
    if (
      t.isIdentifier(node) &&
      (props.includes(node.name) || /^(arguments|variantValue\d+)$/.test(node.name))
    )
      reject();
    if (t.isThisExpression(node)) reject();
    if (t.isStringLiteral(node) && props.includes(node.value) && node.start! < body.start!)
      reject();
  });
  const values: Literal[] = [];
  const direct = new Set<Literal>();
  const chunks: string[] = [];
  let start = root.start!;
  function add(node: t.Node) {
    if (!t.isStringLiteral(node) && !t.isNumericLiteral(node)) reject();
    if (
      String(node.value).length > 256 ||
      (typeof node.value === 'number' && !Number.isFinite(node.value))
    )
      reject();
    chunks.push(before.slice(start, node.start!));
    values.push(node);
    start = node.end!;
  }
  for (const attr of root.openingElement.attributes) {
    if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name)) continue;
    const value = t.isJSXExpressionContainer(attr.value) ? attr.value.expression : attr.value;
    if (attr.name.name === 'className' && t.isStringLiteral(value)) {
      add(value);
      if (value === attr.value) direct.add(value);
    }
    if (attr.name.name === 'style' && t.isObjectExpression(value)) {
      for (const item of value.properties) {
        if (
          !t.isObjectProperty(item) ||
          item.computed ||
          !t.isIdentifier(item.key) ||
          item.key.name === '__proto__'
        )
          reject();
        add(item.value);
      }
    }
  }
  chunks.push(before.slice(start, root.end!));
  return {
    arrow: t.isArrowFunctionExpression(fn),
    props: !!param,
    annotation,
    chunks,
    values,
    direct,
  };
}

export type VariantAxis = { prop: string; values: [string, string] };

export function planVariantConsolidation(
  sources: Iterable<DiscoverySource>,
  selection: Consolidation,
  axis?: VariantAxis,
) {
  return planVariants(sources, selection, [
    axis ?? { prop: 'variant', values: [selection.left, selection.right] },
  ]);
}

export function planVariants(
  sources: Iterable<DiscoverySource>,
  selection: Consolidation | { file: string; name: string; members: string[] },
  axes: VariantAxis[],
) {
  const { file, name } = selection;
  const members = 'members' in selection ? selection.members : [selection.left, selection.right];
  const props = axes.map((axis) => axis.prop);
  if (new Set(props).size !== props.length || members.length !== 2 ** axes.length) reject();
  for (const { prop, values } of axes) {
    if (
      typeof prop !== 'string' ||
      !/^[a-z][a-zA-Z0-9]{0,63}$/.test(prop) ||
      !t.isValidIdentifier(prop) ||
      [
        'props',
        'arguments',
        'eval',
        'key',
        'ref',
        'style',
        'className',
        'children',
        'constructor',
        'dangerouslySetInnerHTML',
      ].includes(prop) ||
      /^variantValue\d+$/.test(prop) ||
      !Array.isArray(values) ||
      values.length !== 2 ||
      values[0] === values[1] ||
      !values.every((v) => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(v))
    )
      reject();
  }
  // Row-major grids: the final axis varies fastest.
  const stride = (axis: number) => 2 ** (axes.length - 1 - axis);
  const coordinate = (row: number, axis: number) => Math.floor(row / stride(axis)) % 2;
  return planLocalConsolidation(sources, selection, (before, declarations) => {
    const rows = members.map((member) =>
      read(before, declarations.find((d) => d.id.name === member)!.stmt, props),
    );
    const a = rows[0];
    if (
      rows.some(
        (b) =>
          a.arrow !== b.arrow ||
          a.props !== b.props ||
          a.annotation !== b.annotation ||
          JSON.stringify(a.chunks) !== JSON.stringify(b.chunks),
      )
    )
      reject();
    const ts = /\.tsx$/i.test(file);
    if (a.props && ts && !a.annotation) reject();
    const maps: string[] = [];
    const used = new Set<number>();
    let jsx = a.chunks[0];
    for (const [i, node] of a.values.entries()) {
      const column = rows.map((r) => r.values[i].value);
      if (column.every((value) => value === node.value))
        jsx += before.slice(node.start!, node.end!);
      else {
        // A literal must be determined by just one axis across every combination.
        const axis = axes.findIndex((_, j) =>
          column.every((v, k) => v === column[coordinate(k, j) * stride(j)]),
        );
        if (axis < 0) reject();
        used.add(axis);
        const { prop, values } = axes[axis];
        const binding = 'variantValue' + i;
        const entries = values.map(
          (label, k) => JSON.stringify(label) + ': ' + JSON.stringify(column[k * stride(axis)]),
        );
        maps.push(
          '  const ' +
            binding +
            ' = { ' +
            entries.join(', ') +
            ' }' +
            (ts ? ' as const' : '') +
            ';',
        );
        const access = binding + '[' + prop + ']';
        jsx += a.direct.has(node) ? '{' + access + '}' : access;
      }
      jsx += a.chunks[i + 1];
    }
    if (used.size !== axes.length) reject();
    const annotation = a.annotation ? ' & ' + a.annotation : '';
    const fields = axes.map(
      ({ prop, values }) => prop + ': ' + values.map((v) => JSON.stringify(v)).join(' | '),
    );
    const type = ts ? ': { ' + fields.join('; ') + ' }' + annotation : '';
    const param = '{ ' + props.join(', ') + (a.props ? ', ...props' : '') + ' }' + type;
    const head = a.arrow
      ? 'const ' + name + ' = (' + param + ') => '
      : 'function ' + name + '(' + param + ') ';
    return {
      declaration:
        head + '{\n' + maps.join('\n') + '\n  return (' + jsx + ');\n}' + (a.arrow ? ';' : ''),
      opening(element, original) {
        if (
          element.typeArguments ||
          element.attributes.some(
            (attr) =>
              !t.isJSXAttribute(attr) ||
              !t.isJSXIdentifier(attr.name) ||
              props.includes(attr.name.name) ||
              (!a.props && attr.name.name !== 'key'),
          )
        )
          reject();
        const row = members.indexOf(original);
        return (
          name +
          axes
            .map(
              ({ prop, values }, index) => ' ' + prop + '="' + values[coordinate(row, index)] + '"',
            )
            .join('')
        );
      },
    };
  });
}
