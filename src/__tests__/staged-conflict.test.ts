import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type WebSocket from 'ws';
import { afterEach, expect, test } from 'vite-plus/test';
import { closeTestProjects, request, startTestProject } from './server-fixture.js';
import type { HistoryReceipt } from '@tenaoshi/core';

afterEach(closeTestProjects);

function staged(
  client: WebSocket,
  ...edits: ReturnType<Awaited<ReturnType<typeof startTestProject>>['edit']>[]
) {
  const draftId = randomUUID();
  client.send(
    JSON.stringify({
      type: 'capture-staged-source',
      draftId,
      files: edits.map(({ file, expectedDigest }) => ({ filePath: file, expectedDigest })),
    }),
  );
  return {
    review: () =>
      request(
        client,
        { type: 'preview-batch', requestId: randomUUID(), edits, draftId },
        'source-preview',
      ),
    apply: (reviewId: string, guided = false) =>
      request(client, { type: 'batch-edit', transactionId: randomUUID(), reviewId, edits, guided }),
  };
}

function cssEdit(property: string, value: string) {
  return { type: 'css-rule', value: { selector: '.card', media: null, property, value } };
}

async function saveGuided(
  client: WebSocket,
  edit: ReturnType<Awaited<ReturnType<typeof startTestProject>>['edit']>,
): Promise<HistoryReceipt> {
  const draft = staged(client, edit);
  const result = await draft.apply((await draft.review()).reviewId, true);
  expect(result.success, result.error).toBe(true);
  return result.historyReceipt;
}

function undoGuided(client: WebSocket, { entryId, revision }: HistoryReceipt) {
  return request(client, {
    type: 'undo',
    transactionId: randomUUID(),
    expectedEntryId: entryId,
    revision,
  });
}

test('guarded Undo restores only the reviewed edit, even after recent typing', async () => {
  const f = await startTestProject();
  const client = await f.connect();
  expect((await request(client, f.edit({ type: 'text', value: 'Prior ' }))).success).toBe(true);
  const prior = f.read();
  const receipt = await saveGuided(client, f.edit({ type: 'text', value: 'Prior g' }));
  const history = await request(client, { type: 'GET_HISTORY' }, 'HISTORY_UPDATE');
  expect(history.currentIndex).toBe(1);
  expect(receipt).toEqual({ entryId: history.stack[1].id, revision: history.revision });
  expect((await undoGuided(client, { ...receipt, entryId: history.stack[0].id })).code).toBe(
    'HISTORY_CONFLICT',
  );
  expect(f.read()).toContain('>Prior g<');
  expect((await undoGuided(client, receipt)).success).toBe(true);
  expect(f.read()).toBe(prior);
});

test('a guided save requires review, and its Undo rejects newer history', async () => {
  const f = await startTestProject();
  const client = await f.connect();
  const other = await f.connect();
  const prior = f.read();
  const unreviewed = await request(client, {
    type: 'batch-edit',
    transactionId: randomUUID(),
    guided: true,
    edits: [f.edit({ type: 'text', value: 'Unreviewed' })],
  });
  expect(unreviewed.code).toBe('STALE_DIGEST');
  expect(f.read()).toBe(prior);
  const receipt = await saveGuided(client, f.edit({ type: 'text', value: 'Guided' }));
  expect((await request(other, f.edit({ type: 'text', value: 'Later' }))).success).toBe(true);
  expect((await undoGuided(client, receipt)).code).toBe('HISTORY_CONFLICT');
  expect(f.read()).toContain('>Later<');
});

test('reviews independent CSS properties and checks the current source again before writing', async () => {
  const f = await startTestProject();
  const client = await f.connect();
  f.write('style.css', '.card { width: 30px; height: 20px; }\n');
  const draft = staged(client, f.edit(cssEdit('width', '40px'), '.card', 'style.css'));
  expect((await draft.review()).reviewId).toBeTruthy();
  f.write('style.css', '.card { width: 30px; height: 25px; }\n');
  const reapply = await draft.review();
  expect(reapply.reviewId).toBeTruthy();
  expect(reapply.conflict).toMatchObject({
    draft: [{ file: 'style.css' }],
    external: [{ file: 'style.css' }],
  });
  expect(reapply.conflict.reason).toBeUndefined();
  const latest = '.card { width: 30px; height: 29px; }\n';
  f.write('style.css', latest);
  expect((await draft.apply(reapply.reviewId)).error).toContain('STALE_DIGEST');
  expect(f.read('style.css')).toBe(latest);
  expect((await draft.apply((await draft.review()).reviewId)).success).toBe(true);
  expect(f.read('style.css')).toBe(latest.replace('30px', '40px'));
  expect((await request(client, { type: 'undo', transactionId: randomUUID() })).success).toBe(true);
  expect(f.read('style.css')).toBe(latest);
});

test.each([
  ['.card { margin-left: 5px; margin: 20px; }\n', 'overlap'],
  ['.card { margin-left: 7px; }\n', 'overlap'],
  ['.renamed { margin-left: 5px; }\n', 'unmatched'],
  [null, 'missing'],
])('stops CSS overlap or loss of the target (%s)', async (external, reason) => {
  const f = await startTestProject();
  const client = await f.connect();
  f.write('style.css', '.card { margin-left: 5px; }\n');
  const draft = staged(client, f.edit(cssEdit('margin-left', '10px'), '.card', 'style.css'));
  const initial = await draft.review();
  expect(initial.reviewId).toBeTruthy();
  if (external === null) unlinkSync(join(f.root, 'style.css'));
  else f.write('style.css', external);
  const result = await draft.review();
  expect(result).toMatchObject({
    success: true,
    files: [],
    conflict: { file: 'style.css', reason },
  });
  expect(result.reviewId).toBeUndefined();
  expect((await draft.apply(initial.reviewId)).success).toBe(false);
  if (external !== null) expect(f.read('style.css')).toBe(external);
});

test('matches a JSX target after a line shift and preserves a different attribute through Undo', async () => {
  const before = 'const App = () => <main><button title="base">Start</button></main>;\n';
  const f = await startTestProject(before);
  const client = await f.connect();
  const draft = staged(client, f.edit({ type: 'text', value: 'Draft' }));
  expect((await draft.review()).reviewId).toBeTruthy();
  const external = '// moved\n' + before.replace('title="base"', 'title="external"');
  f.write('App.tsx', external);
  const review = await draft.review();
  expect(review.conflict).toBeDefined();
  expect(review.conflict.reason).toBeUndefined();
  expect((await draft.apply(review.reviewId)).success).toBe(true);
  expect(f.read()).toBe(external.replace('>Start<', '>Draft<'));
  expect((await request(client, { type: 'undo', transactionId: randomUUID() })).success).toBe(true);
  expect(f.read()).toBe(external);
});

test.each([
  ['<button>Edited outside</button>', 'overlap'],
  ['<span>Start</span>', 'unmatched'],
  ['<><button>Start</button><button>Start</button></>', 'unmatched'],
])(
  'stops when JSX content overlaps or target identification fails (%s)',
  async (replacement, reason) => {
    const before = 'const App = () => <main><button>Start</button></main>;\n';
    const f = await startTestProject(before);
    const client = await f.connect();
    const draft = staged(client, f.edit({ type: 'text', value: 'Draft' }));
    const original = await draft.review();
    expect(original.reviewId).toBeTruthy();
    const external = before.replace('<button>Start</button>', replacement);
    f.write('App.tsx', external);
    const result = await draft.review();
    expect(result.conflict.reason).toBe(reason);
    expect(result.reviewId).toBeUndefined();
    expect((await draft.apply(original.reviewId)).success).toBe(false);
    expect(f.read()).toBe(external);
  },
);

test('a Git branch switch invalidates approval even with byte-identical source', async () => {
  const before = 'const App = () => <button>Start</button>;\n';
  const f = await startTestProject(before);
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', f.root, ...args], { stdio: 'pipe' });
  git('init', '-b', 'main');
  git('add', 'App.tsx');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-m',
    'Fixture',
  );
  const client = await f.connect();
  const draft = staged(client, f.edit({ type: 'text', value: 'Draft' }));
  const initial = await draft.review();
  expect(initial.reviewId).toBeTruthy();
  git('switch', '-c', 'other');
  expect((await draft.apply(initial.reviewId)).error).toContain('The Git checkout changed');
  const result = await draft.review();
  expect(result.conflict).toMatchObject({ reason: 'branch', external: [] });
  expect(result.reviewId).toBeUndefined();
  expect(f.read()).toBe(before);
});

test.each([
  ['font-size', '12px', '16px'],
  ['overflow-x', 'auto', 'hidden'],
  ['inset-inline-start', '1px', '2px'],
  ['grid-template-columns', '1fr', '2fr'],
])('reapplies %s across an independent color change', async (property, from, to) => {
  const f = await startTestProject();
  const client = await f.connect();
  const before = `.card { ${property}: ${from}; color: red; }\n`;
  f.write('style.css', before);
  const draft = staged(client, f.edit(cssEdit(property, to), '.card', 'style.css'));
  expect((await draft.review()).reviewId).toBeTruthy();
  const external = before.replace('red', 'blue');
  f.write('style.css', external);
  const review = await draft.review();
  expect(review.reviewId).toBeTruthy();
  expect((await draft.apply(review.reviewId)).success).toBe(true);
  expect(f.read('style.css')).toBe(external.replace(from, to));
});

test.each(['key', 'id'])(
  'refuses to retarget a draft when a dynamic JSX %s changes',
  async (name) => {
    const before = `const App = () => <button ${name}={first.id}>Start</button>;\n`;
    const f = await startTestProject(before);
    const client = await f.connect();
    const draft = staged(client, f.edit({ type: 'text', value: 'Draft' }));
    expect((await draft.review()).reviewId).toBeTruthy();
    const external = before.replace('first.id', 'second.id');
    f.write('App.tsx', external);
    const review = await draft.review();
    expect(review.conflict.reason).toBe('unmatched');
    expect(review.reviewId).toBeUndefined();
    expect(f.read()).toBe(external);
  },
);

test('does not transfer a draft to a new sibling after an identity change', async () => {
  const before = 'const App = () => <main><button>Buy</button></main>;\n';
  const f = await startTestProject(before);
  const client = await f.connect();
  const draft = staged(
    client,
    f.edit({ type: 'style', authoringRepresentation: 'tailwind', value: { width: '24px' } }),
  );
  expect((await draft.review()).reviewId).toBeTruthy();
  const external = before.replace('<button>Buy', '<button id="buy">Buy</button><button>Sell');
  f.write('App.tsx', external);
  const review = await draft.review();
  expect(review.conflict.reason).toBe('unmatched');
  expect(review.reviewId).toBeUndefined();
  expect(f.read()).toBe(external);
});

test.each([
  ['font-size', '12px', '16px', 'font-weight: 700'],
  ['padding-left', '1px', '2px', 'padding-right: 5px'],
  ['grid-template-columns', '1fr', '2fr', 'gap: 4px'],
])('allows an independent longhand alongside %s', async (property, from, to, other) => {
  const f = await startTestProject();
  const client = await f.connect();
  const before = `.card { ${property}: ${from}; }\n`;
  f.write('style.css', before);
  const draft = staged(client, f.edit(cssEdit(property, to), '.card', 'style.css'));
  expect((await draft.review()).reviewId).toBeTruthy();
  const external = before.replace('}', other + '; }');
  f.write('style.css', external);
  const review = await draft.review();
  expect(review.reviewId).toBeTruthy();
  expect((await draft.apply(review.reviewId)).success).toBe(true);
  expect(f.read('style.css')).toBe(external.replace(from, to));
});

test.each([
  ['padding-left', 'padding'],
  ['padding-left', 'padding-inline-start'],
  ['font-size', 'font'],
  ['grid-template-columns', 'grid-template'],
  ['gap', 'grid-gap'],
])('keeps shorthand or alias conflicts for %s and %s', async (property, other) => {
  const f = await startTestProject();
  const client = await f.connect();
  const before = `.card { ${property}: 10px; }\n`;
  f.write('style.css', before);
  const draft = staged(client, f.edit(cssEdit(property, '20px'), '.card', 'style.css'));
  expect((await draft.review()).reviewId).toBeTruthy();
  f.write('style.css', before.replace('}', other + ': initial; }'));
  const review = await draft.review();
  expect(review.conflict.reason).toBe('overlap');
  expect(review.reviewId).toBeUndefined();
});

test('keeps the missing file reason for a large deletion', async () => {
  const f = await startTestProject();
  const client = await f.connect();
  f.write('style.css', '.card { width: 30px; }\n' + '/* line */\n'.repeat(300));
  const draft = staged(client, f.edit(cssEdit('width', '40px'), '.card', 'style.css'));
  expect((await draft.review()).reviewId).toBeTruthy();
  unlinkSync(join(f.root, 'style.css'));
  const review = await draft.review();
  expect(review).toMatchObject({
    success: true,
    conflict: { reason: 'missing', file: 'style.css', external: [], externalOmitted: true },
  });
  expect(review.reviewId).toBeUndefined();
});
