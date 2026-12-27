import { expect, test } from 'vite-plus/test';
import { transformJSXBatch } from '../../packages/ast-writer/src/writer.js';

function edit(type: string, tags: string[], gap = '\n  ') {
  const source = `const view = <><i />${gap}<b /><u /><section><em /></section></>;`;
  const column = (tag: string) => source.indexOf('<' + tag + ' ') + 1;
  const sources = tags.map((tag) => {
    const lines = source.slice(0, column(tag) - 1).split('\n');
    return `App.tsx:${lines.length}:${lines.at(-1)!.length + 1}`;
  });
  return transformJSXBatch(source, [{ line: 1, column: column('i'), change: { type, sources } }])
    .code;
}

test('groups reversed selections in source order with their whitespace', () => {
  expect(edit('group', ['b', 'i'])).toMatch(/<div>\s*<i\s*\/>\s*\n\s*<b\s*\/>\s*<\/div>\s*<u/);
});

test('keeps gaps between nonadjacent deleted or duplicated siblings', () => {
  expect(edit('delete', ['u', 'i'], 'middle')).toMatch(/<>middle<b\s*\/><section>/);
  expect(edit('duplicate', ['u', 'i'], 'middle').replace(/\s/g, '')).toContain(
    '<><i/><i/>middle<b/><u/><u/><section>',
  );
});

test.each(['group', 'delete', 'duplicate'])(
  '%s requires unique siblings including the target',
  (type) => {
    for (const tags of [
      ['i', 'i'],
      ['b', 'u'],
      ['i', 'em'],
    ])
      expect(() => edit(type, tags)).toThrow(/INVALID_TARGET/);
  },
);

test('rejects grouping across unselected elements, text or expressions', () => {
  expect(() => edit('group', ['i', 'u'])).toThrow(/UNSUPPORTED_OPERATION/);
  for (const gap of ['middle', '{value}'])
    expect(() => edit('group', ['i', 'b'], gap)).toThrow(/UNSUPPORTED_OPERATION/);
});
