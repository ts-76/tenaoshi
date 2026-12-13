import { parse } from '@babel/parser';
import { traverseFast, type JSXElement } from '@babel/types';
import { z } from 'zod';
export const jsxAction = z.strictObject({
  action: z.literal('jsx'),
  file: z.string().max(2048),
  expectedDigest: z.string().length(64),
  line: z.number().int().positive(),
  column: z.number().int().positive(),
  mode: z.enum(['list', 'park', 'restore', 'move']),
  slot: z.number().int().nonnegative().optional(),
  apply: z.boolean(),
});
function tree(code: string) {
  return parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
}
function tag(el: JSXElement) {
  const name = el.openingElement.name;
  return name.type === 'JSXIdentifier' ? name.name : '';
}
function safe(el: JSXElement) {
  if (
    !['span', 'strong', 'em', 'b', 'i', 'small', 'code', 'br'].includes(tag(el)) ||
    el.openingElement.attributes.some(
      (a) =>
        a.type !== 'JSXAttribute' ||
        a.name.type !== 'JSXIdentifier' ||
        !['className', 'title', 'aria-label'].includes(a.name.name) ||
        a.value?.type !== 'StringLiteral',
    )
  )
    throw Error('Choose static inline HTML with literal classes or labels only.');
  for (const child of el.children) {
    if (child.type === 'JSXElement') safe(child);
    else if (child.type !== 'JSXText') throw Error('JSX expressions may depend on local scope.');
  }
}
function container(el: JSXElement) {
  if (
    !['section', 'div', 'main', 'article', 'p', 'aside', 'header', 'footer'].includes(tag(el)) ||
    !el.closingElement ||
    el.openingElement.attributes.some(
      (a) =>
        a.type !== 'JSXAttribute' ||
        a.name.type !== 'JSXIdentifier' ||
        ['dangerouslySetInnerHTML', 'children'].includes(a.name.name),
    )
  )
    throw Error('Select an explicit HTML container that accepts inline children.');
}
export function transformJsx(code: string, input: z.infer<typeof jsxAction>) {
  const ast = tree(code),
    elements: JSXElement[] = [];
  const slots: { start: number; end: number; line: number; source: string; parent: JSXElement }[] =
    [];
  traverseFast(ast, (n) => {
    if (n.type !== 'JSXElement') return;
    elements.push(n);
    for (const child of n.children) {
      if (child.type !== 'JSXExpressionContainer' || child.expression.type !== 'JSXEmptyExpression')
        continue;
      const match = /^\{\/\* tenaoshi-park ([A-Za-z0-9+/=]+) \*\/\}$/.exec(
        code.slice(child.start!, child.end!),
      );
      if (match)
        slots.push({
          start: child.start!,
          end: child.end!,
          line: child.loc!.start.line,
          source: Buffer.from(match[1], 'base64').toString('utf8'),
          parent: n,
        });
    }
  });
  const items = slots.map(({ line, source }) => ({ line, source: source.slice(0, 120) }));
  if (input.mode === 'list') return { items, content: code };
  const el = elements.find(
    (e) => e.loc!.start.line === input.line && e.loc.start.column + 1 === input.column,
  );
  if (!el) throw Error('Select the current JSX source again.');
  let content: string;
  if (input.mode === 'park') {
    safe(el);
    const parent = elements.find((e) => e.children.some((c) => c === el));
    if (!parent) throw Error('Only direct HTML children can be parked.');
    container(parent);
    const data = Buffer.from(code.slice(el.start!, el.end!)).toString('base64');
    content = code.slice(0, el.start!) + '{/* tenaoshi-park ' + data + ' */}' + code.slice(el.end!);
  } else {
    const slot = slots[input.slot ?? -1];
    if (!slot) throw Error('Select a parked item.');
    const parsed = tree(slot.source).program.body[0];
    if (
      parsed?.type !== 'ExpressionStatement' ||
      parsed.expression.type !== 'JSXElement' ||
      parsed.expression.start !== 0 ||
      parsed.expression.end !== slot.source.length
    )
      throw Error('Invalid parked JSX.');
    safe(parsed.expression);
    if (input.mode === 'restore') {
      container(slot.parent);
      content = code.slice(0, slot.start) + slot.source + code.slice(slot.end);
    } else {
      container(el);
      const at = el.closingElement!.start!;
      const clean = code.slice(0, slot.start) + code.slice(slot.end);
      const insert = at > slot.start ? at - (slot.end - slot.start) : at;
      content = clean.slice(0, insert) + slot.source + clean.slice(insert);
    }
  }
  tree(content);
  return { content, items };
}
