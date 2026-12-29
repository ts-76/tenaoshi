import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { buildComponentTree } from '../../packages/core/src/tree.js';
import { stampJSX } from '../../packages/vite-plugin/src/stamp-jsx.js';
import { editorShortcut } from '../../packages/core/src/window-messages.js';
import { createEditorSession } from '../../packages/overlay/src/react-editor/session.js';
import type { Layer } from '../../packages/overlay/src/react-editor/editor-model.js';

beforeEach(() => vi.stubGlobal('Element', class {}));
afterEach(() => vi.unstubAllGlobals());

test.each([
  ['Delete', {}, 'delete'],
  ['Backspace', {}, 'delete'],
  ['d', { metaKey: true }, 'duplicate'],
  ['g', { ctrlKey: true }, 'group'],
  ['G', { metaKey: true, shiftKey: true }, 'ungroup'],
  ['c', { ctrlKey: true }, 'copy'],
  ['v', { metaKey: true }, 'paste'],
  ['f', {}, 'frame'],
  ['r', {}, 'rectangle'],
  ['t', {}, 'text'],
  ['Escape', {}, 'cancel-tool'],
  ['a', { shiftKey: true }, 'auto-layout'],
  ['z', { ctrlKey: true }, 'undo'],
  ['Z', { metaKey: true, shiftKey: true }, 'redo'],
  ['d', {}, undefined],
  ['C', { ctrlKey: true, shiftKey: true }, undefined],
  ['f', { altKey: true }, undefined],
  ['f', { isComposing: true }, undefined],
])('maps %s with %j to %s', (key, modifiers, action) => {
  expect(editorShortcut({ key, ...modifiers } as KeyboardEvent)).toBe(action);
});

test('opens Watch AST in canvas mode without overriding Duplicate or IME input', () => {
  const shortcut = (modifiers = {}) =>
    editorShortcut({ key: 'd', ...modifiers } as KeyboardEvent, true);
  expect(shortcut()).toBe('watch-source');
  expect(shortcut({ ctrlKey: true })).toBe('duplicate');
  expect(shortcut({ metaKey: true })).toBe('duplicate');
  expect(shortcut({ isComposing: true })).toBeUndefined();
  expect(shortcut({ keyCode: 229 })).toBeUndefined();
  expect(shortcut({ shiftKey: true })).toBeUndefined();
  class Textbox {
    closest(selector: string) {
      return selector.includes('[role="textbox"]') ? this : null;
    }
  }
  vi.stubGlobal('Element', Textbox);
  expect(shortcut({ target: new Textbox() })).toBeUndefined();
});

test('preserves native clipboard, deletion and typing inside editable elements', () => {
  class EditingElement {
    closest(selector: string) {
      return selector.includes('[contenteditable]') ? this : null;
    }
  }
  vi.stubGlobal('Element', EditingElement);
  for (const key of ['Delete', 'Backspace', 'c', 'v', 'f', 'r', 't']) {
    expect(
      editorShortcut({ key, target: new EditingElement() } as unknown as KeyboardEvent),
    ).toBeUndefined();
    expect(
      editorShortcut({
        key,
        ctrlKey: true,
        target: new EditingElement(),
      } as unknown as KeyboardEvent),
    ).toBeUndefined();
  }
});

const file = '/fixture/App.tsx';
const origin = 'http://localhost:4321';
function layer(instanceId: string, column: number, name = 'span', children: Layer[] = []): Layer {
  return { id: `${file}:1:${column}`, instanceId, name, children };
}

function connect(layers: Layer[]) {
  const win = new EventTarget();
  const sent: any[] = [];
  const posted: any[] = [];
  let connections = 0;
  const socket = {
    readyState: 1,
    onopen: () => {},
    onclose: (_event: CloseEvent) => {},
    onmessage: (_event: MessageEvent) => {},
    send: (value: string) => sent.push(JSON.parse(value)),
    close() {},
  };
  vi.stubGlobal('window', win);
  vi.stubGlobal(
    'WebSocket',
    Object.assign(
      function () {
        connections++;
        return socket;
      },
      { OPEN: 1 },
    ),
  );
  const contentWindow = { postMessage: (message: object) => posted.push(message) };
  const editor = createEditorSession(
    { token: 'fixture', previewUrl: origin, hosted: true },
    new URL(origin) as unknown as Location,
  );
  editor.attachFrame({ contentWindow } as unknown as HTMLIFrameElement);
  const stop = editor.start();
  function server(data: object) {
    socket.onmessage({ data: JSON.stringify(data) } as MessageEvent);
  }
  let documentNumber = 0;
  function dispatch(data: object) {
    win.dispatchEvent(
      Object.assign(new Event('message'), {
        source: contentWindow,
        origin,
        data: { documentId: 'document-' + documentNumber, ...data },
      }),
    );
  }
  function preview(data: { type: string; [key: string]: unknown }) {
    if (data.type !== 'tenaoshi:ready') return dispatch(data);
    documentNumber++;
    dispatch(data);
    const { challenge } = posted.at(-1)!;
    dispatch({ type: 'tenaoshi:preview-probed', challenge });
  }
  function select(target: Layer, isShift = false) {
    preview({
      type: 'tenaoshi:overlay',
      source: target.id,
      instanceId: target.instanceId,
      isShift,
      computedStyles: { tagName: target.name, display: 'block' },
    });
  }
  function saved(batchId: string, moves: [Layer, Layer][]) {
    server({
      type: 'status',
      transactionId: batchId,
      success: true,
      changedFiles: [{ path: file, newDigest: 'after' }],
      selectionRemaps: moves.map(([before, after]) => ({
        oldSourceId: before.id,
        newHash: 'aa',
        newCoordinates: { line: 1, column: Number(after.id.split(':').at(-1)) },
      })),
    });
  }
  server({ type: 'authenticated' });
  preview({ type: 'tenaoshi:ready' });
  preview({ type: 'tenaoshi:dom-tree', tree: layers, rendered: true });
  return {
    editor,
    stop,
    sent,
    posted,
    server,
    preview,
    select,
    saved,
    connections: () => connections,
    disconnect: () => socket.onclose({ code: 1006 } as CloseEvent),
  };
}

test('groups adjacent siblings via a single transaction, then selects the wrapper after render', async () => {
  const a = layer('a', 7),
    b = layer('b', 20);
  const parent = layer('root', 1, 'main', [a, b]);
  const f = connect([parent]);
  try {
    f.select(a);
    f.select(b, true);
    f.server({
      type: 'tree',
      file,
      requestedFile: file,
      digest: 'before',
      directParents: { '1:7': 0, '1:20': 0 },
    });
    expect(f.editor.canRunStructureAction('duplicate')).toBe(true);
    const saving = f.editor.runStructureAction('group');
    const batch = f.sent.at(-1);
    expect(batch).toMatchObject({
      type: 'batch-edit',
      edits: [{ file, expectedDigest: 'before', change: { type: 'group', sources: [a.id, b.id] } }],
    });
    const a2 = layer('new-a', 12),
      b2 = layer('new-b', 25);
    const group = layer('wrapper', 7, 'div', [a2, b2]);
    const newRoot = layer('new-root', 1, 'main', [group]);
    f.editor.verifyPreview();
    const loadProbe = f.posted.at(-1);
    f.preview({ type: 'tenaoshi:dom-tree', tree: [newRoot], rendered: true });
    f.preview({ type: 'tenaoshi:preview-probed', challenge: loadProbe.challenge });
    f.preview({ type: 'tenaoshi:dom-tree', tree: [newRoot], rendered: false });
    expect(f.editor.getSnapshot().layers).toEqual([parent]);
    f.saved(batch.batchId, [
      [parent, newRoot],
      [a, a2],
      [b, b2],
    ]);
    await saving;
    expect(f.posted.at(-1)).toMatchObject({
      type: 'tenaoshi:select-element-by-id',
      instanceId: group.instanceId,
    });

    // The first command's response is lost to a second full render.
    const remounted = { ...group, instanceId: 'remounted-wrapper' };
    const tree = [{ ...newRoot, children: [remounted] }];
    f.preview({ type: 'tenaoshi:ready' });
    f.preview({ type: 'tenaoshi:dom-tree', tree, rendered: true });
    expect(f.posted.at(-1)).toMatchObject({
      type: 'tenaoshi:select-element-by-id',
      instanceId: remounted.instanceId,
    });
    f.preview({
      type: 'tenaoshi:overlay',
      documentId: 'document-1',
      instanceId: group.instanceId,
      source: group.id,
      computedStyles: { tagName: group.name },
    });
    expect(f.editor.getSnapshot().selection).toBeNull();
    f.select(remounted);
    expect(f.editor.getSnapshot().selection?.instanceId).toBe(remounted.instanceId);
  } finally {
    f.stop();
  }
});

async function provideInsertStyles(f: ReturnType<typeof connect>) {
  await vi.waitFor(() => expect(f.sent.at(-1)?.type).toBe('inspect-style-sources'));
  const request = f.sent.at(-1);
  f.server({
    type: 'style-sources',
    requestId: request.requestId,
    sources: {
      digest: 'before',
      tailwind: { available: true, classes: [], breakpoints: [] },
      stylex: [],
      cssModules: [],
      staticClasses: [],
      stylesheets: [],
      suggestedClass: { className: 'app-main', moduleKey: 'main' },
    },
  });
  f.preview({
    type: 'tenaoshi:inspector-rules-result',
    requestId: f.posted.at(-1).requestId,
    rules: [],
    stylesheets: [],
  });
  await vi.waitFor(() => expect(f.sent.at(-1)?.type).toBe('batch-edit'));
}

test.each([
  ['flex', false],
  ['block', true],
] as const)('inserts a drag into a %s container', async (display, positioned) => {
  const parent = layer('root', 1, 'main');
  const f = connect([parent]);
  try {
    f.editor.setInsertTool('rectangle');
    const saving = f.editor.insertOnCanvas(
      'rectangle',
      { x: 90, y: 80 },
      { x: 40, y: 110 },
      true,
      false,
    );
    const query = f.posted.at(-1);
    expect(query).toMatchObject({
      type: 'tenaoshi:query',
      query: 'container-at',
      payload: { x: 90, y: 80 },
    });
    f.preview({
      type: 'tenaoshi:query-result',
      id: query.id,
      result: { parentId: parent.id, display, x: 70, y: 60, own: { x: 55, y: 20 } },
    });
    await Promise.resolve();
    f.server({ type: 'tree', file, requestedFile: file, digest: 'before' });
    await provideInsertStyles(f);
    const batch = f.sent.at(-1);
    const change = {
      type: 'insert',
      styleTarget: { kind: 'tailwind' },
      elementType: 'rectangle',
      width: 50,
      height: 30,
      ...(positioned && { x: 20, y: 60, parentX: 5, parentY: 20 }),
    };
    expect(batch.edits[0].change).toEqual(change);
    const inserted = layer('rectangle', 7, 'div');
    const newRoot = layer('new-root', 1, 'main', [inserted]);
    f.saved(batch.batchId, [[parent, newRoot]]);
    f.preview({ type: 'tenaoshi:dom-tree', tree: [newRoot], rendered: true });
    await saving;
    expect(f.editor.getSnapshot().insertTool).toBeNull();
    expect(f.posted.at(-1)).toMatchObject({
      type: 'tenaoshi:select-element-by-id',
      instanceId: inserted.instanceId,
    });
  } finally {
    f.stop();
  }
});

test('copies without a write and pastes the same-file source in one transaction', async () => {
  const source = layer('copy', 7);
  const container = layer('destination', 20, 'section');
  const parent = layer('root', 1, 'main', [source, container]);
  const f = connect([parent]);
  try {
    f.select(source);
    f.server({ type: 'tree', file, requestedFile: file, digest: 'before' });
    const writesBeforeCopy = f.sent.length;
    await f.editor.runStructureAction('copy');
    expect(f.sent).toHaveLength(writesBeforeCopy);
    f.select(container);
    const saving = f.editor.runStructureAction('paste');
    const batch = f.sent.at(-1);
    expect(batch).toMatchObject({
      type: 'batch-edit',
      edits: [
        { column: 20, expectedDigest: 'before', change: { type: 'paste', source: source.id } },
      ],
    });
    const pasted = layer('pasted', 30);
    const destination = layer('new-destination', 20, 'section', [pasted]);
    const newRoot = layer('new-root', 1, 'main', [source, destination]);
    f.saved(batch.batchId, [
      [parent, newRoot],
      [source, source],
      [container, destination],
    ]);
    f.preview({ type: 'tenaoshi:dom-tree', tree: [newRoot], rendered: true });
    await saving;
    expect(f.posted.at(-1)).toMatchObject({
      type: 'tenaoshi:select-element-by-id',
      instanceId: pasted.instanceId,
    });
  } finally {
    f.stop();
  }
});

test('cancels an insert that is waiting for the preview', async () => {
  const parent = layer('root', 1, 'main');
  const f = connect([parent]);
  try {
    f.editor.setInsertTool('text');
    const start = { x: 5, y: 5 };
    const saving = f.editor.insertOnCanvas('text', start, start, false, false);
    const query = f.posted.at(-1);
    f.preview({ type: 'tenaoshi:editor-shortcut', action: 'cancel-tool' });
    f.preview({
      type: 'tenaoshi:query-result',
      id: query.id,
      result: { parentId: parent.id, ...start },
    });
    await saving;
    expect(f.editor.getSnapshot().insertTool).toBeNull();
    expect(f.sent.some((message) => message.type === 'batch-edit')).toBe(false);
  } finally {
    f.stop();
  }
});

test('a refresh sent before a structural edit cleared the selection does not bring it back', async () => {
  const a = layer('a', 7),
    b = layer('b', 20);
  const parent = layer('root', 1, 'main', [a, b]);
  const f = connect([parent]);
  try {
    f.select(a);
    f.server({ type: 'tree', file, requestedFile: file, digest: 'before' });
    const saving = f.editor.runStructureAction('duplicate');
    const batch = f.sent.at(-1);
    const copy = layer('copy', 14),
      b2 = layer('new-b', 28);
    const newRoot = layer('new-root', 1, 'main', [a, copy, b2]);
    f.saved(batch.batchId, [
      [parent, newRoot],
      [a, a],
      [b, b2],
    ]);
    await saving;
    // The page reported the old selection before it received the clear.
    f.preview({
      type: 'tenaoshi:overlay',
      source: a.id,
      instanceId: a.instanceId,
      refresh: true,
      computedStyles: { tagName: 'span', display: 'inline' },
    });
    expect(f.editor.getSnapshot().selection).toBeNull();
    // The reload renders the new tree twice; the duplicate stays the selection.
    f.preview({ type: 'tenaoshi:ready' });
    f.preview({ type: 'tenaoshi:dom-tree', tree: [newRoot], rendered: true });
    f.preview({ type: 'tenaoshi:dom-tree', tree: [newRoot], rendered: true });
    const selects = f.posted.filter((message) => message.type === 'tenaoshi:select-element-by-id');
    expect(selects.at(-1)).toMatchObject({ instanceId: copy.instanceId });
  } finally {
    f.stop();
  }
});

test('an insert waits for the editor tree when the page answers during a reload', async () => {
  const parent = layer('root', 1, 'main');
  const f = connect([parent]);
  try {
    // Vite's reload reports an empty tree before the page renders again.
    f.preview({ type: 'tenaoshi:dom-tree', tree: [], rendered: true });
    f.editor.setInsertTool('rectangle');
    const saving = f.editor.insertOnCanvas(
      'rectangle',
      { x: 90, y: 80 },
      { x: 40, y: 110 },
      true,
      false,
    );
    const query = f.posted.at(-1);
    f.preview({
      type: 'tenaoshi:query-result',
      id: query.id,
      result: { parentId: parent.id, display: 'flex', x: 70, y: 60 },
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    f.preview({ type: 'tenaoshi:dom-tree', tree: [parent], rendered: true });
    await vi.waitFor(() =>
      expect(f.sent.some((message) => message.type === 'get-tree')).toBe(true),
    );
    f.server({ type: 'tree', file, requestedFile: file, digest: 'before' });
    await provideInsertStyles(f);
    expect(f.sent.at(-1).edits[0].change).toMatchObject({
      type: 'insert',
      elementType: 'rectangle',
    });
    expect(f.editor.getSnapshot().actionError).toBeNull();
    const inserted = layer('rectangle', 7, 'div');
    const newRoot = layer('new-root', 1, 'main', [inserted]);
    f.saved(f.sent.at(-1).batchId, [[parent, newRoot]]);
    f.preview({ type: 'tenaoshi:dom-tree', tree: [newRoot], rendered: true });
    await saving;
  } finally {
    f.stop();
  }
});

test.each(['unique', 'repeated', 'stale', 'cleared', 'multiple', 'different source'] as const)(
  'matches a replacement selection only for one live instance (%s)',
  (scenario) => {
    const previous = layer('old', 7);
    const next = layer('new', scenario === 'different source' ? 8 : 7);
    const other = layer('other', 12);
    const f = connect([previous, other]);
    try {
      if (scenario === 'multiple') f.select(other);
      f.select(previous, scenario === 'multiple');
      if (scenario === 'cleared') f.preview({ type: 'tenaoshi:clear-selection' });
      const before = f.editor.getSnapshot().selectedIds;
      const tree = scenario === 'repeated' ? [next, layer('another', 7)] : [next, other];
      f.preview({ type: 'tenaoshi:dom-tree', tree, rendered: true });
      f.preview({
        type: 'tenaoshi:overlay',
        source: next.id,
        instanceId: scenario === 'stale' ? 'expired' : next.instanceId,
        refresh: true,
        computedStyles: { tagName: 'span', display: 'block' },
      });
      const state = f.editor.getSnapshot();
      expect(state.selectedIds).toEqual(
        scenario === 'unique'
          ? [next.instanceId]
          : scenario === 'multiple'
            ? [other.instanceId]
            : before,
      );
      if (scenario === 'unique') {
        expect(state.selection?.instanceId).toBe(next.instanceId);
        expect(Object.keys(state.selectedStyles)).toEqual([next.instanceId]);
      }
    } finally {
      f.stop();
    }
  },
);

test('removing a selected repeated row does not select the surviving row', () => {
  const removed = layer('removed', 7);
  const survivor = layer('survivor', 7);
  const f = connect([removed, survivor]);
  try {
    f.select(removed);
    expect(f.editor.getSnapshot().selection?.sharedInstances).toBe(2);
    f.preview({ type: 'tenaoshi:dom-tree', tree: [survivor], rendered: true });
    f.preview({
      type: 'tenaoshi:overlay',
      source: survivor.id,
      instanceId: survivor.instanceId,
      refresh: true,
      computedStyles: { tagName: 'span', display: 'block' },
    });
    expect(f.editor.getSnapshot().selectedIds).toEqual([]);
    expect(f.editor.getSnapshot().selection).toBeNull();
    expect(f.editor.canRunStructureAction('delete')).toBe(false);
  } finally {
    f.stop();
  }
});

test.each([true, false])(
  'prunes all removed rows from a selection (primary removed: %s)',
  (removePrimary) => {
    const stable = layer('stable', 5);
    const row = layer('first', 7);
    const other = layer('second', 7);
    const f = connect([stable, row, other]);
    try {
      const order = removePrimary ? [stable, row, other] : [row, other, stable];
      order.forEach((item, i) => f.select(item, i > 0));
      f.preview({ type: 'tenaoshi:dom-tree', tree: [stable], rendered: true });
      if (removePrimary)
        f.preview({ type: 'tenaoshi:element-deselected', instanceId: other.instanceId });
      f.preview({
        type: 'tenaoshi:overlay',
        source: stable.id,
        instanceId: stable.instanceId,
        refresh: true,
        computedStyles: { tagName: 'span', display: 'block' },
      });
      expect(f.editor.getSnapshot().selectedIds).toEqual(['stable']);
      expect(Object.keys(f.editor.getSnapshot().selectedStyles)).toEqual(['stable']);
      expect(f.editor.getSnapshot().selection?.instanceId).toBe('stable');
    } finally {
      f.stop();
    }
  },
);

test('clears preview markers when all selected instances are replaced', () => {
  const a = layer('a', 1),
    b = layer('b', 7);
  const f = connect([a, b]);
  try {
    f.select(a);
    f.select(b, true);
    f.posted.length = 0;
    f.preview({
      type: 'tenaoshi:dom-tree',
      tree: [layer('new-a', 1), layer('new-b', 7)],
      rendered: true,
    });
    expect(f.editor.getSnapshot().selectedIds).toEqual([]);
    expect(f.posted).toContainEqual({ type: 'tenaoshi:clear-selection', documentId: 'document-1' });
  } finally {
    f.stop();
  }
});

test('keeps the layer list when a preview sends an equivalent tree', () => {
  const primary = layer('primary', 7);
  const f = connect([primary]);
  try {
    const layers = f.editor.getSnapshot().layers;
    f.preview({ type: 'tenaoshi:dom-tree', tree: [{ ...primary }], rendered: false });
    expect(f.editor.getSnapshot().layers).toBe(layers);
    f.preview({ type: 'tenaoshi:dom-tree', tree: [], rendered: false });
    expect(f.editor.getSnapshot().layers).toEqual([]);
  } finally {
    f.stop();
  }
});

test('drops an unstamped secondary layer on a tree update without a source render', () => {
  const secondary = { ...layer('secondary', 1), id: 'css:#temporary' };
  const primary = layer('primary', 7);
  const f = connect([secondary, primary]);
  try {
    f.select(secondary);
    f.select(primary, true);
    f.preview({ type: 'tenaoshi:dom-tree', tree: [primary], rendered: false });
    expect(f.editor.getSnapshot().selectedIds).toEqual(['primary']);
    expect(f.editor.getSnapshot().selection?.instanceId).toBe('primary');
  } finally {
    f.stop();
  }
});

test.each(['vite', 'verified', 'missing', 'absent', 'repeated', 'wrong hash'] as const)(
  'restores an ambiguous remount only with a unique verified save mapping (%s)',
  async (scenario) => {
    const rows = (indent: string, first: string, second: string) => {
      const { code } = stampJSX(indent + '<><span/><span/></>', file, 'data-source');
      return Array.from(code.matchAll(/data-source="([^"]+)"/g), ([, id], index) => ({
        ...layer(index === 0 ? first : second, 1),
        id,
      }));
    };
    // Shift both spans by one span's width so the first inherits the second's old stamp.
    const initial = rows('', 'first', 'selected');
    const selected = initial[1];
    const f = connect(initial);
    try {
      f.select(selected);
      f.server({ type: 'tree', file, requestedFile: file, digest: 'before' });
      const save = f.editor.writeText(f.editor.getSnapshot().selection!, 'after');
      const [sibling, moved] = rows(' '.repeat('<span/>'.length), 'sibling', 'moved');
      expect(sibling.id).toBe(selected.id);
      const tree = scenario === 'absent' ? [sibling] : [sibling, { ...moved }];
      if (scenario === 'verified') tree[1].id += ':aa';
      if (scenario === 'wrong hash') tree[1].id += ':bb';
      if (scenario === 'repeated') tree.push({ ...moved, instanceId: 'copy' });
      f.preview({ type: 'tenaoshi:dom-tree', tree, rendered: true });
      f.preview({ type: 'tenaoshi:clear-selection', ambiguousInstanceId: selected.instanceId });
      f.saved(f.sent.at(-1).batchId, scenario === 'missing' ? [] : [[selected, moved]]);
      await save;
      const restores = f.posted.filter(
        (message) => message.type === 'tenaoshi:select-element-by-id',
      );
      if (scenario === 'vite' || scenario === 'verified') {
        expect(restores).toMatchObject([{ id: tree[1].id, instanceId: 'moved' }]);
        // The bridge replies with the selected layer's raw DOM stamp.
        f.select(tree[1]);
        expect(f.editor.getSnapshot().selectedIds).toEqual(['moved']);
        expect(f.editor.getSnapshot().sourceReady).toBe(true);
      } else {
        expect(restores).toEqual([]);
        expect(f.editor.getSnapshot().selectedIds).toEqual([]);
      }
    } finally {
      f.stop();
    }
  },
);

test.each(['vite', 'conflict', 'repeated', 'unmapped', 'same', 'same conflict', 'same repeated'])(
  'checks a normal refresh after a save (%s)',
  async (scenario) => {
    const stamp = (indent: string) =>
      stampJSX(indent + '<span/>', file, 'data-source').code.match(/data-source="([^"]+)"/)![1];
    const previous = { ...layer('old', 1), id: stamp('') };
    const moved = { ...layer('new', 3), id: stamp(scenario.startsWith('same') ? '' : '  ') };
    const next = { ...moved, id: moved.id + (scenario.endsWith('conflict') ? ':bb' : '') };
    const f = connect([previous]);
    try {
      f.select(previous);
      f.server({ type: 'tree', file, requestedFile: file, digest: 'before' });
      const save = f.editor.writeText(f.editor.getSnapshot().selection!, 'after');
      const tree = scenario.endsWith('repeated') ? [next, { ...next, instanceId: 'copy' }] : [next];
      f.preview({ type: 'tenaoshi:dom-tree', tree, rendered: true });
      f.preview({
        type: 'tenaoshi:overlay',
        source: next.id,
        instanceId: next.instanceId,
        refresh: true,
        computedStyles: { tagName: 'span', display: 'block' },
      });
      f.saved(f.sent.at(-1).batchId, scenario === 'unmapped' ? [] : [[previous, moved]]);
      await save;
      const state = f.editor.getSnapshot();
      if (scenario === 'vite' || scenario === 'same') {
        expect(state.selectedIds).toEqual(['new']);
        expect(state.selection?.instanceId).toBe('new');
        expect(state.sourceReady).toBe(true);
      } else expect(state.selectedIds).not.toContain('new');
    } finally {
      f.stop();
    }
  },
);

test.each(['instant', 'staged'] as const)(
  'refuses %s edits when a stale render points to a replaced element',
  async (mode) => {
    const target = layer('original', 1);
    const f = connect([target]);
    const revision = (code: string) =>
      stampJSX(code, file, 'data-source').code.match(/data-source-revision="([^"]+)"/)![1];
    const before = revision('<span>Original</span>');
    const after = revision('<span>Replacement</span>');
    const select = (sourceDigest: string, refresh = false) =>
      f.preview({
        type: 'tenaoshi:overlay',
        source: target.id,
        sourceDigest,
        instanceId: target.instanceId,
        refresh,
        computedStyles: { tagName: 'span', display: 'block' },
      });
    try {
      f.editor.staged.setMode(mode);
      select(before);
      f.server({ type: 'tree', file, requestedFile: file, digest: before });
      expect(f.editor.getSnapshot().sourceReady).toBe(true);
      f.server({ type: 'scene_update', file });
      f.server({ type: 'tree', file, requestedFile: file, digest: after });

      // The old DOM can still emit a new selection event before HMR completes.
      select(before);
      expect(f.editor.getSnapshot().sourceReady).toBe(false);
      const staleTarget = f.editor.getSnapshot().selection!;
      const sent = f.sent.length;
      await expect(f.editor.writeText(staleTarget, 'wrong')).rejects.toThrow(
        'The selected source is unavailable.',
      );
      expect(f.sent).toHaveLength(sent);
      expect(f.editor.staged.getSnapshot().count).toBe(0);

      // A passive refresh reusing the DOM instance must not select its replacement.
      select(after, true);
      expect(f.editor.getSnapshot().selection).toBeNull();
      select(after);
      expect(f.editor.getSnapshot().sourceReady).toBe(true);
      await expect(f.editor.writeText(staleTarget, 'wrong')).rejects.toThrow(
        'The selected source is unavailable.',
      );
    } finally {
      f.stop();
    }
  },
);

test.each(['before', 'after'])(
  'keeps the selected revision writable with a refresh %s the save acknowledgement',
  async (order) => {
    const target = layer('original', 1);
    const f = connect([target]);
    const before = 'a'.repeat(64);
    const after = 'b'.repeat(64);
    const select = (sourceDigest: string, refresh = false) =>
      f.preview({
        type: 'tenaoshi:overlay',
        source: target.id,
        sourceDigest,
        instanceId: target.instanceId,
        refresh,
        computedStyles: { tagName: 'span', display: 'block' },
      });
    try {
      select(before);
      f.server({ type: 'tree', file, requestedFile: file, digest: before });
      const save = f.editor.writeText(f.editor.getSnapshot().selection!, 'first');
      if (order === 'before') {
        select(after, true);
        expect(f.editor.getSnapshot().selection?.instanceId).toBe(target.instanceId);
      }
      const { batchId } = f.sent.at(-1);
      f.server({
        type: 'status',
        transactionId: batchId,
        success: true,
        changedFiles: [{ path: file, newDigest: after }],
      });
      await save;
      if (order === 'after') {
        select(before, true);
        expect(f.editor.getSnapshot().selection?.instanceId).toBe(target.instanceId);
        select(after, true);
      }
      expect(f.editor.getSnapshot().selection?.instanceId).toBe(target.instanceId);
      expect(f.editor.getSnapshot().selection?.previewDigest).toBe(after);
      expect(f.editor.getSnapshot().sourceReady).toBe(true);
    } finally {
      f.stop();
    }
  },
);

test.each(['tailwind.config.js', 'tailwind.config.ts', 'App.tsx'])(
  'Undo waits for mounted source stamps only for components: %s',
  async (name) => {
    const f = connect([layer('root', 1, 'main')]);
    try {
      f.server({ type: 'HISTORY_UPDATE', currentIndex: 0, stack: [{}] });
      const undo = f.editor.changeHistory('undo');
      const { transactionId } = f.sent.at(-1);
      expect(transactionId).toBeTruthy();
      f.server({
        type: 'status',
        transactionId,
        success: true,
        changedFiles: [{ path: '/fixture/' + name, newDigest: 'before' }],
      });
      await undo;
      f.editor.previewCanvasParent({ x: 20, y: 20 });
      const queried = () => f.posted.some((message) => message.query === 'container-at');
      expect(queried()).toBe(name !== 'App.tsx');
      f.editor.previewCanvasParent(undefined);
    } finally {
      f.stop();
    }
  },
);

test.each(['same stamps', 'different file', 'moved child'])(
  'Undo checks all template stamps before re-enabling selection without a render: %s',
  async (scenario) => {
    const path = '/fixture/pages/details.vue';
    const child = { ...layer('child', 7, 'h1'), id: path + ':2:7' };
    const layers = [{ ...layer('main', 1, 'main', [child]), id: path + ':2:1' }];
    const f = connect(layers);
    try {
      f.server({ type: 'HISTORY_UPDATE', currentIndex: 0, stack: [{}] });
      const undo = f.editor.changeHistory('undo');
      f.server({
        type: 'status',
        transactionId: f.sent.at(-1).transactionId,
        success: true,
        changedFiles: [{ path, newDigest: 'before' }],
      });
      await undo;
      f.preview({ type: 'tenaoshi:dom-tree', tree: layers, rendered: false });
      f.select(child);
      expect(f.editor.getSnapshot().selection).toBeNull();
      const gap = scenario === 'moved child' ? ' ' : '';
      const tree = buildComponentTree(
        `<template>\n<main>${gap}<h1>Details</h1></main>\n</template>`,
        scenario === 'different file' ? '/fixture/other/details.vue' : path,
      );
      f.server({ type: 'tree', file: path, requestedFile: path, digest: 'before', tree });
      f.select(child);
      expect(f.editor.getSnapshot().selection?.source).toBe(
        scenario === 'same stamps' ? child.id : undefined,
      );
    } finally {
      f.stop();
    }
  },
);

test.each(['locked', 'repeated', 'different parents'])(
  'blocks unsafe batch operations on %s selections',
  async (scenario) => {
    const a = layer('a', 7),
      b = layer('b', scenario === 'repeated' ? 7 : 20);
    const f = connect(
      scenario === 'different parents'
        ? [layer('first', 1, 'div', [a]), layer('second', 15, 'div', [b])]
        : [layer('root', 1, 'div', [a, b])],
    );
    try {
      f.select(a);
      f.select(b, true);
      f.server({ type: 'tree', file, requestedFile: file, digest: 'before' });
      if (scenario === 'locked') f.editor.toggleLayer('a', 'locked');
      const reason = f.editor.batchReason(['a', 'b']);
      expect(reason).toMatch(
        scenario === 'locked' ? /Unlock/ : scenario === 'repeated' ? /Repeated/ : /same parent/,
      );
      expect(f.editor.canRunStructureAction('duplicate')).toBe(false);
      expect(f.editor.canRunStructureAction('delete')).toBe(false);
      await expect(f.editor.arrangeSelected(['a', 'b'], 'x', 'start')).rejects.toThrow(reason);
      expect(f.sent.some((msg) => msg.type === 'batch-edit')).toBe(false);
    } finally {
      f.stop();
    }
  },
);

test.each([
  ['<><span/><b/></>', true],
  ['const a=<><span/></>; const b=<><b/></>;', false],
  ['<><span/>{flag && <b/>}</>', false],
] as const)('checks direct JSX parents independently of the preview root: %s', (code, allowed) => {
  const directParents: Record<string, number> = {};
  const tree = buildComponentTree(code, file, directParents);
  const a = layer('a', code.indexOf('<span') + 1),
    b = layer('b', code.indexOf('<b') + 1);
  const f = connect([a, b]);
  try {
    f.select(a);
    f.select(b, true);
    f.server({ type: 'tree', file, requestedFile: file, digest: 'before', tree, directParents });
    expect(f.editor.batchReason(['a', 'b'])).toBeUndefined();
    expect(f.editor.canRunStructureAction('duplicate')).toBe(allowed);
    expect(f.editor.canRunStructureAction('delete')).toBe(allowed);
  } finally {
    f.stop();
  }
});

test('ignores old iframe replies after a new document is verified on the same window', () => {
  const current = layer('current', 7);
  const stale = layer('stale', 20);
  const f = connect([current]);
  try {
    f.preview({ type: 'tenaoshi:ready' });
    f.preview({ type: 'tenaoshi:dom-tree', tree: [current], rendered: true });
    f.preview({
      type: 'tenaoshi:dom-tree',
      documentId: 'document-1',
      tree: [stale],
      rendered: true,
    });
    f.preview({
      type: 'tenaoshi:overlay',
      documentId: 'document-1',
      instanceId: stale.instanceId,
      source: stale.id,
      computedStyles: { tagName: stale.name },
    });
    expect(f.editor.getSnapshot()).toMatchObject({
      previewDocumentId: 'document-2',
      layers: [current],
      selection: null,
    });
  } finally {
    f.stop();
  }
});

test('replaces an unanswered startup probe and requests a complete tree again on load', () => {
  const current = layer('current', 7);
  const f = connect([current]);
  try {
    f.preview({ type: 'tenaoshi:document-departed' });
    f.editor.verifyPreview();
    const startup = f.posted.at(-1);
    f.preview({ type: 'tenaoshi:ready' });
    const afterReady = f.posted.findLast((message) => message.type === 'tenaoshi:probe-preview');
    expect(afterReady.challenge).not.toBe(startup.challenge);
    f.preview({
      type: 'tenaoshi:preview-probed',
      documentId: 'document-1',
      challenge: startup.challenge,
    });
    expect(f.editor.getSnapshot().previewDocumentId).toBe('document-2');

    f.editor.verifyPreview();
    const afterLoad = f.posted.at(-1);
    expect(afterLoad).toMatchObject({
      type: 'tenaoshi:probe-preview',
      currentDocument: 'document-2',
      refreshTree: true,
    });
    f.preview({ type: 'tenaoshi:preview-probed', challenge: afterLoad.challenge });
    f.preview({ type: 'tenaoshi:dom-tree', tree: [current] });
    expect(f.editor.getSnapshot()).toMatchObject({ layers: [current], previewReady: true });
  } finally {
    f.stop();
  }
});

test('limits automatic reconnects and accepts a deliberate manual retry', async () => {
  vi.useFakeTimers();
  const f = connect([]);
  try {
    f.disconnect();
    for (const delay of [500, 1000, 2000, 4000]) {
      await vi.advanceTimersByTimeAsync(delay);
      f.disconnect();
    }
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.connections()).toBe(5);
    expect(f.editor.getSnapshot()).toMatchObject({
      connection: 'disconnected',
      reconnecting: false,
    });
    f.editor.retryPreview();
    expect(f.connections()).toBe(6);
    expect(f.editor.getSnapshot().reconnecting).toBe(true);
  } finally {
    f.stop();
    vi.useRealTimers();
  }
});

test('keeps retrying the configured page until a preview confirms its actual route', () => {
  const f = connect([]);
  const url = origin + '/broken?tab=design#board';
  try {
    f.editor.resetBoard();
    f.editor.attachFrame({ src: url } as HTMLIFrameElement);
    f.editor.retryPreview();
    expect(f.editor.getSnapshot().previewReload?.url).toBe(url);
    f.editor.retryPreview();
    expect(f.editor.getSnapshot().previewReload?.url).toBe(url);
  } finally {
    f.stop();
  }
});

test('uses server history during ordinary iframe navigation', async () => {
  const f = connect([]);
  try {
    f.server({ type: 'HISTORY_UPDATE', currentIndex: 0, stack: [{}], revision: 'history' });
    f.preview({ type: 'tenaoshi:document-departed' });
    expect(f.editor.getSnapshot().previewReady).toBe(false);
    const undo = f.editor.changeHistory('undo');
    const request = f.sent.at(-1);
    expect(request).toMatchObject({ type: 'undo', transactionId: expect.any(String) });
    f.server({ type: 'status', transactionId: request.transactionId, success: true });
    await expect(undo).resolves.toBe(true);
  } finally {
    f.stop();
  }
});

test('a new canvas selection cancels a pending automatic selection', () => {
  const old = layer('old', 7);
  const destination = layer('destination', 10);
  const chosen = layer('chosen', 20);
  const f = connect([old]);
  try {
    f.editor.jsxSelection(destination.id);
    f.preview({ type: 'tenaoshi:dom-tree', tree: [destination, chosen], rendered: true });
    expect(f.posted.at(-1)).toMatchObject({
      type: 'tenaoshi:select-element-by-id',
      instanceId: destination.instanceId,
    });
    f.select(chosen);
    const messages = f.posted.length;
    f.preview({
      type: 'tenaoshi:dom-tree',
      tree: [{ ...destination, instanceId: 'remounted' }, chosen],
      rendered: true,
    });
    expect(f.editor.getSnapshot().selection?.instanceId).toBe(chosen.instanceId);
    expect(f.posted).toHaveLength(messages);
  } finally {
    f.stop();
  }
});

test.each([
  'verified',
  'pending selection',
  'missing remap',
  'missing digest',
  'wrong digest',
  'old digest',
  'wrong instance',
  'repeated',
])(
  'a same-position template remount needs a unique layer and saved revision (%s)',
  async (scenario) => {
    const path = '/fixture/App.svelte';
    const before = 'a'.repeat(64);
    const after = 'b'.repeat(64);
    const selected = { ...layer('selected', 7), id: path + ':1:7' };
    const moved = { ...selected, instanceId: 'new' };
    const f = connect([selected]);
    try {
      f.preview({
        type: 'tenaoshi:overlay',
        source: selected.id,
        instanceId: selected.instanceId,
        sourceDigest: before,
        computedStyles: { tagName: 'span', display: 'block' },
      });
      f.server({ type: 'tree', file: path, requestedFile: path, digest: before });
      const save = f.editor.writeText(f.editor.getSnapshot().selection!, 'updated');
      const tree = scenario === 'repeated' ? [moved, { ...moved, instanceId: 'copy' }] : [moved];
      const child = { ...layer('child', 12), id: path + ':1:12' };
      if (scenario === 'pending selection') {
        tree.push(child);
        f.editor.jsxSelection(child.id);
      }
      f.preview({ type: 'tenaoshi:dom-tree', tree, rendered: true });
      f.preview({
        type: 'tenaoshi:clear-selection',
        ambiguousInstanceId: selected.instanceId,
        remountedTemplate:
          scenario === 'missing digest'
            ? undefined
            : {
                instanceId: scenario === 'wrong instance' ? 'other' : moved.instanceId,
                digest:
                  scenario === 'wrong digest'
                    ? 'c'.repeat(64)
                    : scenario === 'old digest'
                      ? before
                      : after,
              },
      });
      f.server({
        type: 'status',
        transactionId: f.sent.at(-1).batchId,
        success: true,
        changedFiles: [{ path, newDigest: after }],
        selectionRemaps:
          scenario === 'missing remap'
            ? []
            : [
                {
                  oldSourceId: selected.id,
                  oldHash: '00000000',
                  newHash: '00000000',
                  newCoordinates: { line: 1, column: 7 },
                },
              ],
      });
      await save;
      const selections = f.posted.filter(
        (message) => message.type === 'tenaoshi:select-element-by-id',
      );
      if (scenario === 'verified')
        expect(selections).toMatchObject([{ id: moved.id, instanceId: moved.instanceId }]);
      else if (scenario === 'pending selection')
        expect(selections).toMatchObject([{ id: child.id, instanceId: child.instanceId }]);
      else expect(selections).toEqual([]);
    } finally {
      f.stop();
    }
  },
);
