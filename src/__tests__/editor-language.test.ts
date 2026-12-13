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
