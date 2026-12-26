import { expect, test } from 'vite-plus/test';
import { indexSourceLines } from '../../packages/core/src/source-lines.js';

test.each(['', 'a', 'a\n', 'a\r\n😀'])('round-trips EOF in %j', (source) => {
  const { offsetAt, positionAt } = indexSourceLines(source);
  const { line, column } = positionAt(source.length);
  expect(offsetAt(line, column)).toBe(source.length);
  expect(offsetAt(line, column + 1)).toBe(-1);
});

test('rejects columns that cross into the next line', () => {
  const { offsetAt } = indexSourceLines('a\r\nb');
  expect(offsetAt(1, 3)).toBe(2);
  expect(offsetAt(1, 4)).toBe(-1);
  expect(offsetAt(2, 1)).toBe(3);
});
