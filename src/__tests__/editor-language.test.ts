import { readFileSync } from 'node:fs';
import ts from '@typescript/typescript6';
import { expect, test } from 'vite-plus/test';
import { message, resolveLanguage } from '../../packages/overlay/src/react-editor/language.js';
import { japanese } from '../../packages/overlay/src/react-editor/messages.js';

test('explicit language wins and unsupported locales fall back to English', () => {
  expect(resolveLanguage('en', 'ja-JP')).toBe('en');
  expect(resolveLanguage('ja', 'en-US')).toBe('ja');
  expect(resolveLanguage(null, 'ja')).toBe('ja');
  expect(resolveLanguage('bad', 'ja-JP')).toBe('ja');
  expect(resolveLanguage(null, 'de-DE')).toBe('en');
  expect(message('ja', 'Unknown action')).toBe('Unknown action');
  expect(message('ja', 'constructor')).toBe('constructor');
});
test('translations preserve substitution values and the approval count', () => {
  const slots = (value: string) => value.match(/\{\d+\}/g)?.sort() ?? [];
  for (const [english, text] of Object.entries(japanese))
    expect(slots(text), english).toEqual(slots(english));
  expect(message('ja', 'Apply selected ({0})', 2)).toBe('選択した変更を適用（2件）');
  expect(message('ja', 'Diff for {0}', '{1}.tsx')).toBe('{1}.tsx の差分');
});

test('detail controls use translated text, accessible labels and dictionary keys', () => {
  const missing: string[] = [];
  const modules = [
    'canvas-grid',
    'grid-handles',
    'shared-impact',
    'motion-editor',
    'svg-editor',
    'git-review',
    'image-assets',
    'local-export',
    'inline-migration',
    'annotations',
    'preview-access',
    'confirm-dialog',
    'design-tokens',
  ];
  for (const name of modules) {
    const file = name + '.tsx';
    const source = ts.createSourceFile(
      file,
      readFileSync(
        new URL('../../packages/overlay/src/react-editor/' + file, import.meta.url),
        'utf8',
      ),
      ts.ScriptTarget.Latest,
      true,
    );
    function requireKey(node: ts.Node) {
      if (ts.isConditionalExpression(node)) {
        requireKey(node.whenTrue);
        requireKey(node.whenFalse);
      } else if (ts.isStringLiteral(node) && !Object.hasOwn(japanese, node.text)) {
        missing.push(file + ' missing ' + node.text);
      }
    }
    function visit(node: ts.Node) {
      if (ts.isJsxText(node)) {
        const text = node.text.replace(/&(?:lt|gt);|\bpx\b|origin\/|var\(/g, '');
        if (/[a-z]{2}/i.test(text)) missing.push(file + ' text ' + text.trim());
      }
      if (
        ts.isJsxAttribute(node) &&
        /^(aria-label|placeholder|label|tooltip|title|alt)$/.test(node.name.getText()) &&
        node.initializer &&
        ts.isStringLiteral(node.initializer) &&
        node.initializer.text
      )
        missing.push(file + ' label ' + node.initializer.text);
      if (ts.isCallExpression(node) && node.expression.getText() === 't' && node.arguments.length)
        requireKey(node.arguments[0]);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  expect(missing).toEqual([]);
});
test('detail translations preserve identifiers, paths, source text and literal placeholders', () => {
  expect(message('ja', 'Save to {0}', 'public/assets/Save {0}.png')).toBe(
    '保存先：public/assets/Save {0}.png',
  );
  expect(message('ja', 'Open a GitHub PR from {0} into {1}?', 'fix/{1}', 'main')).toBe(
    'GitHubで fix/{1} から main へのPRを作成しますか？',
  );
  expect(message('ja', 'Revoke MCP · {0} · until {1}', '--ink · app.css:2', '10:15')).toContain(
    '--ink · app.css:2',
  );
  expect(
    message('ja', 'Check the selection and source, then try again. {0}', 'E_IO App.tsx <Text />'),
  ).toContain('E_IO App.tsx <Text />');
});
