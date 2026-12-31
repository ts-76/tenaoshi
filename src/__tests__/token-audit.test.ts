import { expect, test } from 'vite-plus/test';
import {
  auditTokens,
  auditRules,
  organizeTokens,
  planTokenMigration,
  exportTokens,
  type DraftToken,
} from '../../packages/token-discovery/src/index.js';

const tokens: DraftToken[] = [
  { id: 'base', name: '--inset', level: 'primitive', light: 'spacing:8px' },
  { id: 'red', name: '--red', level: 'primitive', light: 'color:#ff0000' },
  { id: 'button', name: '--fill', level: 'semantic', light: 'red' },
];
const sources = [
  {
    file: 'base.css',
    css: ':root{--red:red;--inset:8px}.a{padding:var(--inset);color:var(--fill);gap:8px 8px;margin:7px 8px;background:var(--other);border-radius:var(--inset);padding-top:calc(2px + 3vw)}',
  },
];
const plan = organizeTokens(sources);
const rules = auditRules(plan, tokens);
test('checks registered names by category, one result per static declaration', () => {
  const report = auditTokens(sources, rules);
  expect(report.coverage).toEqual({ covered: 2, total: 6, percent: 33 });
  expect(report.findings.map((f) => f.issue)).toEqual([
    'literal',
    'outside',
    'unknown',
    'mismatch',
  ]);
  expect(report.findings[0].suggestions).toEqual(['--inset']);
  expect(report.categories.find((c) => c.category === 'spacing')).toMatchObject({
    total: 3,
    covered: 1,
  });
  expect(report.files[0]).toMatchObject(report.coverage);
  expect(auditTokens([], rules).coverage.percent).toBeNull();
  expect(auditTokens(sources, rules, { maxOccurrences: 2 }).limited).toBe(true);
  expect(auditTokens([{ file: 'a.css', css: 'a{' }], rules).skipped).toBe(1);
  expect(() => auditTokens(sources, { version: 1, tokens: [] })).toThrow();
});

test('exported audit rules work independently and documentation preserves aliases', () => {
  const data = JSON.parse(exportTokens(plan, tokens, 'audit')[0].content);
  expect(data).toEqual(rules);
  expect(
    auditTokens([{ file: 'test.css', css: 'a{color:red}' }], data).findings[0].suggestions,
  ).toEqual(['--red', '--fill']);
  expect(exportTokens(plan, tokens, 'catalog')[0].content).toContain('| `--fill` | semantic |');
  const html = exportTokens(plan, tokens, 'html')[0].content;
  expect(html).toContain('background-color:#ff0000');
  expect(html).toContain('width:8px');
  expect(html).not.toContain('<script');
});
test('finds repeated intrinsic elements across JSX files and excludes dynamic classes', () => {
  const report = auditTokens(
    [
      { file: 'A.tsx', code: '<button className="a b" style={{padding:8}}>A</button>' },
      {
        file: 'B.jsx',
        code: '<><button className="a b" style={{padding:8}}/><button className={x} style={{padding:8}}/><div style={{padding:8}}/></>',
      },
    ],
    rules,
  );
  expect(report.components).toHaveLength(1);
  expect(report.components[0].sites.map((s) => s.file)).toEqual(['A.tsx', 'B.jsx']);
  expect(report.coverage.total).toBe(4);
});
test('migrates static intrinsic styles, arbitrary spacing and nested SCSS without touching dynamic expressions or comments', () => {
  const files = [
    { file: 'theme.css', css: '' },
    {
      file: 'Card.tsx',
      css: 'const a=<div style={{ padding:8, color:"red", gap:n }} className="hover:p-[8px] p-2" />;',
    },
    {
      file: 'part.scss',
      css: '// note\r\n.b{padding:8px!important; gap:$s; .c{padding:8px}} .d { color:red; }',
    },
    {
      file: 'Other.jsx',
      css: '<><Card style={{padding:8}}/><b {...props} style={{padding:8}}/><div className={active?"p-[8px]":""}/></>',
    },
  ];
  const migration = planTokenMigration(files, organizeTokens(files), tokens);
  expect(migration.destinations).toEqual(['theme.css']);
  expect(migration.sites).toHaveLength(6);
  const { changes } = migration.preview(
    migration.sites.map((_, i) => [i, 0]),
    'theme.css',
  );
  const after = files.map((f) => ({
    ...f,
    css: changes.find((c) => c.file === f.file)?.content ?? f.css,
  }));
  expect(after[1].css).toBe(
    'const a=<div style={{ padding:"var(--inset, 8px)", color:"var(--red, red)", gap:n }} className="hover:p-[var(--inset,8px)] p-2" />;',
  );
  expect(after[2].css).toBe(
    files[2].css
      .replaceAll('padding:8px', 'padding:var(--inset, 8px)')
      .replace('color:red', 'color:var(--red, red)'),
  );
  expect(after[3].css).toBe(files[3].css);
  expect(auditTokens(after, rules).coverage.covered).toBe(6);
  expect(auditTokens(after, rules).coverage.total).toBe(auditTokens(files, rules).coverage.total);
  expect(planTokenMigration(after, organizeTokens(after), tokens).sites).toHaveLength(0);
});

test('suggests component variants with two shared fields and one varying value', () => {
  const code =
    '<><div style={{padding:8,color:"red",gap:4}}/><div style={{padding:8,color:"blue",gap:4}}/><div style={{padding:8,color:"red",gap:8}}/></>';
  const result = auditTokens([{ file: 'page.tsx', code }], rules);
  expect(result.components).toHaveLength(2);
  expect(result.components[0].sites.map((s) => s.variant)).toEqual(['red', 'blue']);
});
