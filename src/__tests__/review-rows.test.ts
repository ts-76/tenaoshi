import { expect, test } from 'vite-plus/test';
import {
  diffRows,
  textRows,
  watchRows,
} from '../../packages/overlay/src/react-editor/review-rows.js';

test('repeated examples keep distinct keys when an unrelated example is inserted', () => {
  const rows = textRows(['a:1', 'a', 'a', '']);
  expect(new Set(rows.map((row) => row.key)).size).toBe(4);
  expect(textRows(['a:1', 'other', 'a', 'a', '']).filter((row) => row.text !== 'other')).toEqual(
    rows,
  );
});

test('diff rows advance only the side that contains the line', () => {
  const kinds = ['context', 'remove', 'remove', 'add', 'add', 'add', 'context'] as const;
  const lines = kinds.map((kind) => ({ kind, text: 'same' }));
  const rows = diffRows({ beforeStart: 6, afterStart: 9, lines });
  expect(rows.map((row) => row.key)).toEqual([
    'context:6',
    'remove:7',
    'remove:8',
    'add:10',
    'add:11',
    'add:12',
    'context:9',
  ]);
  expect(rows.map(({ kind, text }) => ({ kind, text }))).toEqual(lines);
});

test('Watch AST keeps both shorthand identifiers when another sibling appears', () => {
  const location = { line: 2, column: 9, endLine: 2 };
  const node = { type: 'Identifier', label: 'width', location };
  const rows = watchRows([node, { ...node }]);
  expect(rows[0].key).not.toBe(rows[1].key);
  const inserted = watchRows([{ type: 'ObjectProperty', location }, node, { ...node }]);
  expect(inserted.slice(1)).toEqual(rows);
  expect(new Set(inserted.map((row) => row.key)).size).toBe(3);
});
