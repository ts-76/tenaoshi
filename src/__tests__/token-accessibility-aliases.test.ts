import { expect, test } from 'vite-plus/test';
import { auditAccessibility } from '../../packages/token-discovery/src/index.js';

test('contrast and typography survive token aliases across files and migrated fallbacks', () => {
  const audit = auditAccessibility([
    {
      file: 'ui.css',
      css: '.btn{color:var(--btn-text, rgb(255, 255, 255));background:var(--btn-bg);font-size:var(--caption)}.tag{color:var(--btn-text);background:black}',
    },
    {
      file: 'theme.css',
      css: ':root{--btn-text:var(--inverse);--inverse:var(--white);--white:#fff;--btn-bg:var(--light);--light:#eee;--caption:var(--small);--small:11px}',
    },
  ]);
  expect(audit).toMatchObject({ checked: 2, unresolved: 0, unresolvedSites: [] });
  expect(audit.findings.map(({ issue }) => issue)).toEqual(['small-text', 'contrast']);
});

test('cycles, undefined targets and conflicting definitions remain unresolved at their use sites', () => {
  const audit = auditAccessibility([
    {
      file: 'ui.css',
      css: [
        ':root{--a:var(--b);--b:var(--a);--c:var(--missing, white);--d:var(--theme);--theme:black}',
        '.dark{--theme:white}',
        '.cycle{color:var(--a);background:white}',
        '.missing{color:white;background-color:var(--c)}',
        '.conflict{color:var(--d);background:white}',
        '.inherited{color:red}',
        '.image{color:red;background:white;background-image:url(private.png)}',
      ].join('\n'),
    },
  ]);
  expect(audit).toMatchObject({ checked: 0, unresolved: 5, findings: [] });
  expect(
    audit.unresolvedSites.map(({ site, reason }) => [site.line, site.property, reason]),
  ).toEqual([
    [3, 'color', 'foreground'],
    [4, 'background-color', 'background'],
    [5, 'color', 'foreground'],
    [6, 'color', 'missing-background'],
    [7, 'background-image', 'background-image'],
  ]);
  expect(JSON.stringify(audit.unresolvedSites)).not.toContain('private.png');
});

test('does not borrow theme-only or conditional values for an alias outside that scope', () => {
  for (const definition of [
    '.dark{--theme-text:#000}',
    '@media screen{:root{--theme-text:#000}}',
  ]) {
    const css =
      ':root{--text:var(--theme-text,#777)}' +
      definition +
      '.card{color:var(--text);background:white}';
    expect(auditAccessibility([{ file: 'app.css', css }])).toMatchObject({
      checked: 0,
      unresolved: 1,
    });
  }
});

test('a defined primary color wins over nested fallback functions', () => {
  const css = ':root{--text:#777}.card{color:var(--text, var(--fallback));background:white}';
  expect(auditAccessibility([{ file: 'app.css', css }])).toMatchObject({
    checked: 1,
    unresolved: 0,
    findings: [{ issue: 'contrast' }],
  });
});

test('unconditional layers preserve root contrast checks, conditional layers do not', () => {
  const root = ':root{--text:#777}';
  const card = '.card{color:var(--text);background:white}';
  const audit = (css: string) => auditAccessibility([{ file: 'app.css', css: css + card }]);
  for (const css of [
    `@layer base{${root}}`,
    `@layer outer{@layer inner{${root}}}`,
    `@layer{${root}}`,
  ]) {
    expect(audit(css)).toMatchObject({
      checked: 1,
      unresolved: 0,
      findings: [{ issue: 'contrast' }],
    });
  }
  for (const css of [
    `@media screen{@layer base{${root}}}`,
    `@layer base{@supports (color:red){${root}}}`,
    `@layer base{${root}}@layer theme{:root{--text:black}}`,
  ]) {
    expect(audit(css)).toMatchObject({ checked: 0, unresolved: 1, findings: [] });
  }
});
