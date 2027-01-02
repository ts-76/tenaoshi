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
