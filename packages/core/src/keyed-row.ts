import { parse } from '@babel/parser';
import type { ArrayExpression } from '@babel/types';
import { indexSourceLines } from './source-lines.js';

export function inlineJsonRow(raw: string, start: number, key: string) {
  if (
    typeof key !== 'string' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(key) ||
    raw.length > 32768 ||
    /[<>&']/.test(raw)
  )
    return;
  // Require canonical JSON so duplicate fields and computed keys cannot
  // disappear during parsing. The offset comes from the serialized prefix.
  let rows;
  try {
    rows = JSON.parse(raw);
  } catch {
    return;
  }
  if (!Array.isArray(rows) || JSON.stringify(rows) !== raw) return;
  const seen = new Set<string>();
  let result;
  let offset = start + 1;
  for (const item of rows) {
    if (
      !item ||
      Object.keys(item).join() !== 'id,text' ||
      typeof item.id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(item.id) ||
      seen.has(item.id) ||
      typeof item.text !== 'string' ||
      !item.text ||
      item.text.trim() !== item.text
    )
      return;
    seen.add(item.id);
    const serialized = JSON.stringify(item);
    if (item.id === key) {
      const end = offset + serialized.length - 1;
      result = { text: item.text, start: end - JSON.stringify(item.text).length, end };
    }
    offset += serialized.length + 1;
  }
  return result;
}

// Keep the original token offsets, including comments between rows. Never
// evaluate the initializer or materialize object keys supplied by the app.
export function literalArrayRow(array: ArrayExpression, base: number, key: string) {
  if (array.end! - array.start! > 32768 || typeof key !== 'string') return;
  const seen = new Set<string>();
  let result;
  for (const item of array.elements) {
    if (item?.type !== 'ObjectExpression' || item.properties.length !== 2) return;
    const fields = new Map<string, { text: string; start: number; end: number }>();
    for (const prop of item.properties) {
      if (
        prop.type !== 'ObjectProperty' ||
        prop.computed ||
        prop.shorthand ||
        prop.value.type !== 'StringLiteral'
      )
        return;
      const name =
        prop.key.type === 'Identifier'
          ? prop.key.name
          : prop.key.type === 'StringLiteral'
            ? prop.key.value
            : '';
      fields.set(name, {
        text: prop.value.value,
        start: base + prop.value.start!,
        end: base + prop.value.end!,
      });
    }
    const id = fields.get('id')?.text;
    const value = fields.get('text');
    if (
      !id ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(id) ||
      seen.has(id) ||
      !value?.text ||
      value.text.trim() !== value.text
    )
      return;
    seen.add(id);
    if (id === key) result = value;
  }
  return result;
}

// Component scripts and templates have separate parsers. Limit cross-grammar
// lookup to a single declaration, a single unshadowed read and no aliases.
export function templateConstRow(
  code: string,
  start: number,
  end: number,
  name: string,
  key: string,
) {
  if (!/^[A-Za-z_]\w*$/.test(name) || start < 0 || end <= start || end - start > 65536) return;
  const template = code.slice(0, start) + code.slice(end);
  if (/\\u|\beval\b/.test(template) || template.split(name).length !== 2) return;
  try {
    const { body } = parse(code.slice(start, end), {
      sourceType: 'module',
      plugins: ['typescript'],
    }).program;
    const declaration = body[0];
    if (
      body.length !== 1 ||
      declaration.type !== 'VariableDeclaration' ||
      declaration.kind !== 'const' ||
      declaration.declarations.length !== 1
    )
      return;
    const { id, init } = declaration.declarations[0];
    if (id.type !== 'Identifier' || id.name !== name || init?.type !== 'ArrayExpression') return;
    return literalArrayRow(init, start, key);
  } catch {
    return;
  }
}

export type RowReader = (
  code: string,
  line: number,
  column: number,
  key: string,
) => ReturnType<typeof inlineJsonRow>;

export function createRowWriter(
  read: RowReader,
  replace: (code: string, start: number, end: number, text: string) => string,
) {
  return (
    code: string,
    line: number,
    column: number,
    key: string,
    previous: string,
    value: string,
  ) => {
    const row = read(code, line, column, key);
    if (
      !row ||
      row.text !== previous ||
      typeof value !== 'string' ||
      !value ||
      value.trim() !== value ||
      /[<>&']/.test(value)
    )
      throw new Error('UNSUPPORTED_OPERATION: Choose one unchanged keyed row with plain text.');
    const next = replace(code, row.start, row.end, JSON.stringify(value));
    // An inline list can precede its opening tag. Recheck at the new UTF-16 position.
    const offset = indexSourceLines(code).offsetAt(line, column);
    const shifted = row.end <= offset ? offset + next.length - code.length : offset;
    const position = indexSourceLines(next).positionAt(shifted);
    if (read(next, position.line, position.column, key)?.text !== value)
      throw new Error('UNSUPPORTED_OPERATION: The row key could not be verified.');
    return next;
  };
}
