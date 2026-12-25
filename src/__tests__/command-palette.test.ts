import { afterEach, expect, test, vi } from 'vite-plus/test';
import { editorShortcut } from '../../packages/core/src/window-messages.js';
import {
  paletteBlock,
  paletteEntries,
  searchPalette,
} from '../../packages/overlay/src/react-editor/command-palette-entries.js';
import {
  readRecentCommands,
  rememberCommand,
} from '../../packages/overlay/src/react-editor/command-palette-recent.js';
import type {
  EditorSnapshot,
  Layer,
} from '../../packages/overlay/src/react-editor/editor-model.js';

function keyboard(modifiers: Partial<KeyboardEvent>) {
  return editorShortcut({ key: 'k', ...modifiers } as KeyboardEvent);
}

afterEach(() => vi.unstubAllGlobals());

test('recognizes only the plain Cmd or Ctrl combination outside composition', () => {
  vi.stubGlobal('Element', class {});
  expect(keyboard({ metaKey: true })).toBe('command-palette');
  expect(keyboard({ ctrlKey: true })).toBe('command-palette');
  for (const modifiers of [
    { isComposing: true },
    { keyCode: 229 },
    { repeat: true },
    { defaultPrevented: true },
    { altKey: true },
    { ctrlKey: true },
    { shiftKey: true },
  ]) {
    expect(keyboard({ metaKey: true, ...modifiers })).toBeUndefined();
  }
});

const layer = (id: string, name: string, line: number, children: Layer[] = []): Layer => ({
  id: 'src/App.tsx:' + line + ':4',
  instanceId: id,
  name,
  children,
});

function entries(recent: string[] = []) {
  return paletteEntries(
    [
      layer('header', 'header', 2, [layer('header-button', 'button', 3)]),
      layer('footer', 'footer', 6, [layer('footer-button', 'button', 7)]),
    ],
    '/',
    new Map([['/reports', 'Weekly reports']]),
    {
      files: ['src/App.tsx'],
      components: [
        { file: 'src/Status.tsx', line: 2, column: 1, name: 'Status', exportName: 'StatusCard' },
      ],
      tokens: [
        { file: 'src/app.css', line: 1, name: '--accent', value: '#aabbcc', scope: ':root' },
      ],
      partial: false,
    },
    recent,
  );
}

test('matches names, aliases, category names and source locations in both languages', () => {
  const catalog = entries();
  for (const [query, category, title] of [
    ['保存', 'Command', 'Review staged changes'],
    ['ＯＰＥＲＡＴＩＯＮ undo', 'Command', 'Undo'],
    ['要素 footer button', 'Layer', 'button'],
    ['ソース app.tsx', 'File', 'App.tsx'],
    ['部品 statuscard', 'Component', 'Status'],
    ['変数 #aabbcc', 'Token', '--accent'],
    ['ルート reports', 'Page', 'Weekly reports'],
    ['preferences 外観 ダーク', 'Setting', 'Use dark appearance'],
  ]) {
    expect(searchPalette(catalog, query, [])[0]).toMatchObject({ category, title });
  }
  expect(searchPalette(catalog, '存在しない', [])).toEqual([]);
});

test('keeps same-named layers distinct and identifies their hierarchy and source', () => {
  const buttons = searchPalette(entries(), 'button', []);
  expect(buttons.map(({ detail }) => detail)).toEqual([
    'header · src/App.tsx:3:4',
    'footer · src/App.tsx:7:4',
  ]);
  expect(new Set(buttons.map(({ id }) => id)).size).toBe(2);
  const repeated = paletteEntries(
    [layer('one', 'Button', 5), layer('two', 'Button', 5)],
    '/',
    new Map(),
    undefined,
    [],
  );
  expect(searchPalette(repeated, 'Button', []).map(({ title }) => title)).toEqual([
    'Button (1)',
    'Button (2)',
  ]);
});

test('finds layout wrappers by the same name as the layers panel', () => {
  const catalog = paletteEntries(
    [{ ...layer('wrapper', 'div', 2), autoLayout: true }],
    '/',
    new Map(),
    undefined,
    [],
  );
  for (const query of ['Auto layout', 'オートレイアウト']) {
    expect(searchPalette(catalog, query, [])).toMatchObject([
      { category: 'Layer', title: 'Auto layout' },
    ]);
  }
});

test('combines board, visited and recent paths that differ only in URL encoding', () => {
  const raw = '/日本語.html';
  const encoded = '/%E6%97%A5%E6%9C%AC%E8%AA%9E.html';
  const catalog = paletteEntries(
    [],
    '/',
    new Map([
      [encoded, '日本語ページ'],
      [raw, ''],
    ]),
    undefined,
    ['page:' + raw, 'page:' + encoded.toLowerCase()],
  );
  const matches = searchPalette(catalog, raw, []);
  expect(matches).toMatchObject([
    { title: '日本語ページ', target: { kind: 'page', path: encoded } },
  ]);
  expect(
    searchPalette(catalog, '', ['page:' + raw, 'page:' + encoded]).map(({ id }) => id),
  ).toEqual(['page:' + encoded]);
});

test('retains disabled entries and explains draft, history and connection state', () => {
  const [undo] = searchPalette(entries(), 'undo', []);
  const state = {
    connection: 'ready',
    previewReady: true,
    canUndo: true,
    hasDraft: true,
  } as EditorSnapshot;
  expect(paletteBlock(undo, state)).toBe('Apply or discard staged changes first.');
  expect(paletteBlock(undo, { ...state, hasDraft: false, canUndo: false })).toBe(
    'There is no change to undo.',
  );
  expect(paletteBlock(undo, { ...state, connection: 'disconnected' })).toBe(
    'Connect to Tenaoshi first.',
  );
  expect(paletteBlock(undo, { ...state, hasDraft: false })).toBeUndefined();
});

test('keeps a bounded, deduplicated history per workspace in most-recent order', () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  } as Storage;
  for (let index = 0; index < 20; index++) rememberCommand('A', 'id-' + index, [], storage);
  expect(rememberCommand('A', 'id-15', [], storage).slice(0, 3)).toEqual([
    'id-15',
    'id-19',
    'id-18',
  ]);
  expect(readRecentCommands('A', storage)).toHaveLength(12);
  expect(readRecentCommands('B', storage)).toEqual([]);
  expect(readRecentCommands(undefined, storage)).toEqual([]);
  const recent = ['page:/recent', 'missing', 'undo'];
  expect(searchPalette(entries(recent), ' ', recent).map(({ id }) => id)).toEqual([
    'page:/recent',
    'undo',
  ]);
});
