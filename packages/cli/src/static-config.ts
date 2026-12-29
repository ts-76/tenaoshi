import { parse, type parseExpression } from '@babel/parser';

export function requireStatic(ok: unknown): asserts ok {
  if (!ok) throw new Error('Cannot verify a static framework setup.');
}
export type ConfigObject = Omit<
  Extract<ReturnType<typeof parseExpression>, { type: 'ObjectExpression' }>,
  'comments' | 'errors' | 'tokens'
>;
type ConfigMap = Map<
  string,
  Extract<ConfigObject['properties'][number], { type: 'ObjectProperty' }>['value']
>;
export function entries(object: ConfigObject): ConfigMap {
  const props: ConfigMap = new Map();
  for (const p of object.properties) {
    requireStatic(
      p.type === 'ObjectProperty' &&
        !p.computed &&
        (p.key.type === 'Identifier' || p.key.type === 'StringLiteral'),
    );
    const key = p.key.type === 'Identifier' ? p.key.name : p.key.value;
    requireStatic(key !== '__proto__' && !props.has(key));
    props.set(key, p.value);
  }
  return props;
}
export function configObject(code: string, wrapper: string): ConfigObject {
  const program = parse(code, { sourceType: 'module', plugins: ['typescript'] }).program;
  const last = program.body.at(-1);
  requireStatic(
    last?.type === 'ExportDefaultDeclaration' &&
      program.body.slice(0, -1).every((n) => n.type === 'ImportDeclaration') &&
      !program.directives.length &&
      !program.interpreter,
  );
  let node = last.declaration;
  if (node.type === 'CallExpression') {
    requireStatic(
      node.callee.type === 'Identifier' &&
        node.callee.name === wrapper &&
        node.arguments.length === 1 &&
        node.arguments[0].type === 'ObjectExpression',
    );
    node = node.arguments[0];
  }
  requireStatic(node.type === 'ObjectExpression');
  return node;
}
export function insert(source: string, edits: [number, string][]) {
  return edits
    .sort(([a], [b]) => b - a)
    .reduce((text, [offset, value]) => text.slice(0, offset) + value + text.slice(offset), source);
}
