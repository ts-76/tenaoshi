import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { AnnotationStore } from '../../packages/server/src/annotation-store.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { MutationService } from '../../packages/server/src/mutation-service.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'tenaoshi-tokens-'));
  roots.push(root);
  const history = new HistoryStore();
  const mutations = new MutationService(root, {
    onPersist: (diffs, _, ids) => history.push({ description: 'Change token', diffs }, ids),
  });
  const store = new AnnotationStore(root, mutations);
  return {
    store,
    write: (file: string, text: string) => writeFileSync(join(root, file), text),
    read: (file: string) => readFileSync(join(root, file), 'utf8'),
    undo: () => mutations.restoreHistory('undo', history, 'undo'),
  };
}
test('separates one rule from shared CSS and restores the exact source', async () => {
  const f = fixture();
  const css = ':root { --accent: #123456; }\n.a {color: var(--accent)}\n.b {color: var(--accent)}';
  f.write('a.css', css);
  const scan = f.store.designTokens();
  const shared = scan.definitions[0].id!;
  const local = scan.uses['--accent'][1].id!;
  expect((await f.store.editToken(local, '#fff', false))[0].file).toBe('a.css');
  expect(f.read('a.css')).toBe(css);
  await f.store.editToken(local, '#fff', true);
  expect(f.read('a.css')).toBe(css.replace('.b {color: var(--accent)}', '.b {color: #fff}'));
  await expect(f.store.editToken(shared, '#abc', true)).rejects.toThrow(/changed/);
  expect((await f.undo()).success).toBe(true);
  expect(f.read('a.css')).toBe(css);
  await f.store.editToken(shared, '#abc', true);
  expect(f.read('a.css')).toBe(css.replace('#123456', '#abc'));
});
test('keeps dynamic and scoped definitions read-only and rejects malformed values', async () => {
  const f = fixture();
  f.write('a.css', ':root{--a:var(--b);--b:calc(1rem + 1px);--c:2px}.dark{--c:4px}');
  const { definitions } = f.store.designTokens();
  expect(definitions.map((d) => !!d.id)).toEqual([false, false, true, false]);
  for (const value of ['#fff', '1px;color:red', 'url(a)', '12'])
    await expect(f.store.editToken(definitions[2].id!, value, true)).rejects.toThrow();
});
test('edits static Tailwind v3 and v4 tokens and individual JSX literals', async () => {
  const f = fixture();
  f.write(
    'tailwind.config.js',
    "module.exports = {theme:{extend:{colors:{brand:'#abc',runtime:getColor()}}}}",
  );
  f.write('theme.css', '@theme { --spacing-card: 2rem; }');
  f.write('App.tsx', 'export const App = () => <div className="bg-brand p-card" />');
  const { definitions, uses } = f.store.designTokens();
  const token = (name: string) => definitions.find((d) => d.name === name)!;
  expect(token('--color-runtime').id).toBeNull();
  await f.store.editToken(token('--color-brand').id!, '#112233', true);
  expect(f.read('tailwind.config.js')).toContain("brand:'#112233',runtime:getColor()");
  await f.store.editToken(token('--spacing-card').id!, '3rem', true);
  expect(f.read('theme.css')).toBe('@theme { --spacing-card: 3rem; }');
  await f.store.editToken(uses['utility:--spacing-card'][0].id!, '8px', true);
  expect(f.read('App.tsx')).toContain('className="bg-brand p-[8px]"');
});

test('edits the v3 TypeScript template without removing satisfies Config', async () => {
  const f = fixture();
  const source =
    "import type { Config } from 'tailwindcss';\nexport default { content: [], theme: { extend: { colors: { brand: '#abc' } } }, plugins: [] } satisfies Config;";
  f.write('tailwind.config.ts', source);
  const token = f.store.designTokens().definitions[0];
  expect(token.name).toBe('--color-brand');
  await f.store.editToken(token.id!, '#234', true);
  expect(f.read('tailwind.config.ts')).toBe(source.replace('#abc', '#234'));
  expect((await f.undo()).success).toBe(true);
  expect(f.read('tailwind.config.ts')).toBe(source);
});

test('unmatched CSS and JSX references do not exhaust the findings budget', () => {
  const f = fixture();
  f.write(
    'App.tsx',
    'export const App=()=> <>' +
      '<div className="p-4 m-2 text-sm bg-white" />'.repeat(501) +
      '<div className="bg-brand" /></>',
  );
  f.write('styles.css', '.card{color:var(--other)}'.repeat(2001) + '@theme {--color-brand:#abc}');
  const scan = f.store.designTokens();
  expect(scan.limited).toBe(false);
  expect(scan.definitions.map((d) => d.name)).toEqual(['--color-brand']);
  expect(Object.keys(scan.uses)).toEqual(['utility:--color-brand']);
  expect(scan.uses['utility:--color-brand']).toHaveLength(1);
});

test('reviews and applies zero as a length for the Tailwind v4 spacing multiplier', async () => {
  const f = fixture();
  f.write('theme.css', '@theme {--spacing: 0.25rem;}');
  const { id } = f.store.designTokens().definitions[0];
  const preview = await f.store.editToken(id!, '0', false);
  expect(JSON.stringify(preview)).toContain('--spacing: 0px');
  await f.store.editToken(id!, '0', true);
  expect(f.read('theme.css')).toBe('@theme {--spacing: 0px;}');
});

test('finds literal class candidates across routes and reports incomplete scans', () => {
  const f = fixture();
  f.write('home.tsx', '<div className="card featured"><p className="card-title"/></div>');
  f.write('solid.jsx', '<main class="card title"/>');
  f.write('other.jsx', '\n<aside className={"card"} />');
  f.write('unknown.tsx', '<div className={dynamic} />');
  f.write('big.tsx', ' '.repeat(513 * 1024));
  const impact = f.store.classImpact('card');
  expect(impact.sites.map((s) => s.file + ':' + s.line).sort()).toEqual([
    'home.tsx:1',
    'other.jsx:2',
    'solid.jsx:1',
  ]);
  expect(impact.skipped).toBe(1);
  expect(f.store.classImpact('constructor').sites).toEqual([]);
  f.write('many.jsx', '<>' + '<p className="card"/>'.repeat(2001) + '</>');
  expect(f.store.classImpact('card')).toMatchObject({ limited: true, sites: { length: 2000 } });
});

test('requires matching root definitions and replaces exactly one literal with Undo', async () => {
  const f = fixture();
  const root = ':root{--a:#ABC;--b:#aabbcc;--pad:12px}';
  const css = '.a{color: /* keep */ #abc !important; padding:12px} .b{color:#abc; width:12px}';
  f.write('app.css', root + css);
  const { migrations, choices, definitions } = f.store.designTokens();
  expect(migrations.map((m) => m.value)).toEqual(['#abc', '12px', '#abc']);
  const [a, b, pad] = definitions.map((d) => d.id!);
  expect(choices[migrations[0].key]).toEqual([a, b]);
  const migrate = (apply: boolean) => f.store.migrateToken(migrations[0].id!, b, apply);
  await expect(f.store.migrateToken(migrations[0].id!, pad, true)).rejects.toThrow(/changed/);
  expect((await migrate(false))[0].file).toBe('app.css');
  expect(f.read('app.css')).toBe(root + css);
  await migrate(true);
  expect(f.read('app.css')).toBe(root + css.replace('#abc', 'var(--b)'));
  expect((await f.undo()).success).toBe(true);
  expect(f.read('app.css')).toBe(root + css);
  await f.store.migrateToken(migrations[1].id!, pad, true);
  expect(f.read('app.css')).toBe(root + css.replace('12px', 'var(--pad)'));
});
test('excludes ambiguous definitions and refuses drift on either side of a migration', async () => {
  const f = fixture();
  const root = ':root{--pad:1rem}';
  const css = '.a{margin:1rem}';
  f.write('app.css', root + css);
  const { migrations, definitions } = f.store.designTokens();
  const migrate = (apply: boolean) =>
    f.store.migrateToken(migrations[0].id!, definitions[0].id!, apply);
  await migrate(false);
  for (const extra of [
    '.dark{--pad:2rem}',
    ':root{--pad:1rem}',
    '@property --pad{syntax:"*";inherits:false}',
    '@media print{:root{--pad:3rem}}',
  ]) {
    f.write('other.css', extra);
    expect(f.store.designTokens().migrations).toEqual([]);
    await expect(migrate(true)).rejects.toThrow(/changed/);
  }
  f.write('other.css', '');
  f.write('app.css', root + '/* edit */' + css);
  await expect(migrate(true)).rejects.toThrow(/changed/);
  f.write('app.css', root + css + '/* edit */');
  await expect(migrate(true)).rejects.toThrow(/changed/);
  expect(f.read('app.css')).toBe(root + css + '/* edit */');
});

test('never offers or accepts a matching token from another page', async () => {
  const f = fixture();
  const css = ':root{--local:12px}.a{padding:12px;margin:16px}';
  f.write('app.css', css);
  f.write('other.css', ':root{--other:12px;--margin:16px}');
  const { migrations, choices, definitions } = f.store.designTokens();
  const other = definitions.find((d) => d.name === '--other')!.id!;
  const [site] = migrations;
  for (const apply of [false, true])
    await expect(f.store.migrateToken(site.id!, other, apply)).rejects.toThrow(/changed/);
  expect(migrations).toHaveLength(1);
  expect(choices[site.key]).toEqual([definitions.find((d) => d.name === '--local')!.id]);
  expect(f.read('app.css')).toBe(css);
});

test('excludes escaped CSS redefinitions and registrations without hiding unrelated tokens', () => {
  const f = fixture();
  f.write('app.css', ':root{--space:12px;--safe:8px}.a{padding:12px;margin:8px}');
  for (const css of [
    '.a{--sp\\61 ce:24px}',
    '.a{\\2d\\2d space:24px}',
    '@property --sp\\000061ce{syntax:"<length>";inherits:false;initial-value:4px}',
  ]) {
    f.write('extra.css', css);
    expect(f.store.designTokens().migrations.map((m) => m.value)).toEqual(['8px']);
  }
});

test('matches a final token before whitespace without changing its formatting', async () => {
  const f = fixture();
  const css = ':root { --space: 12px \t\n} .a { padding: 12px }';
  f.write('app.css', css);
  const { migrations, definitions } = f.store.designTokens();
  expect(migrations).toHaveLength(1);
  await f.store.migrateToken(migrations[0].id!, definitions[0].id!, true);
  expect(f.read('app.css')).toBe(css.replace('padding: 12px', 'padding: var(--space)'));
  await f.undo();
  await f.store.editToken(definitions[0].id!, '16px', true);
  expect(f.read('app.css')).toBe(css.replace('12px', '16px'));
});

test('rejects previously valid migration IDs after escaped registration', async () => {
  const f = fixture();
  const css = ':root{--space:12px;--safe:8px}.a{padding:12px;margin:8px}';
  f.write('app.css', css);
  const { migrations, choices } = f.store.designTokens();
  const site = migrations[0];
  const registration =
    '@pr\\6f perty --space { syntax: "<length>"; inherits:false; initial-value:4px }';
  f.write('other.css', registration);
  for (const apply of [false, true])
    await expect(f.store.migrateToken(site.id!, choices[site.key][0], apply)).rejects.toThrow(
      /changed/,
    );
  f.write('app.css', registration + css);
  expect(f.store.designTokens().migrations.map((m) => m.value)).toEqual(['8px']);
  expect(f.read('app.css')).toBe(registration + css);
});
