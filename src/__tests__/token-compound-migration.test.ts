import { expect, test } from 'vite-plus/test';
import {
  organizeTokens,
  planTokenMigration,
  type DraftToken,
} from '../../packages/token-discovery/src/index.js';
import { startingSelection } from '../../packages/overlay/src/react-editor/token-picks.js';

const draft: DraftToken[] = [
  { id: 'p', name: '--space-4', level: 'primitive', light: 'spacing:4px' },
  { id: 's', name: '--inset', level: 'semantic', light: 'p' },
  { id: 'q', name: '--space-10', level: 'primitive', light: 'spacing:10px' },
];

function migrate(css: string, tokens = draft) {
  const sources = [{ file: 'app.css', css }];
  return planTokenMigration(sources, organizeTokens(sources), tokens);
}

test('selects values independently and groups repeated literals within a declaration', () => {
  const css = '\uFEFF@layer ui { .badge { padding: 4px\t10px  4px 1rem !important; } }\r\n';
  const plan = migrate(css);
  expect(plan.sites).toMatchObject([
    { before: '4px', options: ['--space-4', '--inset'], compound: '4px\t10px  4px 1rem' },
    { before: '10px', options: ['--space-10'] },
  ]);
  expect(startingSelection(plan)).toEqual(new Map([[1, 0]]));
  expect(startingSelection(plan, [{ key: 'spacing:10px', name: '--space-10' }]).size).toBe(0);
  const partial = plan.preview([[0, 1]], 'app.css');
  expect(partial.changes[0].content.startsWith(css.replaceAll('4px', 'var(--inset, 4px)'))).toBe(
    true,
  );
  expect(partial.changes[0].content).not.toContain('--space-10');
  const full = plan.preview(
    [
      [1, 0],
      [0, 1],
    ],
    'app.css',
  );
  expect(full.changes[0].content).toContain(
    'var(--inset, 4px)\tvar(--space-10, 10px)  var(--inset, 4px) 1rem',
  );
  expect(migrate(full.changes[0].content).sites).toEqual([]);
});

test('keeps unmatched lengths and skips dynamic, invalid and ambiguous shorthands', () => {
  const css =
    '.a{padding:20px 22px}.b{margin:var(--m) 20px}.c{gap:20px 0 0}.d{padding-top:20px 2px}.e{padding:20px calc(2 * 10px)}.f{margin:20px 2px;margin:1px}.g{gap:20px/**/ 1px}.h{padding:20px\u00a01px}';
  const plan = migrate(css, [
    { id: 'p', name: '--space', level: 'primitive', light: 'spacing:20px' },
  ]);
  expect(plan.sites).toMatchObject([{ before: '20px', contextual: true }]);
  expect(
    plan
      .preview([[0, 0]], 'app.css')
      .changes[0].content.startsWith(css.replace('20px', 'var(--space, 20px)')),
  ).toBe(true);
});

test('keeps auto in margins while migrating only the static length', () => {
  const css = '.a{margin:8px auto}.b{padding:8px auto}.c{margin-inline:auto 8px}';
  const plan = migrate(css, [
    { id: 'p', name: '--space', level: 'primitive', light: 'spacing:8px' },
  ]);
  expect(plan.sites.map((s) => s.selector)).toEqual(['.a', '.c']);
  expect(
    plan.preview(
      [
        [0, 0],
        [1, 0],
      ],
      'app.css',
    ).changes[0].content,
  ).toContain(
    '.a{margin:var(--space, 8px) auto}.b{padding:8px auto}.c{margin-inline:auto var(--space, 8px)}',
  );
});
