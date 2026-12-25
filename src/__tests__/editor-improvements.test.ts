import { test, expect, vi } from 'vite-plus/test';
import { transformJsx } from '../../packages/server/src/jsx-tools.js';
import { DirectToken } from '../../packages/server/src/direct-token.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { writeMotion, inspectMotion } from '../../packages/server/src/css-motion.js';
import { parseStylesheet } from '../../packages/server/src/css-rule-mutations.js';
import {
  currentArrangement,
  editLayout,
  latestLayouts,
  loadWorkspace,
  remember,
  workspace,
} from '../../packages/overlay/src/react-editor/workspace.js';
import { defaultArrangement } from '../../packages/overlay/src/react-editor/workspace-layouts.js';
import { responsiveBoards } from '../../packages/overlay/src/react-editor/responsive-boards.js';
const jsx = 'const App=()=> <div><span className="label">内容</span><p></p></div>';
const target = {
  action: 'jsx',
  file: 'App.tsx',
  expectedDigest: '0'.repeat(64),
  line: 1,
  column: jsx.indexOf('<span') + 1,
  apply: false,
} as const;
test('park survives reopening, restores byte for byte and moves only once', () => {
  const parked = transformJsx(jsx, { ...target, mode: 'park' }).content;
  const ref = { ...target, column: parked.indexOf('<p>') + 1, slot: 0 };
  expect(transformJsx(parked, { ...ref, mode: 'list' }).items[0].source).toContain('内容');
  expect(transformJsx(parked, { ...ref, mode: 'restore' }).content).toBe(jsx);
  const moved = transformJsx(parked, { ...ref, mode: 'move' }).content;
  expect(moved).toContain('<div><p><span');
  expect(moved.match(/内容/g)).toHaveLength(1);
  expect(() =>
    transformJsx(parked.replace('<p></p>', '<ul></ul>'), { ...ref, mode: 'move' }),
  ).toThrow(/container/);
});
test('static extraction preserves markup and rejects scope dependencies and collisions', () => {
  const request = { ...target, mode: 'extract', name: 'Label' } as const;
  const result = transformJsx(jsx, request);
  expect(result.content).toContain('<div><Label /><p>');
  expect(result.content.split('\n')[Number(result.selection!.split(':')[1]) - 1]).toBe(
    '    <span className="label">内容</span>',
  );
  expect(() => transformJsx(jsx, { ...request, name: 'App' })).toThrow(/already/);
  expect(() => transformJsx(jsx.replace('内容', '{value}'), request)).toThrow(/scope/);
});
test('history reviews only confirmed writes and reverses multiple files', () => {
  const store = new HistoryStore();
  store.push({
    description: 'text',
    diffs: ['a', 'b'].map((file) => ({ file, before: 'old', after: 'new' })),
  });
  const plan = store.prepareRestore(-1);
  expect(store.review().recent?.[0].hunks[0].lines[0].text).toBe('old');
  plan.confirm();
  expect(store.review().recent?.map((f) => f.hunks[0].lines[0].text)).toEqual(['new', 'new']);
  store.prepareRestore(0).confirm();
  expect(store.review().currentIndex).toBe(0);
});
test('scroll animation round trips, can change trigger and respects motion preferences', () => {
  const config = {
    selector: '.card',
    name: 'tenaoshi-rise-in',
    loop: false,
    duration: 600,
    easing: 'ease',
  };
  const range = { start: 10, end: 90 };
  const css = writeMotion('.card {}', 'app.css', { ...config, range });
  expect(css).toContain('@supports (animation-timeline: view())');
  expect(css).toContain('prefers-reduced-motion: no-preference');
  expect(inspectMotion(parseStylesheet(css, 'app.css'), 'app.css', '.card').current?.range).toEqual(
    range,
  );
  expect(writeMotion(css, 'app.css', config)).not.toContain('animation-timeline');
  expect(() => writeMotion(css, 'app.css', { ...config, range: { start: 60, end: 10 } })).toThrow();
});
test('MCP grants are single-use, socket-bound and checked again at commit', async () => {
  const owner = { readyState: 1, send: vi.fn() } as unknown as Parameters<DirectToken['allow']>[0];
  const store = {
    designTokens: () => ({ definitions: [{ id: 'id', name: 'accent', file: 'app.css', line: 2 }] }),
    editToken: async (_id: string, _value: string, _apply: boolean, check: () => void) => {
      await Promise.resolve();
      check();
    },
  } as unknown as Parameters<DirectToken['apply']>[0];
  const direct = new DirectToken();
  const apply = () => direct.apply(store, 'accent · app.css:2', '#fff');
  await expect(apply()).rejects.toThrow();
  direct.allow(owner, 'id', store);
  await expect(direct.apply(store, 'other', '#fff')).rejects.toThrow();
  const pending = apply();
  direct.revoke(owner);
  await expect(pending).rejects.toThrow();
  direct.allow(owner, 'id', store);
  await apply();
  await expect(apply()).rejects.toThrow();
  vi.useFakeTimers();
  try {
    direct.allow(owner, 'id', store);
    vi.advanceTimersByTime(60001);
    await expect(apply()).rejects.toThrow();
  } finally {
    vi.useRealTimers();
  }
});
test('project workspace state stays isolated and rejects malformed views', () => {
  const records = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => records.get(k),
    setItem: (k: string, v: string) => records.set(k, v),
  });
  try {
    loadWorkspace('a');
    remember({ closed: ['one'], view: { zoom: 1, x: 15, y: 10 } });
    loadWorkspace('b');
    expect(workspace).toEqual({});
    loadWorkspace('a');
    expect(workspace.closed).toEqual(['one']);
    const pageLayout = {
      active: 1,
      pages: [
        { path: '/', width: 390 },
        { path: '/pricing', width: 768, height: 900, scheme: 'dark', x: 430, y: 40 },
      ],
    };
    const key = 'tenaoshi.workspace.v1.a';
    records.set(key, JSON.stringify({ pageLayout }));
    remember({ panels: { layers: false, properties: true } });
    loadWorkspace('a');
    expect(workspace.pageLayout).toEqual(pageLayout);
    loadWorkspace('b');
    expect(workspace.pageLayout).toBeUndefined();
    loadWorkspace('a');
    records.delete(key);
    remember({ closed: ['two'] });
    loadWorkspace('a');
    expect(workspace).toEqual({ closed: ['two'] });
    records.set('tenaoshi.workspace.v1.a', '{"view":{"zoom":99,"x":0,"y":0},"sharing":true}');
    loadWorkspace('a');
    expect(workspace).toEqual({});
  } finally {
    vi.unstubAllGlobals();
  }
});
test('rotated preset uses the actual active width without adding inactive devices', () => {
  expect(responsiveBoards(1280, 'phone', 844).map((b) => b.width)).toEqual([1280, 768, 390, 844]);
});

test('named arrangements are isolated by project and preserve legacy settings', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const layout = { id: 'saved-one', name: 'First', arrangement: defaultArrangement };
  try {
    storage.set(
      'tenaoshi.workspace.v1.a',
      JSON.stringify({
        panels: { layers: false, properties: true },
        compact: 'properties',
        closed: ['branch'],
        view: { zoom: 2, x: 24, y: 30 },
      }),
    );
    loadWorkspace('a');
    expect(currentArrangement().layers.shown).toBe(false);
    expect(currentArrangement().compact).toBe('properties');
    expect(editLayout(undefined, layout)).toEqual([layout]);
    loadWorkspace('b');
    expect(latestLayouts()).toEqual([]);
    expect(currentArrangement()).toEqual(defaultArrangement);
    loadWorkspace('a');
    expect(latestLayouts()).toEqual([layout]);
    expect(workspace.closed).toEqual(['branch']);
    expect(workspace.view).toEqual({ zoom: 2, x: 24, y: 30 });
    expect(editLayout(layout, { ...layout, name: 'Renamed' })).toMatchObject([{ name: 'Renamed' }]);
    expect(editLayout(layout)).toBeUndefined();
    expect(editLayout(latestLayouts()[0])).toEqual([]);
  } finally {
    loadWorkspace();
    vi.unstubAllGlobals();
  }
});

test('rejects movement across component and loop boundaries and block children inside paragraphs', () => {
  const source =
    'function A(){return <div><span>Hello</span></div>} function B(){return <div></div>}';
  const parked = transformJsx(source, {
    ...target,
    mode: 'park',
    column: source.indexOf('<span') + 1,
  }).content;
  const move = (code: string, tag: string) =>
    transformJsx(code, { ...target, mode: 'move', slot: 0, column: code.lastIndexOf(tag) + 1 });
  expect(() => move(parked, '<div>')).toThrow(/scope/);
  expect(() =>
    move(parked.replace('</div>}', '{values.map(v=><section></section>)}</div>}'), '<section>'),
  ).toThrow(/scope/);
  const block = jsx.replace('<span', '<div').replace('</span>', '</div>');
  expect(() => move(transformJsx(block, { ...target, mode: 'park' }).content, '<p>')).toThrow(
    /paragraph/,
  );
});
test('accepts literal React styles but rejects dynamic keys, spreads and expressions', () => {
  const extract = (style: string) =>
    transformJsx(jsx.replace('className="label"', style), {
      ...target,
      mode: 'extract',
      name: 'Label',
    });
  expect(extract('style={{color:"red",fontSize:14}}').content).toContain(
    'style={{color:"red",fontSize:14}}',
  );
  for (const expression of [
    'style={{...theme}}',
    'style={{color:value}}',
    'style={{[color]:"red"}}',
    '{...props}',
    'className={styles.foo}',
  ])
    expect(() => extract(expression)).toThrow(/scope/);
});
test('never restores from an obsolete history preview after typing is squashed', () => {
  const history = new HistoryStore();
  const push = (before: string, after: string) =>
    history.push({
      description: 'type',
      squashKey: 'typing',
      diffs: [{ file: 'file.tsx', before, after }],
    });
  push('old', 'new');
  const { revision, stack } = history.review();
  expect(stack[0].diffs).toEqual([{ file: 'file.tsx' }]);
  expect(history.preview(-1, revision).success).toBe(true);
  push('new', 'newer');
  expect(history.preview(-1, revision).success).toBe(false);
  expect(() => history.prepareRestore(-1, revision)).toThrow(/HISTORY_CONFLICT/);
  expect(history.getState().currentIndex).toBe(0);
});
