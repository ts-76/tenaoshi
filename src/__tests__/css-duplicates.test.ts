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
  const root = mkdtempSync(join(tmpdir(), 'tenaoshi-duplicates-'));
  roots.push(root);
  const history = new HistoryStore();
  const mutations = new MutationService(root, {
    onPersist: (diffs, _, ids) => history.push({ description: 'Remove duplicate CSS', diffs }, ids),
  });
  const store = new AnnotationStore(root, mutations);
  return {
    store,
    write: (file: string, text: string) => writeFileSync(join(root, file), text),
    read: (file: string) => readFileSync(join(root, file), 'utf8'),
    undo: () => mutations.restoreHistory('undo', history, 'undo'),
  };
}

test('removes only the selected declaration and restores exact formatting on Undo', async () => {
  const f = fixture();
  const css =
    '\uFEFF/* 前 */\r\n.card { color:red; color:red;\r\n  margin: 1px !important;\r\n  margin:1px!important }';
  f.write('a.css', css);
  const { items } = f.store.cssDuplicates();
  expect(items).toHaveLength(2);
  expect(items[1].earlier).toBe('3:3');
  expect(items[1].later).toBe('4:3');
  const remove = (apply: boolean) => f.store.removeDuplicate(items[1].id!, apply);
  expect((await remove(false))[0].file).toBe('a.css');
  expect(f.read('a.css')).toBe(css);
  await remove(true);
  expect(f.read('a.css')).toBe(css.replace('  margin: 1px !important;\r\n', ''));
  expect((await f.undo()).success).toBe(true);
  expect(f.read('a.css')).toBe(css);
  await remove(false);
  f.write('a.css', css + '/* external */');
  await expect(remove(true)).rejects.toThrow(/changed/);
  expect(f.read('a.css')).toBe(css + '/* external */');
});
test('keeps separated matches read-only and distinguishes fallback, priority, file, selector and conditions', async () => {
  const f = fixture();
  f.write(
    'a.css',
    `
 .a{display:block;display:grid;color:red;/*keep*/ color:red}
 .b{padding:1px;padding:2px;padding:1px}
 .c{color:red!important;color:red}
 @layer a{.d{color:blue}} @layer b{.d{color:blue}}
 @media print{.e{color:red}} @media screen{.e{color:red}}
 .f{gap:1px}.f{gap:1px}
 .g{margin:1px; /* note */ margin:1px}
 @media print{.h{gap:1px}} @media print{.h{gap:1px}}
 `,
  );
  f.write('other.css', '.f{gap:1px}');
  const { items } = f.store.cssDuplicates();
  expect(items.map((i) => i.selector)).toEqual(['.a', '.b', '.f', '.g', '@media print → .h']);
  expect(items.every((i) => i.id === null)).toBe(true);
  await expect(f.store.removeDuplicate('a'.repeat(64), true)).rejects.toThrow(/changed/);
});

test('keeps selector and conditions for direct declarations in nested groups', async () => {
  const f = fixture();
  const css = '.card { @media (min-width: 500px) { color: red; color: red; } }';
  const rest = `
 .card { @media (min-width: 500px) { color: red; } }
 .other { @media (min-width: 500px) { color: red; } }
 .card { @media print { color: red; } }
 .card { @supports (display: grid) { @container (width > 1px) { gap:1px;gap:1px } } }
 @media print { color:red;color:red }
 @font-face { font-family:test;font-family:test }
 `;
  f.write('a.css', css + rest);
  const { items } = f.store.cssDuplicates();
  expect(items.map((i) => i.selector)).toEqual([
    '.card → @media (min-width: 500px)',
    '.card → @media (min-width: 500px)',
    '.card → @supports (display: grid) → @container (width > 1px)',
  ]);
  expect(items[1].id).toBeNull();
  expect(items[2].id).toBeTruthy();
  const id = items[0].id!;
  const [preview] = await f.store.removeDuplicate(id, false);
  expect(
    preview.hunks
      .flatMap((h) => h.lines)
      .filter((l) => l.kind === 'add')
      .map((l) => l.text),
  ).toEqual([css.replace('color: red; ', '')]);
  expect(f.read('a.css')).toBe(css + rest);
  await f.store.removeDuplicate(id, true);
  expect(f.read('a.css')).toBe(css.replace('color: red; ', '') + rest);
});
