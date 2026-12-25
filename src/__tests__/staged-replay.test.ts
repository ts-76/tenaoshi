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
