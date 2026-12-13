import { parse } from '@babel/parser';
import { traverseFast, type JSXElement } from '@babel/types';
import { z } from 'zod';
export const jsxAction = z.strictObject({
  action: z.literal('jsx'),
  file: z.string().max(2048),
  expectedDigest: z.string().length(64),
  line: z.number().int().positive(),
  column: z.number().int().positive(),
  mode: z.enum(['list', 'park', 'restore', 'move', 'extract']),
  name: z.string().max(80).optional(),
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
const blocks = ['div', 'section', 'article', 'p', 'header', 'footer', 'aside', 'h1', 'h2', 'h3'];
function safe(el: JSXElement, allowBlocks = false) {
  if (
    ![
      ...(allowBlocks ? blocks : []),
      'span',
      'strong',
      'em',
      'b',
      'i',
      'small',
      'code',
      'br',
    ].includes(tag(el)) ||
    el.openingElement.attributes.some(
      (a) =>
        a.type !== 'JSXAttribute' ||
        a.name.type !== 'JSXIdentifier' ||
        !['className', 'title', 'aria-label'].includes(a.name.name) ||
        a.value?.type !== 'StringLiteral',
    )
  )
    throw Error(
      'Choose static HTML with literal classes or labels. Dynamic attributes and components can depend on local scope.',
    );
  for (const child of el.children) {
    if (child.type === 'JSXElement')
      safe(
        child,
        allowBlocks && ['div', 'section', 'article', 'aside', 'header', 'footer'].includes(tag(el)),
      );
    else if (child.type !== 'JSXText') throw Error('JSX expressions may depend on local scope.');
  }
}
function container(el: JSXElement, block = false) {
  if (block && tag(el) === 'p') throw Error('A paragraph cannot contain a block element.');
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
  const parents = new Map<JSXElement, JSXElement>();
  function boundary(node: JSXElement) {
    let parent = parents.get(node);
    while (
      parent &&
      /^[a-z]+$/.test(tag(parent)) &&
      !['svg', 'math', 'template'].includes(tag(parent))
    ) {
      node = parent;
      parent = parents.get(node);
    }
    return node;
  }
  const slots: { start: number; end: number; line: number; source: string; parent: JSXElement }[] =
    [];
  traverseFast(ast, (n) => {
    if (n.type !== 'JSXElement') return;
    elements.push(n);
    for (const child of n.children) {
      if (child.type === 'JSXElement') parents.set(child, n);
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
  const items = slots.map(({ line, source, parent, start }) => ({
    line,
    parent: tag(parent),
    column: start - code.lastIndexOf('\n', start - 1),
    source: source.slice(0, 160),
  }));
  if (input.mode === 'list') return { items, content: code };
  const el = elements.find(
    (e) => e.loc?.start.line === input.line && e.loc.start.column + 1 === input.column,
  );
  if (!el) throw Error('Select the current JSX source again.');
  if (input.mode === 'extract') {
    const name = input.name;
    if (!name || !/^[A-Z][A-Za-z0-9_]*$/.test(name))
      throw Error('Choose a PascalCase component name.');
    traverseFast(ast, (n) => {
      if ((n.type === 'Identifier' || n.type === 'JSXIdentifier') && n.name === name)
        throw Error('Component name already used in this file.');
    });
    safe(el, true);
    const prefix =
      code.slice(0, el.start!) +
      '<' +
      name +
      ' />' +
      code.slice(el.end!) +
      '\n\nfunction ' +
      name +
      '() {\n  return (\n    ';
    const content = prefix + code.slice(el.start!, el.end!) + '\n  );\n}\n';
    tree(content);
    return { items, content, selection: input.file + ':' + prefix.split('\n').length + ':5' };
  }
  let content: string;
  if (input.mode === 'park') {
    safe(el, true);
    const parent = parents.get(el);
    if (!parent) throw Error('Only direct HTML children can be parked.');
    container(parent, blocks.includes(tag(el)));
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
    safe(parsed.expression, true);
    const block = blocks.includes(tag(parsed.expression));
    container(slot.parent, block);
    if (input.mode === 'restore') {
      content = code.slice(0, slot.start) + slot.source + code.slice(slot.end);
    } else {
      container(el, block);
      // Crossing a conditional, callback or component boundary changes when or
      // how often a child renders, even if all its own values are literals.
      if (boundary(el) !== boundary(slot.parent))
        throw Error(
          'Move within the same JSX scope. Crossing a component, loop or expression can change rendering.',
        );
      if (block && ['header', 'footer'].includes(tag(parsed.expression))) {
        let node: JSXElement | undefined = el;
        while (node) {
          if (['header', 'footer'].includes(tag(node)))
            throw Error('Nested header or footer is not valid here.');
          node = parents.get(node);
        }
      }
      const at = el.closingElement!.start!;
      const clean = code.slice(0, slot.start) + code.slice(slot.end);
      const insert = at > slot.start ? at - (slot.end - slot.start) : at;
      content = clean.slice(0, insert) + slot.source + clean.slice(insert);
    }
  }
  tree(content);
  const parent = input.mode === 'park' ? parents.get(el) : undefined;
  return {
    content,
    items,
    selection: parent
      ? input.file + ':' + parent.loc!.start.line + ':' + (parent.loc!.start.column + 1)
      : undefined,
  };
}
