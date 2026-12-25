import { afterEach, expect, test } from 'vite-plus/test';
import { computeNodeHash } from '@tenaoshi/core';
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
