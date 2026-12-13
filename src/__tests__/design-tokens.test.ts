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
