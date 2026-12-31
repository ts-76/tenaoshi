import { parse } from '@babel/parser';
import { traverseFast, type Node } from '@babel/types';
import type { Occurrence } from './index.js';
import { scanUtilities, type AddOccurrence } from './tailwind.js';

function literal(node: Node) {
  if (node.type === 'StringLiteral' || node.type === 'NumericLiteral') return node.value;
  if (node.type === 'TemplateLiteral' && !node.expressions.length)
    return node.quasis[0].value.cooked;
}

export function scanJsx(
  file: string,
  code: string,
  add: AddOccurrence,
  component?: (
    site: Pick<Occurrence, 'selector' | 'file' | 'line' | 'column'>,
    signature: string[],
  ) => void,
) {
  if (!/\b(?:className|class|style)\s*=/.test(code)) return;
  const ast = parse(code, { sourceType: 'unambiguous', plugins: ['jsx', 'typescript'] });
  traverseFast(ast, (node) => {
    if (node.type !== 'JSXOpeningElement') return;
    const selector = '<' + code.slice(node.name.start!, node.name.end!).slice(0, 150) + '>';
    const intrinsic = node.name.type === 'JSXIdentifier' && /^[a-z][a-z0-9]*$/.test(node.name.name);
    const simple =
      intrinsic &&
      node.attributes.every((a) => a.type === 'JSXAttribute') &&
      ['class', 'className', 'style'].every(
        (key) =>
          node.attributes.filter((a) => a.type === 'JSXAttribute' && a.name.name === key).length <=
          1,
      );
    const signature: string[] = [];
    let complete = simple;
    for (const attr of node.attributes) {
      if (attr.type !== 'JSXAttribute' || !attr.value || !attr.loc) continue;
      const name = attr.name.name;
      const expr =
        attr.value.type === 'JSXExpressionContainer' ? attr.value.expression : attr.value;
      if (name === 'style' && expr.type === 'ObjectExpression') {
        const unique =
          simple &&
          expr.properties.every(
            (item) =>
              item.type === 'ObjectProperty' && !item.computed && item.key.type === 'Identifier',
          ) &&
          new Set(
            expr.properties.map((item) =>
              item.type === 'ObjectProperty' && item.key.type === 'Identifier'
                ? item.key.name
                : null,
            ),
          ).size === expr.properties.length;
        if (!unique) complete = false;
        for (const item of expr.properties) {
          if (item.type !== 'ObjectProperty' || item.computed || !item.loc) continue;
          const key = item.key.type === 'Identifier' ? item.key.name : literal(item.key);
          const value = literal(item.value);
          if (typeof key !== 'string' || key.length > 128 || value == null) {
            complete = false;
            continue;
          }
          const property = key.startsWith('--')
            ? key
            : key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
          const raw =
            typeof value === 'number' &&
            value !== 0 &&
            !property.startsWith('--') &&
            property !== 'line-height' &&
            property !== 'font-weight'
              ? value + 'px'
              : String(value);
          signature.push(property + '=' + raw);
          const { line, column } = item.loc.start;
          if (
            add(
              { file, line, column: column + 1, selector, property, value: String(value) },
              raw,
              undefined,
              expr.start ?? undefined,
              unique && item.value.start != null && item.value.end != null
                ? { start: item.value.start, end: item.value.end, kind: 'style' }
                : undefined,
            ) === false
          )
            return traverseFast.stop;
        }
      } else if (name === 'className' || name === 'class') {
        const classes = literal(expr);
        if (typeof classes !== 'string') {
          complete = false;
          continue;
        }
        if (classes.trim()) signature.push('class=' + classes.trim().replace(/\s+/g, ' '));
        const { line, column } = attr.loc.start;
        const start =
          simple &&
          expr.start != null &&
          expr.end != null &&
          code.slice(expr.start + 1, expr.end - 1) === classes
            ? expr.start + 1
            : undefined;
        if (
          scanUtilities(classes, { file, line, column: column + 1, selector }, add, start) === false
        )
          return traverseFast.stop;
      } else if (name === 'style') complete = false;
    }
    if (component && complete && node.loc && signature.length) {
      const text = signature.join(' · ');
      if (text.length <= 300) {
        component(
          { file, selector, line: node.loc.start.line, column: node.loc.start.column + 1 },
          signature,
        );
      }
    }
  });
}
