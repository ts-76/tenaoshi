import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { AnnotationStore } from '../../packages/server/src/annotation-store.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { MutationService } from '../../packages/server/src/mutation-service.js';

const roots: string[] = [];
const original = 'export const Panel = () => <button>Before</button>;\n';
const replacement = 'export const Panel = () => <section><button>After</button></section>;\n';

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tenaoshi-annotations-')));
  roots.push(root);
  const file = join(root, 'Panel.tsx');
  writeFileSync(file, original);
  const history = new HistoryStore();
  const mutations = new MutationService(root, {
    onPersist: (diffs, _operations, ids) =>
      history.push({ description: 'Apply source', diffs }, ids),
  });
  const store = new AnnotationStore(root, mutations);
  const anchor = {
    url: '/',
    x: 10,
    y: 30,
    viewportWidth: 800,
    viewportHeight: 600,
    source: file + ':1:28',
  };
  return { root, file, history, mutations, store, anchor, read: () => readFileSync(file, 'utf8') };
}

afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

test('limits pending summaries after filtering while preserving full batch and note order', () => {
  const { root, store } = fixture();
  const createdAt = '2026-01-01T00:00:00Z';
  const batches = Array.from({ length: 102 }, (_, i) => ({
    id: 'batch-' + i,
    createdAt,
    ids: ['second-' + i, 'first-' + i],
  }));
  const annotations = batches.flatMap(({ id: batchId, ids }, i) => [
    { id: ids[1], batchId, status: 'done' },
    { id: ids[0], batchId, status: i === 0 ? 'done' : i === 1 ? 'running' : 'queued' },
  ]);
  writeFileSync(
    join(root, '.tenaoshi-annotations.json'),
    JSON.stringify({ version: 1, annotations, batches }),
  );

  const pending = store.pendingBatches();
  expect(pending.map((batch) => batch.id)).toEqual(batches.slice(1).map((batch) => batch.id));
  expect(pending[0].annotations.map((note) => note.id)).toEqual(batches[1].ids);
  expect(store.pendingSummaries()).toEqual(
    batches.slice(1, 101).map(({ id }) => ({ batchId: id, createdAt, annotationCount: 2 })),
  );
});

test('retains draft comments, batches on demand, and reviews, applies and undoes a code proposal', async () => {
  const f = fixture();
  const note = f.store.create('Wrap the action in a section', f.anchor);
  const second = f.store.create('Confirm the mobile behavior', f.anchor);
  expect(f.store.pendingBatches()).toEqual([]);
  expect(note.anchor.source).toBe('Panel.tsx:1:28');
  const { batchId } = f.store.submit([note.id, second.id]);
  expect(f.store.submit([note.id, second.id]).batchId).toBe(batchId);
  expect(f.store.pendingBatches()).toHaveLength(1);
  expect(f.store.begin(batchId).annotations.map((item) => item.status)).toEqual([
    'running',
    'running',
  ]);
  const { file, expectedDigest } = f.store.readSource(batchId, 'Panel.tsx');
  const results = [
    { id: note.id, status: 'done' as const, message: 'Wrapped the action.' },
    { id: second.id, status: 'needs_review' as const, message: 'Confirm in the target browser.' },
  ];
  f.store.report(batchId, results, [{ file, expectedDigest, content: replacement }]);
  expect(new AnnotationStore(f.root, f.mutations).list().map((item) => item.status)).toEqual([
    'done',
    'needs_review',
  ]);
  expect((await f.store.review(batchId)).map((item) => item.file)).toEqual(['Panel.tsx']);
  expect(f.read()).toBe(original);
  await f.store.apply(batchId);
  await f.store.apply(batchId);
  expect(f.read()).toBe(replacement);
  expect(f.store.list().map((item) => item.status)).toEqual(['applied', 'needs_review']);
  expect(f.history.getState().stack).toHaveLength(1);
  const restored = await f.mutations.restoreHistory('undo-annotation', f.history, 'undo');
  expect(restored.success).toBe(true);
  expect(f.read()).toBe(original);
});

test('rejects applying a proposal after the underlying source changed', async () => {
  const f = fixture();
  const note = f.store.create('Change structure', f.anchor);
  const { batchId } = f.store.submit([note.id]);
  const { file, expectedDigest } = f.store.readSource(batchId, 'Panel.tsx');
  f.store.report(
    batchId,
    [{ id: note.id, status: 'done', message: 'Proposed' }],
    [{ file, expectedDigest, content: replacement }],
  );
  await f.store.review(batchId);
  writeFileSync(f.file, '// changed externally\n' + original);
  await expect(f.store.apply(batchId)).rejects.toThrow(/STALE_DIGEST/);
  expect(f.read()).toBe('// changed externally\n' + original);
  expect(f.store.list()[0].status).toBe('done');
});

test('recovers from an overlap across reports using a new combined batch', async () => {
  const f = fixture();
  const notes = ['Rename', 'Relabel'].map((text) => f.store.create(text, f.anchor));
  const { batchId } = f.store.submit(notes.map((note) => note.id));
  const base = f.store.readSource(batchId, 'Panel.tsx');
  const results = notes.map((note) => ({
    id: note.id,
    status: 'done' as const,
    message: note.text,
  }));
  const changes = notes.map((note) => ({
    ...base,
    annotationId: note.id,
    content: original.replace('Before', note.text),
  }));
  expect(() => f.store.report(batchId, results, changes)).toThrow(
    /Submit one combined replacement/,
  );
  f.store.report(batchId, [results[0]], [changes[0]]);
  expect(() => f.store.report(batchId, [results[1]], [changes[1]])).toThrow(
    /needs_review.*new batch/,
  );
  f.store.report(batchId, [
    { ...results[1], status: 'needs_review', message: 'Combine in a new batch' },
  ]);
  expect((await f.store.reviewGroups(batchId)).map((group) => group.id)).toEqual([notes[0].id]);
  expect(f.read()).toBe(original);
  const followups = notes.map((note) => f.store.create(note.text, note.anchor, note.sourceDigest));
  const next = f.store.submit(followups.map((note) => note.id));
  f.store.report(
    next.batchId,
    followups.map((note) => ({ id: note.id, status: 'done', message: 'Combined' })),
    [{ ...base, content: replacement }],
  );
  await f.store.apply(next.batchId);
  expect(f.read()).toBe(replacement);
  expect((await f.store.reviewGroups(batchId))[0].error).toContain('STALE_DIGEST');
});

test('history restores same-file approvals and reapplication writes a new revision', async () => {
  const f = fixture();
  const ids = ['Rename', 'Retitle'].map((text) => f.store.create(text, f.anchor).id);
  const { batchId } = f.store.submit(ids);
  const base = f.store.readSource(batchId, 'Panel.tsx');
  const changes = ['Panel', 'Before'].map((word, i) => ({
    ...base,
    annotationId: ids[i],
    content: original.replace(word, word + 'Changed'),
  }));
  f.store.report(
    batchId,
    ids.map((id) => ({ id, status: 'done', message: 'Updated' })),
    changes,
  );
  const statuses = () => f.store.list().map((note) => note.status);
  const restore = async (key: string, action: 'undo' | 'redo' | number) =>
    expect(await f.mutations.restoreHistory(key, f.history, action)).toMatchObject({
      success: true,
    });
  await f.store.apply(batchId, [ids[0]]);
  writeFileSync(f.file, '// external\n' + f.read());
  expect(await f.mutations.restoreHistory('blocked', f.history, 'undo')).toMatchObject({
    success: false,
  });
  expect(statuses()).toEqual(['applied', 'done']);
  writeFileSync(f.file, changes[0].content);
  await restore('back', 'undo');
  expect(statuses()).toEqual(['done', 'done']);
  expect((await f.store.reviewGroups(batchId)).map((group) => group.files.length)).toEqual([1, 1]);
  await restore('forward', 'redo');
  expect(statuses()).toEqual(['applied', 'done']);
  expect((await f.store.reviewGroups(batchId))[0].files).toHaveLength(1);
  await restore('back-again', 'undo');
  await f.store.apply(batchId, [ids[0]]);
  expect(f.read()).toBe(changes[0].content);
  await f.store.apply(batchId, [ids[1]]);
  const both = f.read();
  expect(both).toBe(changes[0].content.replace('Before', 'BeforeChanged'));
  await restore('start', -1);
  expect(f.read()).toBe(original);
  expect(statuses()).toEqual(['done', 'done']);
  await restore('end', 1);
  expect(statuses()).toEqual(['applied', 'applied']);
  expect(f.read()).toBe(both);
  await restore('reset', -1);
  await f.store.apply(batchId, [ids[1]]);
  expect(f.read()).toBe(changes[1].content);
  expect(statuses()).toEqual(['done', 'applied']);
});

function cssFixture(
  before = '.card { color: red; /* keep */ padding: 8px; }',
  after = before.replace('red', 'blue').replace('8px', '12px'),
) {
  const f = fixture();
  const sheet = join(f.root, 'app.css');
  writeFileSync(sheet, before);
  const note = f.store.create('Change color and spacing', f.anchor);
  const { batchId } = f.store.submit([note.id]);
  const source = f.store.readSource(batchId, 'app.css');
  f.store.report(
    batchId,
    [{ id: note.id, status: 'done', message: 'Updated' }],
    [{ ...source, content: after }],
  );
  return {
    ...f,
    batchId,
    sheet,
    before,
    after,
    css: () => readFileSync(sheet, 'utf8'),
    groups: () => f.store.reviewGroups(batchId),
    restore: async (direction: 'undo' | 'redo') =>
      expect(
        (await f.mutations.restoreHistory(crypto.randomUUID(), f.history, direction)).success,
      ).toBe(true),
  };
}
test('applies selected CSS only and restores the original proposal through Undo and Redo', async () => {
  const f = cssFixture();
  const [color, space] = await f.groups();
  expect(color.cssPart?.label).toContain('color');
  expect(color.files[0].hunks[0].lines.find((l) => l.kind === 'add')?.text).toBe(
    f.before.replace('red', 'blue'),
  );
  await f.store.apply(f.batchId, [color.id]);
  expect(f.css()).toBe(f.before.replace('red', 'blue'));
  expect(f.store.list()[0].status).toBe('done');
  expect(f.store.getBatch(f.batchId).changes?.[0].content).toBe(f.after);
  expect((await f.groups()).map((g) => g.id)).toEqual([space.id]);
  await expect(f.store.apply(f.batchId, [color.id])).rejects.toThrow(/Selection changed/);
  const reopened = new AnnotationStore(f.root, f.mutations);
  await reopened.apply(f.batchId, [space.id]);
  expect(f.css()).toBe(f.after);
  expect(f.store.list()[0].status).toBe('applied');
  await f.restore('undo');
  expect(f.css()).toBe(f.before.replace('red', 'blue'));
  expect((await f.groups()).map((g) => g.id)).toEqual([space.id]);
  await f.restore('undo');
  expect(f.css()).toBe(f.before);
  expect(await f.groups()).toHaveLength(2);
  await f.restore('redo');
  expect(f.store.list()[0].cssApproval?.applied).toBe(1);
  await f.restore('redo');
  expect(f.css()).toBe(f.after);
  expect(await f.groups()).toHaveLength(0);
});
test('rejects stale partial approvals and keeps dismissed changes out of Redo', async () => {
  const f = cssFixture();
  const [color, space] = await f.groups();
  await f.store.apply(f.batchId, [space.id]);
  const partial = f.css();
  writeFileSync(f.sheet, partial + '/* external */');
  await expect(f.store.apply(f.batchId, [color.id])).rejects.toThrow(/STALE_DIGEST/);
  expect(f.css()).toBe(partial + '/* external */');
  writeFileSync(f.sheet, partial);
  f.store.rejectCss(f.batchId, color.id);
  expect(await f.groups()).toHaveLength(0);
  expect(f.css()).toBe(partial);
  await f.restore('undo');
  expect(f.css()).toBe(f.before);
  expect((await f.groups()).map((g) => g.id)).toEqual([space.id]);
  await f.restore('redo');
  expect(f.css()).toBe(partial);
  expect(f.store.list()[0].cssApproval).toEqual({ applied: 1, total: 2, rejected: 1 });
});
test('allows independent changes across selectors that may match the same element', async () => {
  const f = cssFixture('.card{color:red}.card.featured{padding-left:8px}');
  const groups = await f.groups();
  expect(groups).toHaveLength(2);
  await f.store.apply(f.batchId, [groups[0].id]);
  expect(f.css()).toBe('.card{color:blue}.card.featured{padding-left:8px}');
});
test('keeps dependent proposals atomic and gives a reason', async () => {
  for (const css of [
    '.a{padding:8px;padding-left:8px}',
    '.card{padding:8px}.card.featured{padding-left:12px}',
    '.featured{column-gap:8px}.card{gap:8px}',
    '.card{color:red}.featured{color:red}',
    '.a{--x:8px;padding:var(--x);color:red}',
    '.a{color:red;color:red}',
    '.a{color:red;margin:calc(8px + 1em)}',
  ]) {
    const f = cssFixture(
      css,
      css.replaceAll('12px', '16px').replaceAll('8px', '9px').replaceAll('red', 'blue'),
    );
    const groups = await f.groups();
    expect(groups).toHaveLength(1);
    expect(groups[0].together).toBeTruthy();
    await f.store.apply(f.batchId, [groups[0].id]);
    expect(f.css()).toBe(f.after);
  }
});

test('previews and applies physical padding sides independently', async () => {
  const before = '.card{color:red;padding-left:8px}.card.featured{padding-right:8px}';
  const f = cssFixture(
    before,
    '.card{color:blue;padding-left:12px}.card.featured{padding-right:16px}',
  );
  const groups = await f.groups();
  expect(groups).toHaveLength(3);
  const expected = before.replace('left:8', 'left:12');
  expect(groups[1].files[0].hunks[0].lines.find((l) => l.kind === 'add')?.text).toBe(expected);
  await f.store.apply(f.batchId, [groups[1].id]);
  expect(f.css()).toBe(expected);
  expect((await f.groups()).map((g) => g.id)).toEqual([groups[0].id, groups[2].id]);
});
