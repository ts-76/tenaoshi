import { expect, test } from 'vite-plus/test';
import {
  analyzeTokens,
  organizeTokens,
  planTokenMigration,
  exportTokens,
  type DraftToken,
} from '../../packages/token-discovery/src/index.js';

test('consolidates colors, preserves draft values and reuses generated definitions on later passes', () => {
  const sources = [
    {
      file: 'app.css',
      css: ':root{--surface:#fff}.a{color:#2564eb}.b{background:#2563eb}.c{color:#2563eb}',
    },
  ];
  const draft: DraftToken[] = [
    {
      id: 'p',
      level: 'primitive',
      name: '--blue',
      light: 'color:#2563eb',
      dark: 'color:#ffffff',
      merge: ['color:#2564eb'],
    },
    { id: 's', level: 'semantic', name: '--action', light: 'p' },
    { id: 'c', level: 'component', name: '--button', light: 's' },
  ];
  const plan = organizeTokens(sources);
  const migration = planTokenMigration(sources, plan, draft);
  expect(migration.sites[0].options).toEqual(['--blue', '--action', '--button']);
  const { changes } = migration.preview(
    [
      [0, 2],
      [1, 1],
    ],
    'app.css',
  );
  expect(changes[0].content).toContain('color:var(--button, #2564eb)');
  expect(changes[0].content).toContain('--blue: #ffffff;');
  const next = [{ file: 'app.css', css: changes[0].content }];
  const updated = organizeTokens(next);
  expect(exportTokens(updated, draft, 'css')).toEqual(exportTokens(plan, draft, 'css'));
  const second = planTokenMigration(next, updated, draft);
  expect(second.sites).toHaveLength(1);
  expect(second.preview([[0, 2]], 'app.css').patch.definitions).toBeUndefined();
  expect(() =>
    migration.preview(
      [
        [0, 2],
        [0, 2],
      ],
      'app.css',
    ),
  ).toThrow(/selection/);
});

test('rejects ambiguous definitions, duplicate declarations and partial scans', () => {
  const draft: DraftToken[] = [
    { id: 'p', level: 'primitive', name: '--inset', light: 'spacing:8px' },
  ];
  const sources = [
    {
      file: 'a.css',
      css: '.a{padding:8px}.b{padding:8px;padding:9px}@media print{.a{gap:8px}}.c{padding:8px 8px}',
    },
    { file: 'x.module.css', css: '.a{gap:8px}' },
  ];
  const plan = organizeTokens(sources);
  expect(planTokenMigration(sources, plan, draft).sites.map((s) => s.selector)).toEqual([
    '.a',
    '@media print > .a',
    '.c',
  ]);
  expect(() => planTokenMigration(sources, { ...plan, limited: true }, draft)).toThrow(/complete/);
  const unsupported = [
    ...sources,
    { file: 'bad.css', css: '@\\70 roperty --inset { inherits: false }' },
  ];
  expect(() => planTokenMigration(unsupported, organizeTokens(unsupported), draft)).toThrow(
    /complete/,
  );
  for (const css of [
    '.dark{--inset:8px}',
    ':root{--inset:8px 8px}',
    '.dark{--\\69 nset:8px}',
    '@p\\72 operty --inset { inherits: false }',
    '.b{gap:var(/**/--inset, 2px)}',
    ':root{--inset:10px}',
    ':root{--inset:8px;--inset:8px}',
    '@property --inset { inherits:false }',
    '.b{padding:var(--inset, 9px)}',
  ]) {
    expect(planTokenMigration([...sources, { file: 'b.css', css }], plan, draft).sites).toEqual([]);
  }
});

test('Analyze counts migrated color functions and Organize keeps custom scales', () => {
  const sources = [{ file: 'a.css', css: '.a{color:rgb(255 0 0);padding:7px}' }];
  const draft: DraftToken[] = [
    { id: 'p', name: '--brand', level: 'primitive', light: 'color:#ff0000' },
    { id: 'q', name: '--inset', level: 'primitive', light: 'spacing:7px' },
  ];
  const migration = planTokenMigration(sources, organizeTokens(sources), draft);
  const next = migration
    .preview(
      [
        [0, 0],
        [1, 0],
      ],
      'a.css',
    )
    .changes.map(({ file, content }) => ({ file, css: content }));
  expect(analyzeTokens(next).usage).toMatchObject({ variables: 2, literals: 0, percent: 100 });
  expect(exportTokens(organizeTokens(next), draft, 'css')).toEqual(
    exportTokens(organizeTokens(sources), draft, 'css'),
  );
});

const gap: DraftToken[] = [
  { id: 'a', name: '--inset', level: 'primitive', light: 'custom:spacing:8px' },
  { id: 'b', name: '--space-card', level: 'semantic', light: 'a' },
];
function migrate(css: string, file = 'card.scss') {
  const sources = [
    { file, css },
    { file: 'tokens.css', css: '' },
  ];
  return planTokenMigration(sources, organizeTokens(sources), gap);
}

test.each(['card.css', 'card.scss'])(
  'keeps nested declaration offsets, order, conditions and priority in %s',
  (file) => {
    const css =
      '\uFEFF@layer cards {\r\n.card { /* ♥ */ padding: 8px !important;\r\n  &:hover {gap:8px}\r\n  @media (width > 400px) {margin: 8px; & .inner{gap:8px}}\r\n}}\r\n';
    const migration = migrate(css, file);
    expect(migration.sites.map((s) => s.selector)).toEqual([
      '@layer cards > .card',
      '@layer cards > .card > &:hover',
      '@layer cards > .card > @media (width > 400px)',
      '@layer cards > .card > @media (width > 400px) > & .inner',
    ]);
    expect(migration.targets).toMatchObject([
      { name: '--inset', level: 'primitive', light: { value: '8px' } },
      { name: '--space-card', level: 'semantic', light: { ref: '--inset', value: '8px' } },
    ]);
    const { changes, patch } = migration.preview(
      migration.sites.map((_, i) => [i, 1]),
      'tokens.css',
    );
    expect(patch.replacements.every((s) => s.contextual)).toBe(true);
    expect(changes[0].content).toBe(css.replaceAll('8px', 'var(--space-card, 8px)'));
    const next = changes.map(({ file, content }) => ({ file, css: content }));
    expect(planTokenMigration(next, organizeTokens(next), gap).sites).toEqual([]);
  },
);

test('SCSS keeps parent and suffix declarations without touching comments or extends', () => {
  const css = '.card{padding:8px; // 8px\n &-red{gap:8px; @extend .base;} }';
  const plan = migrate(css);
  expect(plan.sites.map((s) => s.contextual)).toEqual([true, true]);
  expect(
    plan.preview(
      [
        [0, 0],
        [1, 0],
      ],
      'tokens.css',
    ).changes[0].content,
  ).toBe(
    '.card{padding:var(--inset, 8px); // 8px\n &-red{gap:var(--inset, 8px); @extend .base;} }',
  );
});

test('counts excluded declarations without offering dynamic scopes or Sass property groups', () => {
  const css =
    '.card{padding:8px;padding:9px;gap:$gap; margin:8px 8px; font-size:12px; row-gap:var(--foo);}' +
    '.#{$card}{gap:8px} @if $test {.x{gap:8px}} @media #{$query}{.x{gap:8px}}' +
    '@keyframes pulse{to{gap:8px}} .x{font:{gap:8px}}';
  const plan = migrate(css);
  expect(plan.sites.map((s) => s.compound)).toEqual(['8px 8px']);
  expect(plan.excluded).toEqual({ context: 5, duplicate: 2, dynamic: 1, unmatched: 1, modules: 0 });
  expect(migrate('.a{gap:8px}', 'card.module.scss').excluded.modules).toBe(1);
});

test('discovers literals inside a conditional block inheriting its selector', () => {
  const files = [{ file: 'app.css', css: '.card { @media print { gap: 17px; } }' }];
  const plan = organizeTokens(files);
  expect(plan.entries.map((entry) => entry.key)).toContain('spacing:17px');
  const migration = planTokenMigration(files, plan, [
    { id: 'p', name: '--print-gap', level: 'primitive', light: 'spacing:17px' },
  ]);
  expect(migration.preview([[0, 0]], 'app.css').changes[0].content).toContain(
    '@media print { gap: var(--print-gap, 17px); }',
  );
});
