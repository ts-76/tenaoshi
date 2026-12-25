import { expect, test } from 'vite-plus/test';
import { createStagedChanges } from '../../packages/overlay/src/react-editor/staged.js';

test('a replacement at the same coordinates does not receive text during conflict recovery', async () => {
  const messages: object[] = [];
  const draft = createStagedChanges({
    postToPreview: (message) => messages.push(message),
    capture() {},
    release() {},
    async apply() {},
    async requestPreview() {
      return {
        success: true,
        files: [],
        conflict: { draft: [], external: [], reason: 'unmatched' },
      };
    },
  });
  draft.setMode('staged');
  await draft.stage(
    {
      file: 'App.tsx',
      line: 1,
      column: 1,
      expectedDigest: 'base',
      change: { type: 'text', value: 'Draft' },
    },
    { source: 'App.tsx:1:1', instanceId: 'save' },
  );
  draft.replay(() => 'save-remounted');
  expect(messages).toHaveLength(2);
  draft.invalidateReview();
  draft.replay(() => 'delete');
  const review = draft.review();
  draft.replay(() => 'delete');
  await review;
  draft.replay(() => 'delete');
  expect(messages).toHaveLength(2);
  expect(draft.getSnapshot().count).toBe(1);
});

test('a clean review retries skipped text replay once against the latest rendered tree', async () => {
  const messages: object[] = [];
  const draft = createStagedChanges({
    postToPreview: (message) => messages.push(message),
    capture() {},
    release() {},
    async apply() {},
    async requestPreview() {
      return { success: true, files: [], reviewId: 'clean' };
    },
  });
  draft.setMode('staged');
  const stage = () =>
    draft.stage(
      {
        file: 'App.tsx',
        line: 1,
        column: 1,
        expectedDigest: 'base',
        change: { type: 'text', value: 'Draft' },
      },
      { source: 'App.tsx:1:1', instanceId: 'original' },
    );
  await stage();
  draft.invalidateReview();
  const review = draft.review();
  let mounted = 'first';
  draft.replay(() => mounted);
  expect(messages).toHaveLength(1);
  mounted = 'current';
  await review;
  expect(messages).toHaveLength(2);
  expect(messages.at(-1)).toMatchObject({ instanceId: 'current', value: 'Draft' });
  await draft.review();
  expect(messages).toHaveLength(2);

  const pending = draft.review();
  draft.replay(() => 'discarded');
  draft.discard();
  await pending;
  await stage();
  const count = messages.length;
  await draft.review();
  expect(messages).toHaveLength(count);
});
