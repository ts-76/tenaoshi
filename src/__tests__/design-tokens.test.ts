import { buildTheme, suggestTokenDraft } from '../../packages/token-discovery/src/index.js';
import { componentLibrary, insertComponent } from '../../packages/server/src/component-library.js';
import { ProjectPaths } from '../../packages/server/src/project-paths.js';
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
    root,
    restart: () => new AnnotationStore(root, mutations),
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

test('discovers repeated CSS without definitions and reports unreadable sheets', () => {
  const f = fixture();
  const css = '.button{padding:16px}';
  f.write('a.css', css);
  f.write('b.module.css', '.card{gap:16px}');
  f.write('broken.css', '.broken {');
  f.write('ignored.tsx', 'const styles = ".other {margin:16px}"');
  f.write('.hidden.css', '.hidden{gap:16px}');
  const result = f.store.discoverTokens();
  expect(result.skipped).toBe(1);
  expect(result.candidates).toHaveLength(1);
  expect(result.candidates[0].sites.map((site) => site.file).sort()).toEqual([
    'a.css',
    'b.module.css',
  ]);
  expect(f.read('a.css')).toBe(css);
});

test('collects mixed discovery sources and keeps duplicate removal restricted to CSS', () => {
  const f = fixture();
  f.write('theme.scss', '$size: 12px; .label {font-size:12px;font-size:12px}');
  f.write('Label.tsx', 'const el = <Label style={{fontSize:12}}/>');
  f.write('Page.jsx', '<main className="text-[12px]"/>');
  const { candidates } = f.store.discoverTokens();
  expect(candidates[0].sites).toHaveLength(4);
  expect(candidates[0].definitions[0].property).toBe('$size');
  expect(f.store.cssDuplicates().items).toEqual([]);
});

test('reviews a saved draft against all sources and undoes the entire selection together', async () => {
  const f = fixture();
  const theme = '﻿:root { --base: 8px; }\r\n';
  const a = '.a { padding: 8px !important; margin:8px 8px }';
  const b = '.b { gap:8px }';
  f.write('theme.css', theme);
  f.write('a.css', a);
  f.write('b.css', b);
  const { revision } = f.store.saveTokenDraft(f.store.organizeTokens().revision, [
    { id: 'p', level: 'primitive', name: '--base', light: 'spacing:8px' },
    { id: 's', level: 'semantic', name: '--inset', light: 'p' },
  ]);
  const { snapshot, sites } = f.store.scanTokenMigration(revision);
  expect(sites).toHaveLength(3);
  const input = {
    revision,
    snapshot,
    destination: 'theme.css',
    choices: sites.map((_, i): [number, number] => [i, 1]),
  };
  const preview = await f.store.migrateDraft(input);
  expect(preview.files).toHaveLength(3);
  expect(f.read('a.css')).toBe(a);
  const apply = { ...input, review: preview.review! };
  await expect(f.store.migrateDraft({ ...apply, choices: [[0, 0]] })).rejects.toThrow(/changed/);
  await expect(f.store.migrateDraft({ ...input, destination: '../other.css' })).rejects.toThrow(
    /selection/,
  );
  f.write('b.css', b + '/* edited */');
  await expect(f.store.migrateDraft(apply)).rejects.toThrow(/changed/);
  expect(f.read('theme.css')).toBe(theme);
  f.write('b.css', b);
  await f.store.migrateDraft(apply);
  expect(f.read('a.css')).toBe(a.replaceAll('8px', 'var(--inset, 8px)'));
  expect(f.read('b.css')).toBe(b.replace('8px', 'var(--inset, 8px)'));
  expect(f.read('theme.css')).toContain(theme + '\r\n:root');
  expect(f.read('theme.css')).toContain('--inset: var(--base);');
  expect(f.store.scanTokenMigration(f.store.organizeTokens().revision).sites).toHaveLength(0);
  expect((await f.undo()).success).toBe(true);
  expect(f.read('a.css')).toBe(a);
  expect(f.read('b.css')).toBe(b);
  expect(f.read('theme.css')).toBe(theme);
});

test('reviews coverage across CSS, JSX and SCSS, then restores the exact files', async () => {
  const f = fixture();
  const originals = {
    'theme.css': '.box {padding:8px}',
    'Panel.tsx': 'export const Panel=()=> <div style={{margin:8}} className="p-[8px]" />;',
    'a.scss': '// note\n.a {gap:8px;}',
  };
  for (const [file, content] of Object.entries(originals)) f.write(file, content);
  const { revision } = f.store.saveTokenDraft(f.store.organizeTokens().revision, [
    { id: 'p', level: 'primitive', name: '--inset', light: 'spacing:8px' },
  ]);
  const before = f.store.auditTokenDraft(revision);
  expect(before.coverage).toEqual({ total: 4, covered: 0, percent: 0 });
  const { snapshot, sites } = f.store.scanTokenMigration(revision);
  const input = {
    revision,
    snapshot,
    destination: 'theme.css',
    choices: sites.map((_, i): [number, number] => [i, 0]),
  };
  const preview = await f.store.migrateDraft(input);
  expect(preview.coverage).toEqual({
    before: before.coverage,
    after: { covered: 4, total: 4, percent: 100 },
  });
  await f.store.migrateDraft({ ...input, review: preview.review! });
  expect(f.store.auditTokenDraft(f.store.organizeTokens().revision).coverage).toEqual(
    preview.coverage!.after,
  );
  expect(f.read('Panel.tsx')).toContain('p-[var(--inset,8px)]');
  expect((await f.undo()).success).toBe(true);
  for (const [file, content] of Object.entries(originals)) expect(f.read(file)).toBe(content);
});

test('dashboard separates usage from coverage and refreshes after partial or stale scans', () => {
  const f = fixture();
  f.write(
    'a.css',
    '.card { padding:8px; margin:var(--other); gap:var(--inset) } :root{--inset:8px}',
  );
  f.write('b.css', '.b { padding:8px }');
  const initial = f.store.tokenDashboard();
  expect(initial.summary).toMatchObject({
    sources: 2,
    usage: { covered: 2, total: 4 },
    audit: null,
    error: null,
  });
  const draft = [{ id: 'a', name: '--inset', level: 'primitive' as const, light: 'spacing:8px' }];
  const proposal = f.store.saveTokenDraft(initial.organizer.revision, draft, true);
  expect(f.store.tokenDashboard().summary.audit).toBeNull();
  f.store.saveTokenDraft(proposal.revision, draft);
  const current = f.store.tokenDashboard();
  expect(current.summary.audit).toMatchObject({
    health: 50,
    graph: [{ name: '--inset', sites: [{ file: 'a.css', line: 1 }] }],
    coverage: { covered: 1, total: 4, percent: 25 },
    findings: 3,
    issues: { literal: 2, unknown: 1 },
    migrations: 2,
    hotspots: [{ file: 'a.css' }, { file: 'b.css' }],
  });
  f.write('b.css', '.broken {');
  expect(f.store.tokenDashboard().summary).toMatchObject({
    skipped: 1,
    audit: { migrations: null, health: null },
  });
  f.write('a.css', '.card {padding:7px}');
  const stale = f.store.tokenDashboard();
  expect(stale.summary.audit).not.toBeNull();
  expect(stale.summary.error).toBeNull();
  expect(stale.organizer.draft).toEqual([{ ...draft[0], light: 'custom:spacing:8px' }]);
});

test('extracts selected JSX instances with local props and children, fencing review and Undo', async () => {
  const f = fixture();
  const source =
    'export function Form({save,label}: Props){return <><button className="cta" style={{padding:8}} onClick={save}>{label}</button><button className="cta" style={{padding:8}}>Cancel</button><button className="cta" style={{padding:8}} /></>}';
  f.write('Form.tsx', source);
  f.write(
    'Other.jsx',
    'export const Other=()=> <button className="cta" style={{padding:8}}>Other</button>',
  );
  const { revision } = f.store.saveTokenDraft(f.store.organizeTokens().revision, [
    { id: 'p', level: 'primitive', name: '--inset', light: 'spacing:8px' },
  ]);
  const { snapshot, components } = f.store.auditTokenDraft(revision);
  const indices = components[0].sites.flatMap((s, i) => (s.file === 'Form.tsx' ? [i] : []));
  const other = components[0].sites.findIndex((s) => s.file === 'Other.jsx');
  const input = {
    revision,
    snapshot,
    group: 0,
    indices: indices.slice(0, 2),
    name: 'ActionButton',
  };
  await expect(f.store.extractCandidate({ ...input, name: 'Form' })).rejects.toThrow(
    /already used/,
  );
  await expect(
    f.store.extractCandidate({ ...input, indices: [indices[0], other] }),
  ).rejects.toThrow(/one file/);
  await expect(
    f.store.extractCandidate({ ...input, indices: [indices[0], indices[0]] }),
  ).rejects.toThrow(/at least two/);
  const { review, files } = await f.store.extractCandidate(input);
  expect(files?.[0].file).toBe('Form.tsx');
  expect(f.read('Form.tsx')).toBe(source);
  await expect(f.store.extractCandidate({ ...input, review, indices })).rejects.toThrow(
    /Review again/,
  );
  f.write('Form.tsx', source + ' // changed');
  await expect(f.store.extractCandidate({ ...input, review })).rejects.toThrow(/changed/);
  f.write('Form.tsx', source);
  await f.store.extractCandidate({ ...input, review });
  const updated = f.read('Form.tsx');
  expect(updated).toContain(
    '<ActionButton onClick={save}>{label}</ActionButton><ActionButton>Cancel</ActionButton><button className="cta"',
  );
  expect(updated).toContain(
    'function ActionButton(props: import("react").ComponentPropsWithoutRef<"button">)',
  );
  expect(updated).toContain('<button className="cta" style={{padding:8}} {...props} />');
  expect((await f.undo()).success).toBe(true);
  expect(f.read('Form.tsx')).toBe(source);
});
test('rejects refs and unnamed variants and preserves JSX without TypeScript syntax', async () => {
  const f = fixture();
  f.write(
    'app.jsx',
    'export const App=()=> <><span className="tag" ref={r}/><span className="tag"/><span className="tag"/></>',
  );
  f.write('s.css', 'a{gap:8px}');
  const { revision } = f.store.saveTokenDraft(f.store.organizeTokens().revision, [
    { id: 'a', level: 'primitive', name: '--space', light: 'spacing:8px' },
  ]);
  const { snapshot } = f.store.auditTokenDraft(revision);
  const input = { snapshot, revision, group: 0, name: 'Tag', indices: [0, 1] };
  await expect(f.store.extractCandidate(input)).rejects.toThrow(/attributes/);
  const valid = { ...input, indices: [1, 2] };
  const { review } = await f.store.extractCandidate(valid);
  await f.store.extractCandidate({ ...valid, review });
  expect(f.read('app.jsx')).toContain('function Tag(props)');
  f.write(
    'app.jsx',
    'export const App=()=> <><span style={{color:"red",gap:8,padding:4}}/><span style={{color:"blue",gap:8,padding:4}}/></>',
  );
  const current = f.store.organizeTokens();
  await expect(
    f.store.extractCandidate({
      ...input,
      revision: current.revision,
      snapshot: f.store.auditTokenDraft(current.revision).snapshot,
    }),
  ).rejects.toThrow(/identical/);
});

test('extracts named numeric variants, preserving handlers, repeated values and review identity', async () => {
  const f = fixture();
  const code =
    'export function Buttons({save}:Props){return <><button className="cta" style={{padding:8,gap:4}} onClick={save}>Save</button><button className="cta" style={{padding:16,gap:4}} disabled>Next</button><button className="cta" style={{padding:8,gap:4}} /></>}';
  f.write('Buttons.tsx', code);
  const { revision } = f.store.saveTokenDraft(f.store.organizeTokens().revision, [
    { id: 'p', name: '--space', level: 'primitive', light: 'spacing:8px' },
  ]);
  const { components, snapshot } = f.store.auditTokenDraft(revision);
  const group = components.findIndex((c) => c.variantIndex === 1);
  const input = {
    revision,
    snapshot,
    group,
    indices: [1, 2, 0],
    name: 'Button',
    variants: { prop: 'size' as const, labels: ['lg', 'sm'] },
  };
  for (const labels of [['lg', 'lg'], ['x'], ['bad"', 'ok']])
    await expect(
      f.store.extractCandidate({ ...input, variants: { prop: 'size', labels } }),
    ).rejects.toThrow(/distinct/);
  await expect(f.store.extractCandidate({ ...input, indices: [0, 2] })).rejects.toThrow(/distinct/);
  const { review } = await f.store.extractCandidate(input);
  expect(f.read('Buttons.tsx')).toBe(code);
  await expect(
    f.store.extractCandidate({
      ...input,
      review,
      variants: { prop: 'variant', labels: ['lg', 'sm'] },
    }),
  ).rejects.toThrow(/Review again/);
  await f.store.extractCandidate({ ...input, review });
  const result = f.read('Buttons.tsx');
  expect(result).toContain(
    '<Button size="sm" onClick={save}>Save</Button><Button size="lg" disabled>Next</Button><Button size="sm" />',
  );
  expect(result).toContain('size: "lg" | "sm"');
  expect(result).toContain('"lg": 16,');
  expect(result).toContain('"sm": 8,');
  expect(result).toContain('padding:variants[size],gap:4');
  expect((await f.undo()).success).toBe(true);
  expect(f.read('Buttons.tsx')).toBe(code);
});
test('class variants keep JSX syntax, reject conflicting props and preserve decoded strings', async () => {
  const f = fixture();
  f.write(
    'Card.jsx',
    'export const Cards=()=> <><div className="a&amp;b" style={{padding:8,gap:4}} tone="alert"/><div className="c" style={{padding:8,gap:4}} /></>',
  );
  const { revision } = f.store.saveTokenDraft(f.store.organizeTokens().revision, [
    { id: 'p', name: '--space', level: 'primitive', light: 'spacing:8px' },
  ]);
  const { snapshot } = f.store.auditTokenDraft(revision);
  const input = {
    revision,
    snapshot,
    group: 0,
    indices: [0, 1],
    name: 'Card',
    variants: { prop: 'variant' as const, labels: ['compact', 'regular'] },
  };
  await expect(
    f.store.extractCandidate({ ...input, variants: { ...input.variants, prop: 'tone' } }),
  ).rejects.toThrow(/already in use/);
  const { review } = await f.store.extractCandidate(input);
  await f.store.extractCandidate({ ...input, review });
  const code = f.read('Card.jsx');
  expect(code).toContain('function Card({ variant, ...props })');
  expect(code).toContain('className={variants[variant]}');
  expect(code).toContain('"compact": "a&b"');
  expect(code).not.toContain('as const');
});

test('dashboard records only changed complete metrics and persists across restart and source undo', async () => {
  const f = fixture();
  const css = '.card {padding:8px}';
  f.write('card.css', css);
  expect(f.store.tokenDashboard().history).toEqual([]);
  const initial = f.store.tokenDashboard(true);
  expect(initial.history).toMatchObject([
    { tokens: 0, covered: null, findings: null, total: 1, variables: 0 },
  ]);
  expect(f.store.tokenDashboard(true).history).toEqual(initial.history);
  const draft = [{ id: 'p', name: '--inset', level: 'primitive' as const, light: 'spacing:8px' }];
  const proposal = f.store.saveTokenDraft(initial.organizer.revision, draft, true);
  expect(f.store.tokenDashboard(true).history).toEqual(initial.history);
  const { revision } = f.store.saveTokenDraft(proposal.revision, draft);
  const saved = f.store.tokenDashboard(true);
  expect(saved.history[1]).toMatchObject({
    health: 50,
    tokens: 1,
    covered: 0,
    findings: 1,
    total: 1,
  });
  expect(saved.organizer.revision).toBe(revision);
  expect(f.restart().tokenDashboard().history).toEqual(saved.history);
  const { snapshot } = f.store.scanTokenMigration(revision);
  const input = {
    revision,
    snapshot,
    destination: 'card.css',
    choices: [[0, 0] as [number, number]],
  };
  const { review } = await f.store.migrateDraft(input);
  await f.store.migrateDraft({ ...input, review });
  const migrated = f.store.tokenDashboard(true);
  expect(migrated.history[2]).toMatchObject({
    health: 100,
    tokens: 1,
    covered: 1,
    total: 1,
    variables: 1,
    findings: 0,
  });
  expect((await f.undo()).success).toBe(true);
  const restored = f.store.tokenDashboard(true);
  expect(restored.history).toHaveLength(4);
  expect(restored.history[3]).toMatchObject({ tokens: 1, covered: 0, total: 1, findings: 1 });
  expect(f.read('card.css')).toBe(css);
  expect(JSON.stringify(restored.history)).not.toContain('card.css');
  f.write('card.css', '.card {padding:9px}');
  const drifted = f.store.tokenDashboard(true);
  expect(drifted.history.slice(0, 4)).toEqual(restored.history);
  expect(drifted.history[4]).toMatchObject({ health: 0, tokens: 1, findings: 1 });
  expect(f.store.tokenDashboard(true).history).toEqual(drifted.history);
  f.write('card.css', css);
  f.write('bad.css', 'a{');
  expect(f.store.tokenDashboard(true).history).toEqual(drifted.history);
  expect(fixture().store.tokenDashboard().history).toEqual([]);
});
test('history retains the newest 100 samples without blocking the dashboard when locked', () => {
  const f = fixture();
  for (let i = 0; i < 102; i++) {
    f.write('s.css', '.a{' + 'margin:1px;'.repeat(i + 1) + '}');
    f.store.tokenDashboard(true);
  }
  const entries = f.store.tokenDashboard().history;
  expect(entries).toHaveLength(100);
  expect(entries[0].total).toBe(3);
  expect(entries[99].total).toBe(102);
  f.write('.tenaoshi-annotations.json.lock', String(process.pid));
  f.write('s.css', '.other{margin:2px}');
  const result = f.store.tokenDashboard(true);
  expect(result.historyError).toBe(true);
  expect(result.history).toEqual(entries);
  expect(result.summary.usage.total).toBe(1);
});

test('reviews two axes as a reusable sibling, inserts with explicit props and undoes both edits', async () => {
  const f = fixture();
  const code =
    '"use client";\nexport const Demo=()=> <>' +
    ['red', 'blue']
      .flatMap((c) =>
        [8, 16].map(
          (x) => '<button style={{color:"' + c + '",padding:' + x + ',gap:4}}>Go</button>',
        ),
      )
      .join('') +
    '</>';
  f.write('Demo.tsx', code);
  const { revision } = f.store.saveTokenDraft(f.store.organizeTokens().revision, [
    { id: 'a', name: '--inset', level: 'primitive', light: 'spacing:8px' },
  ]);
  const { components, snapshot } = f.store.auditTokenDraft(revision);
  const input = {
    revision,
    snapshot,
    group: components.findIndex((c) => c.secondIndex === 1),
    indices: [0, 1, 2, 3],
    name: 'Choice',
    separate: true,
    variants: { prop: 'tone' as const, labels: ['danger', 'info'] },
    second: { prop: 'size' as const, labels: ['sm', 'lg'] },
  };
  await expect(f.store.extractCandidate({ ...input, second: input.variants })).rejects.toThrow(
    /distinct/,
  );
  await expect(f.store.extractCandidate({ ...input, second: undefined })).rejects.toThrow(
    /identical/,
  );
  const { files, review } = await f.store.extractCandidate(input);
  expect(files).toHaveLength(2);
  expect(() => f.read('Choice.tsx')).toThrow();
  f.write('Choice.tsx', '// existing');
  await expect(f.store.extractCandidate({ ...input, review })).rejects.toThrow();
  expect(f.read('Choice.tsx')).toBe('// existing');
  rmSync(join(f.root, 'Choice.tsx'));
  await f.store.extractCandidate({ ...input, review });
  expect(f.read('Demo.tsx')).toContain('"use client";\nimport { Choice } from "./Choice";');
  expect(f.read('Demo.tsx')).toContain('<Choice tone="info" size="lg">Go</Choice>');
  expect(f.read('Choice.tsx')).toContain('color:variants[tone],padding:options[size],gap:4');
  const paths = new ProjectPaths(f.root);
  const choice = componentLibrary(paths, 'Page.tsx').components.find((c) => c.name === 'Choice')!;
  expect(choice.reason).toBeUndefined();
  const added = insertComponent(paths, 'Page.tsx', '<main/>', { line: 1, column: 1 }, choice);
  expect(added.content).toContain('<Choice tone="danger" size="sm" />');
  expect((await f.undo()).success).toBe(true);
  expect(f.read('Demo.tsx')).toBe(code);
  expect(f.read('Choice.tsx')).toBe('');
});

test('dashboard compares only an explicit project baseline and retains history on invalid data', () => {
  const f = fixture();
  f.write('a.css', '.a{padding:8px}');
  f.store.saveTokenDraft(f.store.organizeTokens().revision, [
    { id: 's', name: '--space', level: 'primitive', light: 'spacing:8px' },
  ]);
  const first = f.store.tokenDashboard(true);
  expect(first.drift).toBeNull();
  f.write('token-baseline.json', JSON.stringify(first.summary.audit!.baseline));
  f.write('a.css', '.a{padding:8px;gap:11px}');
  const next = f.store.tokenDashboard(true);
  expect(next.drift).toMatchObject({ added: [{ property: 'gap' }], unchanged: 1, regressed: true });
  f.write('token-baseline.json', '{}');
  expect(f.store.tokenDashboard(true)).toMatchObject({
    baselineError: true,
    history: next.history,
    drift: null,
  });
});

test('setup survives restart and opens export and migration without touching sources', () => {
  const f = fixture();
  const css = '.a{gap:8px;color:#888;background:white}.b{gap:8px}';
  f.write('app.css', css);
  const initial = f.store.organizeTokens();
  const tokens = buildTheme(initial.plan, suggestTokenDraft(initial.plan), '#365acf');
  const { revision } = f.store.saveTokenDraft(initial.revision, tokens);
  const reopened = f.restart();
  expect(reopened.organizeTokens().draft).toEqual(tokens);
  expect(reopened.tokenDashboard().summary.accessibility.findings).toHaveLength(1);
  expect(reopened.exportTokenDraft(revision, 'css').files[0].content).toContain(
    '--brand-action: #365acf',
  );
  expect(reopened.scanTokenMigration(revision).sites.length).toBeGreaterThanOrEqual(2);
  expect(f.read('app.css')).toBe(css);
});

test('saved governance participates in revision checks, audit and export after restart', () => {
  const f = fixture();
  const css = ':root{--old:red;--new:blue}.x{color:var(--old)}';
  f.write('theme.css', css);
  const tokens = [
    { id: 'old', name: '--old', level: 'primitive' as const, light: 'color:#ff0000' },
    { id: 'next', name: '--new', level: 'primitive' as const, light: 'color:#0000ff' },
  ];
  const before = f.store.saveTokenDraft(f.store.organizeTokens().revision, tokens);
  const policy = {
    naming: 'kebab-case' as const,
    deprecated: { '--old': '--new' },
    exceptions: [],
  };
  const { revision } = f.store.saveTokenDraft(before.revision, tokens, false, policy);
  expect(revision).not.toBe(before.revision);
  const store = f.restart();
  expect(store.organizeTokens()).toMatchObject({ revision, policy });
  expect(store.auditTokenDraft(revision).governance?.violations).toMatchObject([
    { issue: 'deprecated', token: '--old' },
  ]);
  expect(JSON.parse(store.exportTokenDraft(revision, 'audit').files[0].content).policy).toEqual(
    policy,
  );
  expect(() => store.saveTokenDraft(before.revision, tokens, false, null)).toThrow(/changed/);
  expect(() => store.saveTokenDraft(revision, [tokens[0]])).toThrow(/policy/);
  expect(store.organizeTokens().revision).toBe(revision);
  store.saveTokenDraft(revision, tokens, false, null);
  expect(store.organizeTokens().policy).toBeNull();
  expect(f.read('theme.css')).toBe(css);
});

test('all brands survive restart and participate in revision checks while CSS uses the active draft', () => {
  const f = fixture();
  const first = f.store.organizeTokens();
  const tokens = buildTheme(first.plan, [], '#365acf');
  const brands = {
    active: 'Primary',
    others: [{ name: 'Ocean', tokens: buildTheme(first.plan, [], '#00aabb'), policy: null }],
  };
  const saved = f.store.saveTokenDraft(first.revision, tokens, false, null, brands);
  const store = f.restart();
  expect(store.organizeTokens()).toMatchObject({ brands, revision: saved.revision });
  const css = store.exportTokenDraft(saved.revision, 'css').files[0].content;
  expect(css).toContain('#365acf');
  expect(css).not.toContain('#00aabb');
  const site = store.exportTokenDraft(saved.revision, 'site').files[0].content;
  expect(site).toContain('Primary');
  expect(site).not.toContain('#00aabb');
  const renamed = { ...brands, active: 'Base' };
  const next = store.saveTokenDraft(saved.revision, tokens, false, null, renamed);
  expect(next.revision).not.toBe(saved.revision);
  expect(() => store.saveTokenDraft(saved.revision, tokens)).toThrow(/changed/);
  expect(() =>
    store.saveTokenDraft(next.revision, tokens, false, null, { ...brands, active: 'Ocean' }),
  ).toThrow(/Duplicate/);
  store.saveTokenDraft(next.revision, tokens);
  expect(f.restart().organizeTokens().brands).toEqual(renamed);
});

test('saved versions survive restart, reject outdated heads and retain the newest 50', () => {
  const f = fixture();
  const first = f.store.organizeTokens();
  const tokens = buildTheme(first.plan, [], '#365acf');
  const { revision } = f.store.saveTokenDraft(first.revision, tokens);
  expect(() => f.store.saveTokenVersion(first.revision, '1.0.0', null)).toThrow();
  f.store.saveTokenVersion(revision, '1.0.0', null);
  expect(() => f.store.saveTokenVersion(revision, '1.0.1', null)).toThrow();
  expect(() => f.store.saveTokenVersion(revision, '1.0.0', '1.0.0')).toThrow();
  for (let i = 1; i <= 50; i++) f.store.saveTokenVersion(revision, '1.0.' + i, '1.0.' + (i - 1));
  const restored = f.restart().organizeTokens();
  expect(restored.versions).toHaveLength(50);
  expect(restored.versions[0].version).toBe('1.0.1');
  expect(restored.versions.at(-1)).toMatchObject({ version: '1.0.50', project: { tokens } });
  expect(restored.revision).toBe(revision);
});

test('component adoption records independent changes, preserves unavailable samples and survives restart', () => {
  const f = fixture();
  const use = '<Button/>';
  const candidate = '<button className="cta"/>';
  f.write('Button.tsx', 'export const Button=()=> <button className="cta"/>');
  const refresh = (body: string) => {
    f.write('Page.tsx', 'import {Button} from "./Button"; const Page=()=> <>' + body + '</>');
    return f.store.tokenDashboard(true).history;
  };
  expect(refresh(candidate)[0].adoption).toEqual({ uses: 0, candidates: 1 });
  expect(refresh(use + candidate)[1].adoption).toEqual({ uses: 1, candidates: 1 });
  expect(refresh(use + candidate)).toHaveLength(2);
  expect(refresh(use)[2].adoption).toEqual({ uses: 1, candidates: 0 });
  expect(refresh(use + use)[3].adoption).toEqual({ uses: 2, candidates: 0 });
  const history = refresh('');
  expect(history[4].adoption).toBeNull();
  expect(JSON.stringify(history)).not.toContain('Button');
  expect(f.restart().tokenDashboard().history).toEqual(history);
});

test('saved typography remains auditable and exportable after adopting plain CSS variables', () => {
  const f = fixture();
  const rule = 'font-size:16px;font-weight:600;line-height:1.5';
  f.write('a.css', '.a{' + rule + '}.b{' + rule + '}');
  const initial = f.store.organizeTokens();
  const tokens = suggestTokenDraft(initial.plan);
  const type = tokens.find((row) => row.light.startsWith('typography:'))!;
  expect(type).toBeDefined();
  const saved = f.store.saveTokenDraft(initial.revision, tokens);
  const css = f.store.exportTokenDraft(saved.revision, 'css').files[0].content;
  f.write('theme.css', css);
  const refs = ['font-size', 'font-weight', 'line-height']
    .map((prop) => prop + ':var(' + type.name + '-' + prop + ')')
    .join(';');
  f.write('a.css', '.a{' + refs + '}.b{' + refs + '}');
  const store = f.restart();
  const { summary, organizer } = store.tokenDashboard(true);
  expect(summary.error).toBeNull();
  expect(summary.audit?.coverage.covered).toBe(6);
  expect(store.exportTokenDraft(organizer.revision, 'css').files[0].content).toBe(css);
  expect(() =>
    store.saveTokenDraft(organizer.revision, [{ ...type, light: 'font-size:99px' }]),
  ).toThrow(/Missing scale/);
});

test('applies an existing variable from Discover without saving a draft', async () => {
  const f = fixture();
  f.write('theme.css', ':root{--surface:#fff}\n');
  const css = '.a{background:#fff}\n.b{color:#fff}\n';
  f.write('a.css', css);
  const { candidates, revision } = f.store.discoverTokens();
  expect(candidates[0]).toMatchObject({ action: 'reuse', variable: '--surface', suited: 1 });
  const variables = ['--surface'];
  const { snapshot, sites } = f.store.scanTokenMigration(revision, variables);
  expect(sites.map((site) => site.property)).toEqual(['background', 'color']);
  const input = {
    revision,
    snapshot,
    variables,
    destination: 'theme.css',
    choices: [[0, 0]] as [number, number][],
  };
  // The review belongs to this variable selection, not to the saved draft.
  await expect(f.store.migrateDraft({ ...input, variables: ['--other'] })).rejects.toThrow();
  const { review } = await f.store.migrateDraft(input);
  expect(f.read('a.css')).toBe(css);
  await f.store.migrateDraft({ ...input, review });
  expect(f.read('a.css')).toBe('.a{background:var(--surface, #fff)}\n.b{color:#fff}\n');
  expect(f.store.organizeTokens().draft).toEqual([]);
  expect(() => f.store.scanTokenMigration(revision, variables)).toThrow(/Reopen Discover/);
});

test('saves a changed recommendation and clears it when it is restored', () => {
  const f = fixture();
  f.write('a.css', '.a{gap:14px}.b{gap:14px}');
  expect(f.store.saveTriage([{ key: 'spacing:14px', action: 'ignore' }]).candidates[0].action).toBe(
    'ignore',
  );
  expect(f.store.discoverTokens().candidates[0].action).toBe('ignore');
  expect(
    f.store.saveTriage([{ key: 'spacing:14px', action: 'create' }]).candidates[0],
  ).toMatchObject({
    action: 'create',
    recommended: 'create',
  });
  expect(() => f.store.saveTriage([{ key: 'spacing:14px', action: 'reuse' }])).toThrow(
    /Reopen Discover/,
  );
  expect(() => f.store.saveTriage([{ key: 'spacing:15px', action: 'ignore' }])).toThrow(
    /Reopen Discover/,
  );
});

test('keeps agent suggestions separate until the user adopts them', () => {
  const f = fixture();
  f.write('a.css', '.a{gap:14px;padding:12px;margin:2em}.b{gap:14px;padding:12px;margin:2em}');
  const { revision, candidates } = f.store.discoverTokens();
  const reason = 'Card spacing';
  const suggestion = { key: 'spacing:2em', action: 'ignore' as const, reason };
  expect(() => f.store.proposeTriage('0'.repeat(64), [suggestion])).toThrow(/changed/);
  expect(() => f.store.proposeTriage(revision, [{ ...suggestion, action: 'reuse' }])).toThrow(
    /Use: create/,
  );
  expect(() => f.store.proposeTriage(revision, [suggestion, suggestion])).toThrow(/one action/);
  const named = {
    key: 'spacing:12px',
    action: 'create' as const,
    name: '--space-card',
    reason,
  };
  f.store.proposeTriage(revision, [suggestion, named]);
  expect(f.store.agentResults()).toEqual({
    advice: 2,
    adviceAt: expect.any(Number),
    proposal: false,
  });
  const pending = f.store.discoverTokens();
  expect(pending.candidates).toEqual(candidates);
  expect(pending.advice).toHaveLength(2);
  const adopted = f.store.resolveAdvice(['spacing:12px'], true);
  expect(adopted.candidates.find((c) => c.key === 'spacing:12px')).toMatchObject({
    action: 'create',
    name: '--space-card',
  });
  expect(adopted.advice.map((row) => row.key)).toEqual(['spacing:2em']);
  const dismissed = f.store.resolveAdvice(['spacing:2em'], false);
  expect(dismissed.advice).toEqual([]);
  expect(dismissed.candidates.find((c) => c.key === 'spacing:2em')?.action).toBe('decide');
  expect(f.read('a.css')).toContain('gap:14px');
});

test('reviews saved tokens and existing variables together', () => {
  const f = fixture();
  f.write('a.css', ':root{--surface:#fff}.a{background:#fff;gap:12px}.b{gap:12px}');
  const { revision } = f.store.saveTokenDraft(f.store.organizeTokens().revision, [
    { id: 'p', level: 'primitive', name: '--space-12', light: 'spacing:12px' },
  ]);
  const options = (names?: string[]) =>
    f.store.scanTokenMigration(revision, names).sites.flatMap((site) => site.options);
  expect(options()).toEqual(['--space-12', '--space-12']);
  expect(options(['--surface'])).toEqual(['--surface', '--space-12', '--space-12']);
});

test('suggests the stylesheet that already defines global variables', () => {
  const f = fixture();
  f.write('a.css', '.a{gap:12px}');
  f.write('theme.css', ':root{--surface:#fff}');
  const { revision } = f.store.saveTokenDraft(f.store.organizeTokens().revision, [
    { id: 'p', level: 'primitive', name: '--space-12', light: 'spacing:12px' },
  ]);
  expect(f.store.scanTokenMigration(revision).home).toBe('theme.css');
});
