import { expect, test } from 'vite-plus/test';
import {
  createStagedChanges,
  stagedEditKey,
  type StagedEdit,
} from '../../packages/overlay/src/react-editor/staged.js';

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

test('recovered CSS edits follow the declaration across value changes and distinguish scopes', () => {
  const key = (property: string, value: string, media: string | null = null) => {
    const edit: StagedEdit = {
      file: 'card.css',
      line: 1,
      column: 1,
      expectedDigest: 'base',
      change: { type: 'css-rule', value: { selector: '.card', property, value, media } },
    };
    return stagedEditKey(edit);
  };
  const width = key('width', '160px');
  expect(key('width', '175px')).toBe(width);
  expect(key('height', '160px')).not.toBe(width);
  expect(key('width', '160px', '(max-width: 480px)')).not.toBe(width);
});

test('incompatible component edits leave the reviewed draft and preview untouched', async () => {
  const file = '/src/Card.vue';
  const base = { file, line: 1, column: 1, expectedDigest: 'base' };
  const css = (selector = '.card', index = 0, line = 2, property = 'width'): StagedEdit => ({
    ...base,
    change: {
      type: 'css-rule',
      value: {
        componentStyle: { ...base, index, line },
        selector,
        media: null,
        property,
        value: '42px',
      },
    },
  });
  const text: StagedEdit = { ...base, change: { type: 'text', value: 'Changed' } };
  const targets: object[] = [];
  const captured: string[] = [];
  const draft = createStagedChanges({
    postToPreview: (message) => targets.push(message),
    capture: (id) => captured.push(id),
    release() {},
    async apply() {},
    async requestPreview() {
      return { success: true, files: [], reviewId: 'ready' };
    },
  });
  draft.setMode('staged');
  const target = { source: file + ':1:1', instanceId: 'card' };
  for (const [first, second] of [
    [text, css()],
    [css(), text],
    [css(), css('.other')],
    [css(), css('.card', 1)],
    [css(), css('.card', 0, 3)],
  ]) {
    draft.stageMany([{ edit: first, target }]);
    await draft.review();
    const before = draft.getSnapshot();
    const counts = [targets.length, captured.length];
    expect(() => draft.stageMany([{ edit: second, target }])).toThrow(/Review the current draft/);
    expect(draft.getSnapshot()).toBe(before);
    expect([targets.length, captured.length]).toEqual(counts);
    draft.discard();
  }
  expect(() => draft.stageMany([{ edit: css() }, { edit: text }])).toThrow(
    /Review the current draft/,
  );
  expect(draft.getSnapshot().count).toBe(0);
  draft.stageMany([
    { edit: css() },
    { edit: css('.card', 0, 2, 'height') },
    { edit: { ...text, file: 'Other.vue' } },
  ]);
  draft.stageMany([{ edit: css() }]);
  expect(draft.getSnapshot().count).toBe(3);
});

test('a second mixed text target cannot displace the first reviewed draft', async () => {
  const seen: StagedEdit[][] = [];
  const draft = createStagedChanges({
    postToPreview() {},
    capture() {},
    release() {},
    async apply() {},
    async requestPreview(edits) {
      seen.push(edits);
      return { success: true, files: [], reviewId: 'one' };
    },
  });
  draft.setMode('staged');
  const first: StagedEdit = {
    file: 'Score.astro',
    line: 2,
    column: 3,
    expectedDigest: 'base',
    change: { type: 'text', wholeLiteral: true, value: 'Total', renderedText: 'Score 7' },
  };
  draft.stageMany([{ edit: first }]);
  for (const file of [first.file, 'Elsewhere.astro']) {
    expect(() =>
      draft.stageMany([
        {
          edit: {
            ...first,
            file,
            line: 3,
            change: { type: 'text', wholeLiteral: true, value: 'units', renderedText: '7 points' },
          },
        },
      ]),
    ).toThrow(/fixed text/);
  }
  expect(draft.getSnapshot().count).toBe(1);
  await draft.review();
  expect(seen).toEqual([[first]]);
});
