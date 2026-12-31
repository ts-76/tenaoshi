import { test, expect } from 'vite-plus/test';
import { planTokenWriteback } from '../../packages/token-discovery/src/writeback.js';
const rename = { action: 'rename', source: '--old', target: '--new' } as const;
const theme = {
  file: 'theme.css',
  css: ':root{--old:red;--new:blue;--link:var(--old)}.dark{--old:#fff;--new:#000}',
};
const styles = { file: 'ui.css', css: 'a{color:var(--old, var(--new))}' };

test('rename keeps raw offsets, comments, quoted literals, other names and nested fallbacks intact', () => {
  const file = 'theme.css';
  const before =
    '\ufeff:root, [data-theme="light"] {\r\n  --old: #fff; /* --old */\r\n}\r\n[data-theme="dark"]{--old:#000}';
  const usage =
    'a{font:var(--old-large);content:"var(--old)"; color:VAR( /* x */ --old, var(--old)) !important}';
  const result = planTokenWriteback(
    [
      { file, css: before },
      { file: 'ui.css', css: usage },
    ],
    rename,
  );
  expect(result).toEqual({
    definitions: 2,
    references: 2,
    changes: [
      { file, before, content: before.replaceAll('--old:', '--new:') },
      {
        file: 'ui.css',
        before: usage,
        content: usage.replace('--old, var(--old)', '--new, var(--new)'),
      },
    ],
  });
});
test('redirect leaves declarations, merge retires source including overrides', () => {
  for (const action of ['merge', 'redirect'] as const) {
    const result = planTokenWriteback([theme, styles], { ...rename, action });
    expect(result.references).toBe(2);
    expect(result.definitions).toBe(action === 'merge' ? 2 : 0);
    expect(result.changes.map((c) => c.content)).toEqual([
      action === 'merge'
        ? ':root{--new:blue;--link:var(--new)}.dark{--new:#000}'
        : theme.css.replace('var(--old)', 'var(--new)'),
      'a{color:var(--new, var(--new))}',
    ]);
  }
});
test('reject ambiguous, unsupported, incomplete and unsafe changes', () => {
  const root = { file: 'base.css', css: ':root{--old:red}' };
  for (const css of [
    ':root{--old:pink}',
    '.local{--old:red}',
    '.a{color:var(--new, red)}',
    '@property --old{inherits:true}',
    ':root{--new:red}',
    ':root{--n\\65 w:red}',
    '.a{color:var(--o\\6c d)}',
    '.a{color:var(--old}',
    '.a{--old:red!important}',
  ]) {
    expect(() => planTokenWriteback([root, { file: 'extra.css', css }], rename)).toThrow();
  }
  for (const file of ['App.tsx', 'theme.scss', 'test.module.css', 'Component.vue']) {
    expect(() =>
      planTokenWriteback([root, { file, css: styles.css.replace('--new', '--fallback') }], rename),
    ).toThrow(/Unsupported/);
  }
  for (const status of [
    { limited: true, skipped: 0 },
    { limited: false, skipped: 1 },
  ])
    expect(() => planTokenWriteback([root], rename, status)).toThrow(/complete/);
  for (const target of ['--old', '--bad;', 'red', '--0x'])
    expect(() => planTokenWriteback([root], { ...rename, target })).toThrow();
  expect(() => planTokenWriteback([root, root], rename)).toThrow(/Duplicate/);
  expect(() => planTokenWriteback([root], { ...rename, action: 'merge' })).toThrow(/global/);
  expect(() =>
    planTokenWriteback([{ ...root, css: ':root{--old:red;--new:blue}' }], {
      ...rename,
      action: 'redirect',
    }),
  ).toThrow(/No references/);
});
test('reject cycles through transitive references and fallbacks', () => {
  for (const action of ['merge', 'redirect'] as const) {
    expect(() =>
      planTokenWriteback(
        [
          {
            file: 'a.css',
            css: ':root{--old:red;--new:var(--other, var(--link));--link:var(--old)}',
          },
        ],
        { ...rename, action },
      ),
    ).toThrow(/cycle/);
  }
});
