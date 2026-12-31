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
