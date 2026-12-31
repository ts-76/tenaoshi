import { expect, test } from 'vite-plus/test';
import { discoverTokens } from '../../packages/token-discovery/src/index.js';

test('groups declarations across files by meaning, retaining original values and positions', () => {
  const result = discoverTokens([
    { file: 'a.css', css: '.a { color: #AbC; padding: 8px 12px 8px; border-radius:8px; }' },
    {
      file: 'b.css',
      css: '@media (width > 10px) {\n.b { background:#aabbcc; gap:8px; fill:#abc } }',
    },
  ]);
  expect(result.candidates.map((c) => [c.category, c.value, c.sites.length])).toEqual([
    ['color', '#aabbcc', 3],
    ['spacing', '8px', 2],
  ]);
  expect(result.candidates[0].sites[1]).toEqual({
    file: 'b.css',
    line: 2,
    column: 6,
    selector: '.b',
    property: 'background',
    value: '#aabbcc',
  });
  expect(result.candidates[1].sites[0].value).toBe('8px 12px 8px');
});

test('skips syntax errors, custom properties, expressions, and singletons', () => {
  const css =
    'font-size:1rem;font-weight:600;line-height:1.5;border-radius:4px;--brand:#abc;color:var(--brand);margin:calc(2px + 1vw);';
  const result = discoverTokens([
    { file: 'bad.css', css: '.broken{' },
    { file: 'ok.css', css: '.a{' + css + 'padding:2px}.b{' + css + '}' },
  ]);
  expect(result.skipped).toBe(1);
  expect(result.candidates.map((c) => c.category)).toEqual([
    'font-size',
    'font-weight',
    'line-height',
    'radius',
  ]);
});

test('reports partial results and stops consuming sources at the limit', () => {
  function* sources() {
    yield { file: 'a.css', css: '.a{color:#abc;fill:#abc;stroke:#abc}' };
    throw new Error('unexpected read');
  }
  const result = discoverTokens(sources(), { maxOccurrences: 2 });
  expect(result.limited).toBe(true);
  expect(result.candidates[0].sites).toHaveLength(2);
});

test('finds all same-value definitions without assuming their scope or inflating use counts', () => {
  const sources = [
    { file: 'use.css', css: '.button{color:#abc;gap:12px;padding:var(--gap);margin:3px}' },
    {
      file: 'vars.css',
      css: ':root{--gap:12px;--alias:var(--gap);--other:2px}.dark{--accent:#aabbcc} @theme {--color-brand:rgb(170 187 204)}',
    },
  ];
  for (const order of [sources, [...sources].reverse()]) {
    const { candidates } = discoverTokens(order);
    expect(candidates).toHaveLength(2);
    expect(candidates[0].definitions.map((site) => [site.selector, site.property])).toEqual([
      ['.dark', '--accent'],
      ['@theme', '--color-brand'],
    ]);
    expect(candidates[0].sites).toHaveLength(1);
    expect(candidates[1].definitions.map((site) => site.property)).toEqual(['--gap']);
  }
});

test('normalizes equivalent CSS colors and preserves wide gamut and fractional alpha', () => {
  const css =
    '.a{color:red;fill:#f00;stroke:rgb(255 0 0);background:hsl(0,100%,50%);color:oklch(62.795536% .25768331 29.233885);color:rgba(255,0,0,0.5);color:hsla(0 100% 50% / 50%);color:#ff000080; color:oklch(50% .5 30);color:oklch(.5 0.5 30deg);color:var(--x);fill:rgb(var(--r) 0 0);color:currentColor;color:currentColor}';
  const { candidates } = discoverTokens([{ file: 'colors.css', css }]);
  expect(candidates.map((c) => [c.value, c.sites.length])).toEqual([
    ['#ff0000', 5],
    ['oklch(0.5 0.5 30)', 2],
    ['rgb(255 0 0 / 0.5)', 2],
  ]);
});

test('combines static JSX, arbitrary utilities, SCSS and CSS without running application code', () => {
  const { candidates, skipped } = discoverTokens([
    {
      file: 'a.tsx',
      code: 'throw Error();const x: JSX.Element = <Card style={{padding:16, fontWeight:600,lineHeight:1.5,backgroundColor:"#abc", margin:dynamic}} className="hover:bg-[#abc] px-[16px] p-4 text-left bg-brand" />',
    },
    {
      file: 'b.jsx',
      code: '<div className={"gap-4 text-left"} style={{color:maybe(), lineHeight:1.5}} />',
    },
    { file: 'theme.css', css: '@theme {--color-brand:#abc;--spacing:8px}' },
    {
      file: 'a.scss',
      code: '$gutter:16px; // note\n.card { &:hover {gap:16px; font-weight:600; color:$color;} }',
    },
    { file: 'bad.tsx', code: '<div style={{ broken ' },
    { file: 'dynamic.jsx', code: '<div className={getClass()} style={{padding: fn()}} />' },
  ]);
  expect(skipped).toBe(1);
  expect(candidates.map((c) => [c.value, c.sites.length])).toEqual([
    ['16px', 3],
    ['#aabbcc', 2],
    ['600', 2],
    ['1.5', 2],
    ['--spacing-4', 2],
    ['--color-brand', 1],
  ]);
  expect(candidates[0].definitions[0].property).toBe('$gutter');
  expect(candidates[0].sites[2]).toMatchObject({ selector: '&:hover', line: 2 });
  expect(candidates[4].utility).toBe(true);
  expect(candidates[5].definitions[0].selector).toBe('@theme');
});

test('joins @apply to JSX utilities without conflating theme scales with lengths', () => {
  const { candidates } = discoverTokens([
    { file: 'app.css', css: '.a { @apply md:gap-4 bg-blue-500 text-center px-[1rem]; }' },
    {
      file: 'app.jsx',
      code: '<div className="p-4 text-blue-500 text-center" style={{margin:"1rem"}}/>',
    },
  ]);
  expect(candidates.map((c) => c.value).sort()).toEqual([
    '--color-blue-500',
    '--spacing-4',
    '1rem',
  ]);
  expect(candidates.every((c) => c.sites.length === 2)).toBe(true);
});
