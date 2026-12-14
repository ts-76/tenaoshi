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
function staticAttribute(attribute: JSXElement['openingElement']['attributes'][number]) {
  if (attribute.type !== 'JSXAttribute' || attribute.name.type !== 'JSXIdentifier') return false;
  const name = attribute.name.name;
  const value = attribute.value;
  if (
    name === 'style' &&
    value?.type === 'JSXExpressionContainer' &&
    value.expression.type === 'ObjectExpression'
  ) {
    return value.expression.properties.every(
      (p) =>
        p.type === 'ObjectProperty' &&
        !p.computed &&
        !p.shorthand &&
        (p.key.type === 'Identifier' || p.key.type === 'StringLiteral') &&
        (p.value.type === 'StringLiteral' || p.value.type === 'NumericLiteral'),
    );
  }
  return (
    (['className', 'title', 'role', 'lang', 'dir'].includes(name) ||
      /^(?:aria|data)-[a-z0-9-]+$/.test(name)) &&
    value?.type === 'StringLiteral'
  );
}
function safe(el: JSXElement, allowBlocks = false, inSection = false) {
  if (
    el.openingElement.typeParameters ||
    el.openingElement.typeArguments ||
    (tag(el) === 'br' && !el.openingElement.selfClosing)
  )
    throw Error('Choose static HTML without type arguments or invalid void elements.');
  const section = ['header', 'footer'].includes(tag(el));
  if (section && inSection) throw Error('Nested header or footer is not valid here.');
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
    el.openingElement.attributes.some((attribute) => !staticAttribute(attribute))
  )
    throw Error(
      'Choose static HTML with literal attributes and style values. Dynamic attributes and components can depend on local scope.',
    );
  for (const child of el.children) {
    if (child.type === 'JSXElement')
      safe(
        child,
        allowBlocks && ['div', 'section', 'article', 'aside', 'header', 'footer'].includes(tag(el)),
        section || inSection,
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
function boundary(parents: Map<JSXElement, JSXElement>, node: JSXElement) {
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
export function transformJsx(code: string, input: z.infer<typeof jsxAction>) {
  const ast = tree(code),
    elements: JSXElement[] = [];
  const parents = new Map<JSXElement, JSXElement>();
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
    if (el.openingElement.typeParameters || el.openingElement.typeArguments)
      throw Error('Type arguments may depend on local scope.');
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
    const last = tree(content).program.body.at(-1);
    const statement = last?.type === 'FunctionDeclaration' ? last.body.body[0] : undefined;
    const returned = statement?.type === 'ReturnStatement' ? statement.argument : undefined;
    if (returned?.type !== 'JSXElement' || !returned.loc)
      throw Error('Cannot locate the extracted element.');
    const { line, column } = returned.loc.start;
    return { items, content, selection: input.file + ':' + line + ':' + (column + 1) };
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
      if (boundary(parents, el) !== boundary(parents, slot.parent))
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

const location = z.strictObject({
  line: z.number().int().positive(),
  column: z.number().int().positive(),
});
export const jsxProposal = location.extend({
  file: jsxAction.shape.file,
  expectedDigest: z.string().regex(/^[a-f0-9]{64}$/),
  operation: z.enum(['insert', 'duplicate', 'move', 'extract']),
  parent: location.optional(),
  index: z.number().int().nonnegative().optional(),
  jsx: z.string().min(1).max(16384).optional(),
  name: jsxAction.shape.name.optional(),
});
export type JsxProposal = z.infer<typeof jsxProposal>;

export function proposedJsx(code: string, input: JsxProposal) {
  const { operation, parent, index, jsx, name } = input;
  if (operation === 'extract') {
    if (parent || index !== undefined || jsx !== undefined)
      throw Error('Only supply a component name for extraction.');
    return transformJsx(code, { ...input, action: 'jsx', mode: 'extract', apply: false }).content;
  }
  if (
    name !== undefined ||
    index === undefined ||
    (operation === 'insert' ? !jsx || parent : !parent || jsx !== undefined)
  )
    throw Error(
      'Specify an index and either JSX for insertion or a destination parent for move and duplicate.',
    );
  const elements: JSXElement[] = [];
  const parents = new Map<JSXElement, JSXElement>();
  traverseFast(tree(code), (n) => {
    if (n.type !== 'JSXElement') return;
    elements.push(n);
    for (const child of n.children) if (child.type === 'JSXElement') parents.set(child, n);
  });
  function find(at: z.infer<typeof location>) {
    const matches = elements.filter(
      (e) => e.loc?.start.line === at.line && e.loc.start.column + 1 === at.column,
    );
    if (matches.length !== 1) throw Error('Select one current JSX opening tag.');
    return matches[0];
  }
  function elementChildren(parent: JSXElement) {
    const children = parent.children.filter((node) => {
      if (node.type !== 'JSXText') return true;
      // Babel decodes references like &#10; in node.value. Only ignore
      // literal formatting whitespace spanning a source line break.
      const raw = code.slice(node.start!, node.end!);
      return !/[\r\n]/.test(raw) || /[^ \t\r\n]/.test(raw);
    });
    if (children.some((node) => node.type !== 'JSXElement'))
      throw Error('Choose a parent with only direct elements and formatting newlines.');
    return children;
  }
  const target = find(input);
  const destination = parent ? find(parent) : target;
  let child = target;
  if (jsx !== undefined) {
    const statement = tree(jsx).program.body[0];
    if (
      statement?.type !== 'ExpressionStatement' ||
      statement.expression.type !== 'JSXElement' ||
      statement.expression.start !== 0 ||
      statement.expression.end !== jsx.length
    )
      throw Error('Insert exactly one static JSX element.');
    child = statement.expression;
  } else {
    const origin = parents.get(target);
    if (!origin) throw Error('Select a direct HTML child.');
    container(origin, blocks.includes(tag(target)));
    if (operation === 'move' && origin !== destination) elementChildren(origin);
    if (boundary(parents, origin) !== boundary(parents, destination))
      throw Error('Stay in the same JSX scope.');
    if (destination.start! >= target.start! && destination.end! <= target.end!)
      throw Error('Cannot place a node inside itself.');
  }
  container(destination, blocks.includes(tag(child)));
  let inSection = false;
  for (let up: JSXElement | undefined = destination; up; up = parents.get(up)) {
    if (['header', 'footer'].includes(tag(up))) inSection = true;
    if (['svg', 'math', 'template'].includes(tag(up))) throw Error('Choose an HTML container.');
  }
  safe(child, true, inSection);
  const siblings = elementChildren(destination);
  if (index > siblings.length)
    throw Error('Choose an unambiguous index among direct element children.');
  const at = siblings[index]?.start ?? destination.closingElement!.start!;
  const text = jsx ?? code.slice(target.start!, target.end!);
  const start = target.start!,
    end = target.end!;
  if (operation === 'move' && (at === start || at === end))
    throw Error('Choose a different position.');
  const result =
    operation !== 'move'
      ? code.slice(0, at) + text + code.slice(at)
      : at < start
        ? code.slice(0, at) + text + code.slice(at, start) + code.slice(end)
        : code.slice(0, start) + code.slice(end, at) + text + code.slice(at);
  tree(result);
  return result;
}
