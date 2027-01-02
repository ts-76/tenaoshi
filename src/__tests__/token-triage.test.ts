import { expect, test } from 'vite-plus/test';
import {
  addTriagedTokens,
  countReplaceable,
  organizeTokens,
  planTokenMigration,
  tokenSuitsProperty,
  triageTokens,
  variableTokens,
} from '../../packages/token-discovery/src/index.js';
import { startingSelection } from '../../packages/overlay/src/react-editor/token-picks.js';

function scan(css: string, options?: Parameters<typeof triageTokens>[1]) {
  const sources = [{ file: 'app.css', css }];
  const { candidates } = triageTokens(sources, options);
  return {
    sources,
    plan: organizeTokens(sources),
    candidates,
    find: (key: string) => candidates.find((item) => item.key === key),
  };
}

test('replaces literals only with global variables made for the same purpose', () => {
  const { find } = scan(
    ':root{--surface:#fff;--gap:20px;--brand:#078568}.dark{--night:#123456}' +
      '.a{background:#fff;color:#078568;padding:20px;font-size:20px;border-radius:20px}' +
      '.b{background:white;color:#fff;border-color:#078568;padding:20px;fill:#123456}',
  );
  expect(find('color:#078568')).toMatchObject({ action: 'reuse', variable: '--brand', suited: 2 });
  // White text is not a surface, even though the values match.
  expect(find('color:#ffffff')).toMatchObject({ action: 'reuse', suited: 2 });
  expect(find('color:#ffffff')?.sites).toHaveLength(3);
  expect(find('spacing:20px')).toMatchObject({ action: 'decide', reason: 'purpose' });
  expect(find('color:#123456')).toMatchObject({ action: 'decide', reason: 'scope' });
  for (const key of ['font-size:20px', 'radius:20px'])
    expect(find(key)).toMatchObject({ action: 'ignore', reason: 'coincidence' });
});

test('does not offer a replacement for values inside a shorthand', () => {
  const { find } = scan(':root{--space-12:12px}.a{padding:12px 14px}.b{margin:0 12px}');
  expect(find('spacing:12px')).toMatchObject({ action: 'decide', reason: 'compound', suited: 0 });
  expect(find('spacing:12px')?.actions).not.toContain('reuse');
});

test('does not replace a variable that changes between themes', () => {
  const { find } = scan(
    ':root{--brand:#078568}.dark{--brand:#22ae89}.a{color:#078568}.b{color:#078568}',
  );
  expect(find('color:#078568')?.action).toBe('decide');
  expect(find('color:#078568')?.actions).not.toContain('reuse');
});

test('separates useful scales from near misses, resets and local values', () => {
  const { find } = scan(
    '.a{padding:0 12px 13px;margin:4px;gap:14px;border-radius:50%;font-size:13px}' +
      '.b{padding:0 12px;margin:4px;gap:14px;border-radius:50%;font-size:13px}' +
      '.c{padding:12px;margin:5px;gap:10px}.d{gap:10px;margin:2em}.e{gap:2em}' +
      '.f{margin:44px;padding:44px}.g{gap:10px}.h{gap:10px}',
  );
  expect(find('spacing:12px')).toMatchObject({ action: 'create', name: '--space-12' });
  expect(find('spacing:10px')).toMatchObject({ action: 'create' });
  // One-off values are listed only next to a value that is already a candidate.
  expect(find('spacing:13px')).toMatchObject({ action: 'merge', target: { value: '12px' } });
  expect(find('spacing:5px')).toMatchObject({ action: 'merge', target: { value: '4px' } });
  expect(find('spacing:14px')).toMatchObject({
    action: 'decide',
    reason: 'scale',
    steps: [{ value: '12px', count: 3 }],
  });
  expect(find('spacing:2em')).toMatchObject({ action: 'decide', reason: 'relative' });
  expect(find('spacing:0')).toMatchObject({ action: 'ignore', reason: 'zero' });
  expect(find('radius:50%')).toMatchObject({ action: 'ignore', reason: 'shape' });
  expect(find('spacing:44px')).toMatchObject({ action: 'ignore', reason: 'local' });
});

test('surfaces one-off shades of a repeated color but not tints of white', () => {
  const { find } = scan(
    '.a{color:#078568;background:#fff}.b{color:#078568;background:#fff}.c{color:#047f64;background:#f6fbfa}',
  );
  expect(find('color:#047f64')).toMatchObject({ action: 'merge', target: { value: '#078568' } });
  expect(find('color:#f6fbfa')).toBeUndefined();
  // The shade stays visible after every literal of the main color became a variable.
  const adopted = scan(
    ':root{--brand:#078568}.a{color:var(--brand, #078568)}.b{color:var(--brand, #078568)}.c{color:#047f64}',
  );
  expect(adopted.find('color:#047f64')).toMatchObject({
    action: 'merge',
    target: { value: '#078568', name: '--brand' },
  });
});

test('names tokens by size and purpose without taking existing or Tailwind names', () => {
  const css =
    ':root{--space-8:9px}body{color:#1d2b39;background:#f5f7f9}.a{color:#1d2b39;background:#f5f7f9;font-size:12px;border-radius:6px;padding:8px;font-weight:600}' +
    '.b{font-size:13px;border-radius:6px;padding:8px;font-weight:600}.c{font-size:12px}.d{font-size:13px}.e{font-size:13px}';
  const { find, candidates } = scan(css);
  expect(find('color:#1d2b39')?.name).toBe('--color-text');
  expect(find('color:#f5f7f9')?.name).toBe('--color-background');
  expect(find('font-size:13px')?.name).toBe('--font-size-md');
  expect(find('font-size:12px')?.name).toBe('--font-size-sm');
  expect(find('radius:6px')?.name).toBe('--radius-md');
  expect(find('spacing:8px')?.name).toBe('--space-8-2');
  expect(new Set(candidates.map((item) => item.name)).size).toBe(candidates.length);
  const tailwind = scan('@import "tailwindcss";' + css);
  expect(tailwind.find('radius:6px')?.name).toBe('--app-radius-md');
  expect(tailwind.find('font-weight:600')?.name).toBe('--app-font-weight-semibold');
});

test('keeps comparing against sizes that already became variables', () => {
  const { find } = scan(
    ':root{--space-4:4px;--radius-md:8px}.a{gap:var(--space-4, 4px);margin:6px}.b{padding:6px;margin:8px}.c{margin:9px}',
  );
  expect(find('spacing:6px')).toMatchObject({
    action: 'decide',
    reason: 'scale',
    steps: [{ value: '4px', variable: '--space-4' }, { value: '8px' }],
  });
  // A radius variable does not make a one-off 8px margin a target.
  expect(find('spacing:9px')).toBeUndefined();
});

test('leaves Tailwind utilities alone', () => {
  const sources = [
    { file: 'A.jsx', css: '<div className="p-4"><b className="p-4" /></div>' },
    { file: 'app.css', css: '@import "tailwindcss";' },
  ];
  const { candidates } = triageTokens(sources);
  expect(candidates.length).toBeGreaterThan(0);
  for (const item of candidates)
    expect(item).toMatchObject({ action: 'ignore', reason: 'utility', actions: ['ignore'] });
});

test('keeps a saved choice only while it is available', () => {
  const css = '.a{padding:14px}.b{padding:14px}';
  const choose = (action: 'ignore' | 'reuse') =>
    scan(css, { choices: { 'spacing:14px': { action } } }).find('spacing:14px');
  expect(choose('ignore')).toMatchObject({ action: 'ignore', recommended: 'create' });
  expect(choose('reuse')).toMatchObject({ action: 'create' });
});

test('adds names and merges to a valid draft and marks them as drafted', () => {
  const css = '.a{padding:12px;gap:13px}.b{padding:12px;gap:13px}';
  const { plan, find } = scan(css);
  const { target } = find('spacing:13px')!;
  const draft = addTriagedTokens(
    plan,
    [],
    [
      { key: 'spacing:13px', name: '', target },
      { key: 'spacing:12px', name: '--space-md' },
    ],
  );
  expect(draft).toEqual([
    {
      id: 't0',
      name: '--space-md',
      level: 'primitive',
      light: 'spacing:12px',
      merge: ['spacing:13px'],
    },
  ]);
  expect(addTriagedTokens(plan, draft, [{ key: 'spacing:13px', name: '', target }])).toEqual(draft);
  const next = scan(css, { draft });
  expect(next.find('spacing:12px')).toMatchObject({ drafted: true, name: '--space-md' });
  expect(next.find('spacing:13px')).toMatchObject({
    drafted: true,
    target: { name: '--space-md' },
  });
  expect(() =>
    addTriagedTokens(plan, draft, [{ key: 'spacing:13px', name: '--space-md' }]),
  ).toThrow(/consolidation/);
});

test('matches a variable name to the property it describes', () => {
  expect(tokenSuitsProperty('--color-text-muted', 'color', 'color')).toBe(true);
  expect(tokenSuitsProperty('--color-text-muted', 'color', 'background')).toBe(false);
  expect(tokenSuitsProperty('--gap', 'spacing', 'column-gap')).toBe(true);
  expect(tokenSuitsProperty('--gap', 'spacing', 'padding')).toBe(false);
  expect(tokenSuitsProperty('--brand', 'color', 'background')).toBe(true);
});

test('reports how many uses a new token can replace', () => {
  const sources = [
    { file: 'app.css', css: '.a{padding:12px 16px;gap:8px}.b{padding:12px 16px;margin:8px 0}' },
    { file: 'Card.vue', css: '<style>.c{font-size:18px}.d{font-size:18px}</style>' },
  ];
  const { candidates } = triageTokens(sources);
  const find = (key: string) => candidates.find((item) => item.key === key);
  // Discover counts only whole declarations. Migrate can review shorthand components.
  for (const [key, count] of [
    ['spacing:12px', 0],
    ['spacing:16px', 0],
    ['spacing:8px', 1],
  ] as const) {
    expect(find(key)?.action).toBe('create');
    expect(countReplaceable(find(key)!)).toBe(count);
  }
  // Vue styles are readable, but the migration does not write them.
  expect(find('font-size:18px')?.replaceable ?? []).toEqual([]);
});

test('replaces only the picked values when several share a token', () => {
  const { sources, plan, find } = scan(
    ':root{--gap:20px}.a{padding:12px;margin:13px;gap:20px}.b{padding:12px;margin:20px}',
  );
  const { target } = find('spacing:13px')!;
  const draft = addTriagedTokens(plan, [], [{ key: 'spacing:13px', name: '', target }]);
  const migration = planTokenMigration(sources, plan, [
    ...draft,
    ...variableTokens(plan, ['--gap']),
  ]);
  const replaced = (chosen?: { key: string; name: string }[]) =>
    [...startingSelection(migration, chosen).keys()].map((i) => migration.sites[i].before);
  expect(replaced([{ key: 'spacing:13px', name: target!.name }])).toEqual(['13px']);
  expect(replaced([{ key: 'spacing:12px', name: target!.name }])).toEqual(['12px', '12px']);
  // The variable is meant for gaps, so the margin with the same value stays.
  expect(replaced([{ key: 'spacing:20px', name: '--gap' }])).toEqual(['20px']);
  expect(replaced()).toEqual(['12px', '13px', '20px', '12px']);
});

test('counts the same uses that the migration selects for the current name', () => {
  const { sources, plan, find } = scan('.a{color:#123456}.b{background-color:#123456}');
  const item = find('color:#123456')!;
  expect(item).toMatchObject({ action: 'create', name: '--color-surface' });
  const count = (name: string) => {
    const draft = addTriagedTokens(plan, [], [{ key: item.key, name }]);
    const migration = planTokenMigration(sources, plan, draft);
    const selected = startingSelection(migration, [{ key: item.key, name }]).size;
    expect(countReplaceable(item, name)).toBe(selected);
    return selected;
  };
  expect(countReplaceable(item)).toBe(1);
  expect(['--color-surface', '--color-text', '--color-border', '--brand'].map(count)).toEqual([
    1, 1, 0, 2,
  ]);
  // An existing variable counts by its own name, not by the name of a new token.
  const existing = scan(':root{--brand:#123456}.a{color:#123456}.b{background-color:#123456}');
  const reused = existing.find('color:#123456')!;
  expect(reused.action).toBe('reuse');
  expect(countReplaceable(reused)).toBe(2);
});

test('follows the name rules of arbitrary utilities', () => {
  const sources = [
    { file: 'app.css', css: ':root{color:red}' },
    { file: 'A.jsx', css: 'export const A = () => <div className="gap-[12px]" />;' },
    { file: 'B.jsx', css: 'export const B = () => <div className="gap-[12px]" />;' },
  ];
  const plan = organizeTokens(sources);
  const item = triageTokens(sources, { plan }).candidates.find(
    ({ key }) => key === 'spacing:12px',
  )!;
  for (const [name, count] of [
    ['--space-12', 2],
    // Tailwind reads the underscore as a space.
    ['--space_card', 0],
  ] as const) {
    const draft = addTriagedTokens(plan, [], [{ key: item.key, name }]);
    const migration = planTokenMigration(sources, plan, draft);
    expect(startingSelection(migration, [{ key: item.key, name }]).size).toBe(count);
    expect(countReplaceable(item, name)).toBe(count);
  }
});

test('never offers merges that contradict each other', () => {
  const uses = (color: string, count: number, name: string) =>
    Array.from({ length: count }, (_, i) => `.${name}${i}{color:${color}}`).join('');
  const { plan, candidates, find } = scan(
    uses('#122334', 2, 'a') + uses('#132435', 3, 'b') + uses('#142536', 4, 'c'),
  );
  // The middle shade aligns with the last one, so nothing aligns with the middle shade.
  expect(find('color:#132435')?.target?.value).toBe('#142536');
  expect(find('color:#122334')?.target?.value).toBe('#142536');
  const merges = candidates.flatMap(({ key, target }) =>
    target ? [{ key, name: '', target }] : [],
  );
  expect(merges).toHaveLength(2);
  expect(addTriagedTokens(plan, [], merges)).toMatchObject([
    { light: 'color:#142536', merge: merges.map(({ key }) => key) },
  ]);
});

test('compares a dense palette without repeating the same searches', () => {
  // Every shade is close to every other one, so a naive search visits all chains.
  const css = Array.from({ length: 40 }, (_, i) => {
    const digits = ((i * 37) % 125).toString(5).padStart(3, '0');
    const color = '#' + [...digits].map((digit) => 4 + digit).join('');
    return Array.from({ length: i + 2 }, (_, j) => `.c${i}-${j}{color:${color}}`).join('');
  }).join('');
  const targets = scan(css).candidates.flatMap(({ target }) => (target ? [target.key] : []));
  expect(targets).toHaveLength(39);
  expect(new Set(targets).size).toBe(1);
});
