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
