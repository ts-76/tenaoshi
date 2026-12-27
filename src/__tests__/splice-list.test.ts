import { parse } from 'recast';
import { expect, test } from 'vite-plus/test';
import { spliceChanges } from '../../packages/ast-writer/src/splice.js';
import { tsxParser } from '../../packages/ast-writer/src/tsx-parser.js';
import { transformJSXBatch } from '../../packages/ast-writer/src/writer.js';

test.each(['\n', '\r\n'])('edits only the last sibling with %j line endings', (newline) => {
  const source = [
    'const view = <main>',
    '\t{/* preserve spacing */}',
    ...Array(40).fill("\t<i title='x' />"),
    '\t<b>before</b>',
    '</main>',
  ].join(newline);
  const result = transformJSXBatch(source, [
    { line: 43, column: 2, change: { type: 'text', value: 'after' } },
  ]);
  expect(result.code).toBe(source.replace('before', 'after'));
});

const values = Array.from({ length: 40 }, (_, index) => String(index));

test('removes separated ranges in original order', () => {
  const source = `f(${values.join(', ')})`;
  const ast = parse(source, { parser: tsxParser });
  const args = ast.program.body[0].expression.arguments;
  args.splice(38, 2);
  args.splice(5, 2);
  args.shift();
  expect(spliceChanges(source, ast, tsxParser.parse)).toBe(
    `f(${[...values.slice(1, 5), ...values.slice(7, 38)].join(', ')})`,
  );
});

test.each(['duplicate', 'reorder', 'move hole'])('falls back for %s', (edit) => {
  const source = edit === 'move hole' ? `[${values.join(', ')},, 41]` : `[${values.join(', ')}]`;
  const ast = parse(source, { parser: tsxParser });
  const items = ast.program.body[0].expression.elements;
  if (edit === 'duplicate') items[1] = items[0];
  if (edit === 'reorder') [items[1], items[0]] = [items[0], items[1]];
  if (edit === 'move hole') [items[40], items[41]] = [items[41], items[40]];
  expect(spliceChanges(source, ast, tsxParser.parse)).toBeNull();
});
