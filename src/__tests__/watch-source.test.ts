import { realpathSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { computeNodeHash } from '@tenaoshi/core';
import { AnnotationStore } from '../../packages/server/src/annotation-store.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { MutationService } from '../../packages/server/src/mutation-service.js';
import { ProjectPaths } from '../../packages/server/src/project-paths.js';
import { readWatchSource } from '../../packages/server/src/watch-source.js';
import { closeTestProjects, request, startTestProject } from './server-fixture.js';

afterEach(closeTestProjects);

test('reads saved JSX and staged JSX from their respective source versions', async () => {
  const original =
    'export const App = () => (\n  <main>\n    <button id="one">One</button>\n    <button id="two">Two</button>\n  </main>\n);\n';
  const project = await startTestProject(original);
  const client = await project.connect();
  const target = {
    kind: 'jsx',
    file: 'App.tsx',
    line: 3,
    column: 5,
    hash: computeNodeHash('<button id="one">One</button>'),
  };
  const watch = (extra = {}) =>
    request(
      client,
      { type: 'watch-source', requestId: 'watch-test', target, ...extra },
      'source-preview',
    );
  const { watch: initial } = await watch();
  expect(initial.saved.node).toMatchObject({
    type: 'JSXElement',
    location: { line: 3, column: 5, endLine: 3 },
  });
  expect(initial.saved.lines[2]).toEqual({ number: 3, text: '    <button id="one">One</button>' });
  const root = await request(
    client,
    {
      type: 'watch-dependencies',
      requestId: 'dependency-test',
      query: {
        direction: 'dependencies',
        location: { file: initial.file, line: 3, column: 5 },
        digest: initial.savedDigest,
      },
    },
    'source-preview',
  );
  expect(root).toMatchObject({
    success: true,
    dependencies: { node: { location: { file: 'App.tsx' } }, total: 0 },
  });
  const edit = {
    ...project.edit({ type: 'text', value: 'Staged text' }),
    line: 3,
    column: 5,
    hash: target.hash,
  };
  client.send(
    JSON.stringify({
      type: 'capture-staged-source',
      draftId: 'draft-test',
      files: [{ filePath: edit.file, expectedDigest: edit.expectedDigest }],
    }),
  );
  const draft = await watch({ draftId: 'draft-test', edits: [edit], anchor: initial.anchor });
  expect(draft.watch.staged.node.location.line).toBe(3);
  expect(draft.watch.staged.lines[2].text).toContain('Staged text');
  expect(draft.watch.staged.changes[0].hunks[0].lines).toContainEqual({
    kind: 'add',
    text: '    <button id="one">Staged text</button>',
  });
  expect(project.read()).toBe(original);

  project.write('App.tsx', '// external\n' + original);
  const shifted = await watch({ draftId: 'draft-test', edits: [edit], anchor: initial.anchor });
  expect(shifted.watch.saved.node.location.line).toBe(4);
  expect(shifted.watch.staged.node.location.line).toBe(4);
  expect(
    shifted.watch.staged.lines.find(({ number }: { number: number }) => number === 4).text,
  ).toContain('Staged text');
  project.write('App.tsx', 'export const App = () => <main>');
  const broken = await watch({ anchor: shifted.watch.anchor });
  expect(broken.watch.saved.node).toBeUndefined();
  expect(broken.watch.saved.error).toBeTruthy();
});

test('uses the CSS declaration location and follows saved writes and undo', async () => {
  const project = await startTestProject();
  const original =
    '.target {\n  width: 100px;\n}\n@media (min-width: 600px) {\n  .target {\n    width: 180px;\n  }\n}\n';
  project.write('app.css', original);
  const client = await project.connect();
  const target = {
    kind: 'css',
    file: 'app.css',
    selector: '.target',
    media: '(min-width:600px)',
    property: 'width',
  };
  const watch = async () =>
    (
      await request(
        client,
        { type: 'watch-source', requestId: 'watch-css', target },
        'source-preview',
      )
    ).watch.saved;
  expect(await watch()).toMatchObject({
    node: { type: 'Declaration', label: 'width: 180px', location: { line: 6, column: 5 } },
    context: { type: 'Rule', label: '.target', location: { line: 5 } },
  });
  const result = await request(client, {
    ...project.edit({ type: 'css-rule', value: { ...target, value: '200px' } }, '.', 'app.css'),
  });
  expect(result.success, result.error).toBe(true);
  expect((await watch()).node.label).toBe('width: 200px');
  expect((await watch()).changes[0].hunks[0].lines).toContainEqual({
    kind: 'add',
    text: '    width: 200px;',
  });
  expect((await request(client, { type: 'UNDO' })).success).toBe(true);
  expect(project.read('app.css')).toBe(original);
  expect((await watch()).node.label).toBe('width: 180px');
  project.write('app.css', '/* moved */\n' + original);
  const shifted = await watch();
  expect(shifted.node.location.line).toBe(7);
  expect(shifted.changes).toBeUndefined();

  const removed = await request(
    client,
    project.edit({ type: 'css-rule', value: { ...target, value: null } }, '.', 'app.css'),
  );
  expect(removed.success, removed.error).toBe(true);
  const missing = await watch();
  expect(missing.node).toBeUndefined();
  expect(missing.error).toBe('The watched CSS declaration is missing.');
  expect(missing.changes[0].hunks[0].lines).toContainEqual({
    kind: 'remove',
    text: '    width: 180px;',
  });
});

test('keeps a changed staged sibling tied to the writer remap', async () => {
  const project = await startTestProject();
  const client = await project.connect();
  const edit = project.edit({ type: 'text', value: 'New A' });
  const target = {
    kind: 'jsx',
    file: edit.file,
    line: edit.line,
    column: edit.column,
    hash: computeNodeHash('<button>A</button>'),
  };
  client.send(
    JSON.stringify({
      type: 'capture-staged-source',
      draftId: 'sibling-draft',
      files: [{ filePath: edit.file, expectedDigest: edit.expectedDigest }],
    }),
  );
  const { watch } = await request(
    client,
    {
      type: 'watch-source',
      requestId: 'watch-sibling',
      target,
      draftId: 'sibling-draft',
      edits: [edit],
    },
    'source-preview',
  );
  expect(watch.anchor.identity).toBeUndefined();
  expect(watch.staged.node.children).toContainEqual(
    expect.objectContaining({
      type: 'JSXText',
      label: 'New A',
    }),
  );
  expect(project.read()).toContain('<button>A</button><button>B</button>');
});

test('attaches staged CSS impact only to the edited declaration and base scope', async () => {
  const project = await startTestProject();
  const file = 'app.css';
  project.write(
    file,
    '.target { width: 120px; height: 45px; } .other { width: 110px; } ' +
      '@media (min-width: 600px) { .target { width: 180px; } }\n',
  );
  const client = await project.connect();
  const target = { kind: 'css', file, selector: '.target', property: 'width', media: null };
  const edit = project.edit(
    { type: 'css-rule', value: { ...target, value: '144px' } },
    '.target',
    file,
  );
  const draftId = 'css-impact-draft';
  client.send(
    JSON.stringify({
      type: 'capture-staged-source',
      draftId,
      files: [{ filePath: file, expectedDigest: edit.expectedDigest }],
    }),
  );
  const inspect = async (overrides: object) =>
    (
      await request(
        client,
        {
          type: 'watch-source',
          requestId: 'css-impact',
          draftId,
          edits: [edit],
          target: { ...target, ...overrides },
        },
        'source-preview',
      )
    ).watch.staged;
  expect((await inspect({})).changes[0].impact).toMatchObject({
    property: 'width',
    after: '144px',
  });
  for (const overrides of [
    { property: 'height' },
    { selector: '.other' },
    { media: '(min-width:600px)' },
  ]) {
    const result = await inspect(overrides);
    expect(result.node).toBeDefined();
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0].impact).toBeUndefined();
  }
});

test.each([
  { replacement: '<button>Revised A</button>', follows: true, duplicate: false },
  { replacement: '<button>B</button><button>Revised A</button>', follows: false, duplicate: false },
  { replacement: '<button>Revised A</button>', follows: true, duplicate: true },
])(
  'resolves $replacement as a proposal (identical sibling: $duplicate)',
  async ({ replacement, follows, duplicate }) => {
    const project = await startTestProject();
    if (duplicate) project.write('App.tsx', project.read().replace('>B</button>', '>A</button>'));
    const before = project.read();
    const { line, column } = project.edit({ type: 'text', value: 'Revised A' });
    const target = {
      kind: 'jsx' as const,
      file: 'App.tsx',
      line,
      column,
      hash: computeNodeHash('<button>A</button>'),
    };
    const paths = new ProjectPaths(project.root);
    const history = new HistoryStore();
    const annotations = new AnnotationStore(project.root, new MutationService(project.root));
    const note = annotations.create('Revise the opening label', {
      url: '/',
      x: 0,
      y: 0,
      viewportWidth: 800,
      viewportHeight: 600,
      source: 'App.tsx:' + line + ':' + column,
    });
    const { batchId } = annotations.submit([note.id]);
    const source = annotations.readSource(batchId, 'App.tsx');
    const content = before.replace('<button>A</button>', replacement);
    annotations.report(
      batchId,
      [{ id: note.id, status: 'done', message: 'Updated JSX.' }],
      [{ file: source.file, expectedDigest: source.expectedDigest, content }],
    );
    const watch = readWatchSource(paths, target, undefined, {
      history,
      annotations,
      batch: batchId,
    });
    expect(watch.proposals[0].changes).toHaveLength(1);
    if (follows) {
      expect(watch.proposals[0].node?.children).toContainEqual(
        expect.objectContaining({ type: 'JSXText', label: 'Revised A' }),
      );
    } else {
      expect(watch.proposals[0].node).toBeUndefined();
      expect(watch.proposals[0].error).toContain('could not be matched');
    }
    expect(project.read()).toBe(before);
  },
);

test('notifies Watch AST when an external edit restores the bytes saved by Undo', async () => {
  const project = await startTestProject();
  const original = '.target { width: 120px; height: 45px; }';
  project.write('app.css', original);
  const client = await project.connect();
  const watcher = (project.server as any).watcher;
  const root = realpathSync(project.root);
  await vi.waitFor(() => {
    expect(watcher.getWatched()[root]).toContain('app.css');
  });
  let change: { content: string; at: number } | undefined;
  watcher.on('change', (file: string) => {
    if (/[\\/]app\.css$/.test(file)) change = { content: project.read('app.css'), at: Date.now() };
  });
  async function waitForWatcher(content: string) {
    await vi.waitFor(() => {
      expect(change?.content).toBe(content);
      // Chokidar 3 suppresses another change on this path for 50 ms.
      expect(Date.now() - change!.at).toBeGreaterThan(50);
    });
  }
  const target = {
    kind: 'css',
    file: 'app.css',
    selector: '.target',
    media: null,
    property: 'width',
  };
  const edit = { ...target, value: '144px' };
  const saved = await request(
    client,
    project.edit({ type: 'css-rule', value: edit }, '.', 'app.css'),
  );
  expect(saved.success, saved.error).toBe(true);
  await waitForWatcher(original.replace('120px', '144px'));
  expect((await request(client, { type: 'UNDO' })).success).toBe(true);
  expect(project.read('app.css')).toBe(original);
  await waitForWatcher(original);

  const updates: string[] = [];
  client.on('message', (data) => {
    const message = JSON.parse(String(data));
    if (message.type === 'external-source-change' && message.file === 'app.css')
      updates.push(project.read('app.css'));
  });
  const external = original.replace('width: 120px; ', '');
  project.write('app.css', external);
  await vi.waitFor(() => expect(updates).toContain(external));
  await waitForWatcher(external);
  project.write('app.css', original);
  await vi.waitFor(() => expect(updates).toContain(original));
});
