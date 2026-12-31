import { expect, test } from 'vite-plus/test';
import { migrateTokenReferences } from '../../packages/token-discovery/src/token-codemod.js';

const mapping = { '--old': '--new', '--gap': '--space-md' };
const source = (css: string, file = 'a.css') => ({ file, css });
test('batch migrates consumers once with byte-preserving offsets and nested fallbacks', () => {
  const css =
    '\ufeff/* 🌸 */\r\n:root{--old:blue;--alias:var(--old)}\r\n.b { color : VAR( /*keep*/ --old/**/, var(--gap,0)) !important; }';
  const result = migrateTokenReferences(
    [
      source(css),
      source('b{gap:var(--gap)}', 'b.module.css'),
      source('.c{color:var(--new)}', 'c.css'),
      source('var(--old)', 'd.scss'),
    ],
    mapping,
  );
  expect(result).toEqual({
    count: 3,
    files: [
      {
        ...source(css.replace('--old/**/', '--new/**/').replace('--gap,', '--space-md,')),
        count: 2,
      },
      { ...source('b{gap:var(--space-md)}', 'b.module.css'), count: 1 },
    ],
  });
  expect(migrateTokenReferences(result.files, mapping)).toEqual({ count: 0, files: [] });
});

test('skips comments, strings, URLs, escapes, non-matching names, conditions and selectors', () => {
  const css = String.raw`@supports(color:var(--old)){[data-content="var(--old)"]{content:"\"var(--old)" 'var(--old)';background:url(data:,var(--old)) url("var(--old)") /*var(--old)*/ var(--old);color:var(--old-alt) var(--Old) other-var(--old) var(--oldé) var(--old x);font:\76 ar(--old);}}`;
  expect(migrateTokenReferences([source(css)], mapping)).toEqual({
    count: 1,
    files: [{ ...source(css.replace('*/ var(--old);', '*/ var(--new);')), count: 1 }],
  });
});
test('rejects ambiguous batches without partial edits', () => {
  const files = [source('a{color:var(--old)}')];
  for (const invalid of [
    {},
    { '--old': '--old' },
    { '--old': '--a', '--a': '--old' },
    { '--old': '--a', '--a': '--b' },
    { '--old': '--x);color:red' },
    { old: '--x' },
  ]) {
    expect(() => migrateTokenReferences(files, invalid as Record<string, string>)).toThrow();
  }
  expect(() => migrateTokenReferences([...files, ...files], mapping)).toThrow(/Duplicate/);
  expect(() => migrateTokenReferences([...files, source('a{', 'bad.css')], mapping)).toThrow();
  expect(files[0].css).toBe('a{color:var(--old)}');
});

test('accepts expanded typography names from compatibility CSS', () => {
  const name = '--' + 'a'.repeat(62) + '-line-height';
  expect(
    migrateTokenReferences([source('p{line-height:var(' + name + ')}')], {
      [name]: '--body-line-height',
    }).count,
  ).toBe(1);
});

test('opt-in JSX and TSX migrations preserve raw source and rewrite only static native style values', () => {
  const code =
    '\ufeff// 🌸 var(--old)\r\nconst a: string = "var(--old)";\r\n' +
    'const v=<button title="var(--old)" style={{color:"var(--old, var(--gap))", padding:`calc(2 * var(--gap))`, "--alias":"var(--old)", margin: size}}/>';
  const jsx =
    'const tree=<div data-child={<i style={{color:"var(--old)"}}/>} style={{"padding":"var(--gap)"}}/>';
  const inputs = [source(code, 'demo.tsx'), source(jsx, 'tree.jsx'), source('a{gap:var(--gap)}')];
  expect(migrateTokenReferences(inputs, mapping).count).toBe(1);
  const result = migrateTokenReferences(inputs, mapping, { jsx: true });
  expect(result).toEqual({
    count: 6,
    files: [
      {
        ...source(
          code.replace('var(--old,', 'var(--new,').replaceAll('--gap', '--space-md'),
          'demo.tsx',
        ),
        count: 3,
      },
      {
        ...source(jsx.replace('--old', '--new').replace('--gap', '--space-md'), 'tree.jsx'),
        count: 2,
      },
      { ...source('a{gap:var(--space-md)}'), count: 1 },
    ],
  });
  expect(migrateTokenReferences(result.files, mapping, { jsx: true })).toEqual({
    count: 0,
    files: [],
  });
});
test('do not rewrite ambiguous JSX props, dynamic templates, CSS strings, comments, URLs or escapes', () => {
  const code = [
    '<Card style={{color:"var(--old)"}}/>',
    '<Widget.Div style={{color:"var(--old)"}}/>',
    '<p style={{color:"var(--old)"}} {...props}/>',
    '<p style={{...props,color:"var(--old)"}}/>',
    '<p style={{[key]:1,color:"var(--old)"}}/>',
    '<p style={{color:"var(--old)",color:"red"}}/>',
    '<p style={{color:"var(--old)"}} style={other}/>',
    '<p style={{color:`var(--old, ${fallback})`,background:"url(var(--old)) /*var(--old)*/",content:"\'var(--old)\'"}}/>',
    '<p style={{color:"var(--old)"+x, margin:"\\x20var(--old)", background:"/*var(--old)"}}/>',
  ].join('');
  expect(
    migrateTokenReferences([source('const a=<>' + code + '</>', 'tree.jsx')], mapping, {
      jsx: true,
    }),
  ).toEqual({ files: [], count: 0 });
  expect(() =>
    migrateTokenReferences(
      [source('a{color:var(--old)}'), source('const b=<', 'bad.tsx')],
      mapping,
      { jsx: true },
    ),
  ).toThrow();
});
