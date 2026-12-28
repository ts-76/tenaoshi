import { describe, expect, test } from 'vite-plus/test';
import { buildComponentTree, stampHTMLTemplate } from '../../packages/core/src/index.js';

describe("an app's own data-source attributes", () => {
  test('are kept, and only that element goes without a stamp', () => {
    expect(stampHTMLTemplate('<p data-source="api">A</p><b>B</b>', 'index.html')).toBe(
      '<p data-source="api">A</p><b data-source="index.html:1:27">B</b>',
    );
    expect(stampHTMLTemplate('<p :data-source="origin">A</p>', 'App.vue')).toBe(
      '<p :data-source="origin">A</p>',
    );
  });

  test.each(['data-source-id="1"', 'my-data-source="1"', 'class="data-source"'])(
    'a similar name does not block the stamp: %s',
    (attribute) => {
      expect(stampHTMLTemplate(`<p ${attribute}>A</p>`, 'index.html')).toBe(
        `<p data-source="index.html:1:1" ${attribute}>A</p>`,
      );
    },
  );

  test('are not used as layer ids', () => {
    const [list] = buildComponentTree(
      'const App = () => <ul><li data-source="api">A</li><li data-source="api">B</li></ul>;',
      'App.tsx',
    );
    const ids = list.children.map((child) => child.id);
    expect(ids).not.toContain('api');
    expect(new Set(ids).size).toBe(2);
  });
});

test('stamps original UTF-16 positions across masked lines, skipped tags and earlier insertions', () => {
  const source = [
    '<template>',
    '<!-- hidden',
    '<div> -->',
    '<Widget/><p data-source="api">😀</p><b/>',
    '  <div>😀<span/></div>',
    '</template>',
  ].join('\r\n');
  expect(stampHTMLTemplate(source, 'Page.vue')).toBe(
    source
      .replace('<b/>', '<b data-source="Page.vue:4:37"/>')
      .replace('  <div>', '  <div data-source="Page.vue:5:3">')
      .replace('<span/>', '<span data-source="Page.vue:5:10"/>'),
  );
});
