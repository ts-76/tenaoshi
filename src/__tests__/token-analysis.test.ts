import { test, expect } from 'vite-plus/test';
import { analyzeTokens, discoverTokens } from '../../packages/token-discovery/src/index.js';

const analyze = (css: string) => analyzeTokens([{ file: 'styles.css', css }]);

test('groups close colors with equal opacity and keeps distinct names and scopes', () => {
  const report = analyze(
    ':root{--brand:#2563eb;--action:rgb(37 99 235)}.dark{--brand:#2563eb}.a{color:#2564eb;background:#2563eb80;fill:white}',
  );
  expect(report.palette.map((group) => group.length)).toEqual([2, 1, 1]);
  expect(report.palette[0].map((row) => row.value)).toEqual(['#2563eb', '#2564eb']);
  expect(report.duplicates).toHaveLength(1);
  expect(report.duplicates[0].sites).toHaveLength(3);
  expect(analyze(':root{--a:red}.dark{--a:red}').duplicates).toEqual([]);
});

test('uses distinct positive px sizes for scale inference and preserves uncommon steps', () => {
  const report = analyze(
    '.a{padding:8px 16px 8px;margin:24px;gap:15px}.b{padding:0px;margin:1rem}',
  );
  expect(report.spacing.base).toBe(8);
  expect(report.spacing.steps.map((step) => step.px)).toEqual([8, 15, 16, 24]);
  expect(report.spacing.steps[0].sites).toHaveLength(1);
  expect(analyze('.a{padding:4px 8px;gap:12px}').spacing.base).toBe(4);
  expect(analyze('.a{padding:8px 16px}').spacing.base).toBeNull();
  expect(analyze('.a{padding:4px 8px 16px}').spacing.base).toBe(4);
  expect(analyze('.a{padding:7px 11px 13px}').spacing.base).toBeNull();
});

test('counts static references and literals per declaration, excluding definitions and named classes', () => {
  const report = analyzeTokens([
    {
      file: 'theme.scss',
      code: '$space:8px; .a{margin:$space;color:var(--brand, red);gap:calc(1px + 2vw);padding:8px 12px}',
    },
    {
      file: 'B.tsx',
      code: '<B className="p-4 bg-[red] text-center bg-cover" style={{color:active,margin: "var(--space)"}}/>',
    },
  ]);
  expect(report.usage).toMatchObject({ variables: 3, literals: 2, percent: 60, utilities: 1 });
  expect(report.usage.references.map((row) => row.value).sort()).toEqual([
    '$space',
    '--brand',
    '--space',
  ]);
  expect(analyze(':root{--a:red}').usage.percent).toBeNull();
});

test('combines type styles only within the same CSS rule or JSX object', () => {
  const report = analyzeTokens([
    {
      file: 'a.css',
      css: '.a{font-size:16px;font-weight:600;line-height:1.5}.a{font-size:12px}.a{font-weight:400}',
    },
    {
      file: 'b.tsx',
      code: '<><A style={{fontSize:16,fontWeight:600,lineHeight:1.5}}/><A style={{fontSize:12}}/><A style={{lineHeight:1}}/></>',
    },
  ]);
  expect(report.typography).toHaveLength(1);
  expect(report.typography[0]).toMatchObject({ size: '16px', weight: '600', lineHeight: '1.5' });
  expect(report.typography[0].sites).toHaveLength(2);
});

test('reports partial analysis and leaves discovery counts unchanged', () => {
  const sources = [
    { file: 'bad.css', css: '.bad{' },
    { file: 'ok.css', css: '.a{color:var(--text);padding:8px 16px;color:red}' },
  ];
  const result = analyzeTokens(sources, { maxOccurrences: 2 });
  expect(result).toMatchObject({ limited: true, skipped: 1, usage: { variables: 1, literals: 0 } });
  expect(discoverTokens(sources).candidates).toEqual([]);
});

test('reports compound references separately without inflating direct coverage', () => {
  const { usage } = analyze(`
    :root { --alias: var(--theme) }
    .a {
      color: var(--text);
      gap: 8px;
      border: 1px solid var(--line);
      background: color-mix(in srgb, var(--line), var(--alt, var(--line)));
      width: var(--size);
      padding: calc(var(--gap) * 2);
      content: 'var(--string)' /* var(--comment) */;
      background-image: url("var(--url)");
    }
  `);
  expect(usage).toMatchObject({ variables: 1, literals: 1, percent: 50, otherDeclarations: 4 });
  expect(usage.references.map((row) => row.value)).toEqual(['--text']);
  expect(
    usage.otherReferences.map((row) => [row.value, row.sites.map((site) => site.property)]),
  ).toEqual([
    ['--line', ['border', 'background']],
    ['--alt', ['background']],
    ['--gap', ['padding']],
    ['--size', ['width']],
  ]);
});

test('bounds extra references without a partial declaration or duplicate sites', () => {
  const result = analyzeTokens(
    [{ file: 'a.css', css: '.a{border:var(--a) var(--a);gap:calc(var(--b) + var(--c))}' }],
    { maxOccurrences: 2 },
  );
  expect(result.limited).toBe(true);
  expect(result.usage).toMatchObject({
    percent: null,
    otherDeclarations: 1,
    otherReferences: [{ value: '--a' }],
  });
});
