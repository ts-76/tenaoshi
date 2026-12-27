// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { afterEach, expect, test } from 'vite-plus/test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parse } from '@babel/parser';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
const source =
  'const App = () => <main><section><span>A</span><span>B</span></section><aside /></main>; // keep';
function fixture(code = source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-structure-'));
  roots.push(root);
  const file = path.join(root, 'App.tsx');
  fs.writeFileSync(file, code);
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => history.push({ description: 'Structure', diffs }),
  });
  const ref = (tag: string) => `App.tsx:1:${code.indexOf(tag) + 1}`;
  const op = (tag: string, change: any) => ({
    operationId: 'one',
    filePath: 'App.tsx',
    expectedDigest: contentDigest(code),
    line: 1,
    column: code.indexOf(tag) + 1,
    change,
  });
  return { root, file, history, service, ref, op, read: () => fs.readFileSync(file, 'utf8') };
}

test('rejects reuse of a completed undo ID with different history arguments', async () => {
  const f = fixture();
  const change = await f.service.execute('change', [f.op('<span>A', { type: 'delete' })]);
  expect(change.success).toBe(true);
  const restore = (action: 'undo' | 'redo', revision?: string, entryId?: string) =>
    f.service.restoreHistory('retry', f.history, action, revision, entryId);
  expect((await restore('undo')).success).toBe(true);
  await expect(restore('redo')).rejects.toThrow('TRANSACTION_CONFLICT');
  await expect(restore('undo', 'other')).rejects.toThrow('TRANSACTION_CONFLICT');
  await expect(restore('undo', undefined, 'other')).rejects.toThrow('TRANSACTION_CONFLICT');
  expect(f.history.getState().currentIndex).toBe(-1);
  expect(f.read()).toBe(source);
});

test.each([
  'delete',
  'duplicate',
  'paste',
  'insert',
  'group',
  'ungroup',
  'reorder',
  'reorder-sibling',
  'reparent',
  'arrange',
])('%s persists valid source and has retry-safe undo/redo', async (kind) => {
  const baseline = kind === 'ungroup' ? source.replaceAll('section', 'div') : source;
  const f = fixture(baseline);
  const target = ['paste', 'insert'].includes(kind)
    ? '<aside'
    : kind === 'ungroup'
      ? '<div'
      : '<span>A';
  const changes: Record<string, any> = {
    delete: { type: kind },
    duplicate: { type: kind },
    paste: { type: kind, source: f.ref('<span>A') },
    insert: {
      type: kind,
      elementType: 'rectangle',
      width: 120,
      height: 80,
      styleTarget: { kind: 'tailwind' },
    },
    group: { type: kind, sources: [f.ref('<span>A'), f.ref('<span>B')] },
    ungroup: { type: kind },
    reorder: {
      type: kind,
      parentId: f.ref('<section'),
      siblingId: f.ref('<span>B'),
      position: 'after',
    },
    'reorder-sibling': { type: kind, siblingId: f.ref('<span>B'), position: 'after' },
    reparent: { type: kind, parentId: f.ref('<aside') },
    arrange: { type: kind, action: 'front' },
  };
  const result = await f.service.execute('change', [f.op(target, changes[kind])]);
  expect(result.success, result.error).toBe(true);
  const updated = f.read();
  expect(() =>
    parse(updated, { sourceType: 'module', plugins: ['jsx', 'typescript'] }),
  ).not.toThrow();
  expect(updated).toContain('// keep');
  expect(updated).not.toBe(baseline);
  if (kind === 'delete') {
    expect(updated).not.toContain('>A</span>');
    expect(result.deletedSourceIds).toContain(f.ref('<span>A'));
  }
  if (['duplicate', 'paste'].includes(kind)) expect(updated.match(/>A<\/span>/g)).toHaveLength(2);
  if (['reorder', 'reorder-sibling', 'arrange'].includes(kind))
    expect(updated.indexOf('>B</span>')).toBeLessThan(updated.indexOf('>A</span>'));
  if (kind === 'insert') expect(updated).toMatch(/className="[^"]*w-(?:\[120px\]|30)/);
  const undo = await f.service.restoreHistory('undo', f.history, 'undo');
  expect(undo.success, undo.error).toBe(true);
  expect(f.read()).toBe(baseline);
  expect(await f.service.restoreHistory('undo', f.history, 'undo')).toEqual(undo);
  expect(f.history.getState().currentIndex).toBe(-1);
  expect((await f.service.restoreHistory('redo', f.history, 'redo')).success).toBe(true);
  expect(f.read()).toBe(updated);
});

test.each([
  ['delete', '<main', { type: 'delete' }],
  ['cycle', '<section', { type: 'reparent', parentId: 'App.tsx:1:33' }],
  ['unknown', '<span>A', { type: 'not-an-operation' }],
  ['cross-file', '<aside', { type: 'paste', source: '../other/App.tsx:1:1' }],
  ['bad-target', '<span>A', { type: 'reorder', parentId: 'App.tsx:1:99999' }],
])('rejects %s without source or history changes', async (_name, tag, change) => {
  const f = fixture();
  const result = await f.service.execute('bad', [f.op(tag as string, change)]);
  expect(result.success).toBe(false);
  expect(f.read()).toBe(source);
  expect(f.history.getState().stack).toHaveLength(0);
});

test.each([
  ['a different parent', '<section><span>A</span></section><aside><span>B</span></aside>'],
  ['an interleaved expression', '<section><span>A</span>{item}<span>B</span></section>'],
  ['interleaved text', '<section><span>A</span>plain text<span>B</span></section>'],
])('rejects dragging across %s without saving', async (_name, children) => {
  const code = `const App = () => <main>${children}</main>;`;
  const f = fixture(code);
  const result = await f.service.execute('blocked', [
    f.op('<span>A', {
      type: 'reorder-sibling',
      siblingId: f.ref('<span>B'),
      position: 'after',
    }),
  ]);
  expect(result.success).toBe(false);
  expect(f.read()).toBe(code);
  expect(f.history.getState().stack).toHaveLength(0);
});

test.each(['before', 'after'])(
  'moves a subtree %s a sibling in a different parent and remaps it',
  async (position) => {
    const code =
      'const App = () => <main><section><div><strong>Nested</strong></div></section><aside><p>Stay</p></aside></main>;';
    const f = fixture(code);
    const result = await f.service.execute('move', [
      f.op('<div', {
        type: 'reparent',
        parentId: f.ref('<aside'),
        siblingId: f.ref('<p'),
        position,
      }),
    ]);
    expect(result.success, result.error).toBe(true);
    const updated = f.read();
    expect(updated).toMatch(/<section>\s*<\/section>/);
    const moved = '<div><strong>Nested</strong></div>';
    const aside = updated.slice(updated.indexOf('<aside>'), updated.indexOf('</aside>'));
    expect(aside).toContain(moved);
    const movedBeforeAnchor = aside.indexOf(moved) < aside.indexOf('<p>Stay</p>');
    expect(movedBeforeAnchor).toBe(position === 'before');
    const selectedSource = result.selectionRemaps!.find(
      (remap) => remap.oldSourceId === f.ref('<div'),
    );
    const descendant = result.selectionRemaps!.find(
      (remap) => remap.oldSourceId === f.ref('<strong'),
    );
    expect(selectedSource).toBeDefined();
    expect(descendant).toBeDefined();
    expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
    expect(f.read()).toBe(code);
    expect((await f.service.restoreHistory('redo', f.history, 'redo')).success).toBe(true);
    expect(f.read()).toBe(updated);
  },
);

test('rejects reparenting relative to a sibling outside the destination', async () => {
  const f = fixture();
  const result = await f.service.execute('move', [
    f.op('<span>A', {
      type: 'reparent',
      parentId: f.ref('<aside'),
      siblingId: f.ref('<span>B'),
      position: 'before',
    }),
  ]);
  expect(result.error).toContain('The sibling must belong to the destination.');
  expect(f.read()).toBe(source);
  expect(f.history.getState().stack).toHaveLength(0);
});

test.each([
  '<button id="same">A</button>',
  '<Button {...props} />',
  '<button>{readValue()}</button>',
])('rejects unsafe copy of %s', async (element) => {
  const code = `const App = () => <main>${element}</main>;`;
  const f = fixture(code);
  const result = await f.service.execute('copy', [f.op(element, { type: 'duplicate' })]);
  expect(result.error).toContain('UNSUPPORTED_OPERATION');
  expect(f.read()).toBe(code);
});

test('rejects the legacy inline movement operation without creating a sidecar', async () => {
  const f = fixture();
  const result = await f.service.execute('move', [
    f.op('<span>A', {
      type: 'position',
      value: { position: 'relative', left: '12px', top: '8px' },
    }),
  ]);
  expect(result.error).toMatch(/^INLINE_STYLE_DISABLED:/);
  expect(f.read()).toBe(source);
  expect(fs.readdirSync(f.root)).toEqual(['App.tsx']);
});

test.each([
  ['layout.css', "import './layout.css'; ", '.app-div', 'className="app-div-2"', '.app-div-2'],
  [
    'layout.module.scss',
    "import * as styles from './layout.module.scss'; ",
    '.div',
    'className={styles.div2}',
    '.div2',
  ],
])(
  'inserts into %s and reverts JSX and CSS in one history step',
  async (file, importLine, existing, attribute, selector) => {
    const baseline = importLine + source;
    const f = fixture(baseline);
    const cssFile = path.join(f.root, file);
    const css = `${existing} { color: red; }\n`;
    fs.writeFileSync(cssFile, css);
    const styleTarget = { kind: 'stylesheet', file };
    const result = await f.service.execute('insert', [
      f.op('<aside', {
        type: 'insert',
        elementType: 'ellipse',
        width: 120,
        height: 80,
        x: 15,
        y: 20,
        styleTarget,
      }),
    ]);
    expect(result.success, result.error).toBe(true);
    expect(result.changedFiles).toHaveLength(2);
    expect(f.read()).toContain(attribute);
    expect(f.read()).not.toContain('style=');
    const authored = fs.readFileSync(cssFile, 'utf8');
    expect(authored).toContain(selector);
    for (const declaration of [
      'width: 120px',
      'height: 80px',
      'border-radius: 50%',
      'position: absolute',
      'left: 15px',
      'top: 20px',
    ]) {
      expect(authored).toContain(declaration);
    }
    expect(await f.service.restoreHistory('undo', f.history, 'undo')).toMatchObject({
      success: true,
    });
    expect(f.read()).toBe(baseline);
    expect(fs.readFileSync(cssFile, 'utf8')).toBe(css);
  },
);

test('requires a style target for insertion and an imported binding for a CSS Module target', async () => {
  const f = fixture();
  const cssFile = path.join(f.root, 'layout.module.css');
  fs.writeFileSync(cssFile, '');
  const insert = { type: 'insert', elementType: 'rectangle' };
  expect(await f.service.execute('insert-without-target', [f.op('<aside', insert)])).toMatchObject({
    success: false,
    error: expect.stringMatching(/^INLINE_STYLE_DISABLED:/),
  });
  expect(
    await f.service.execute('insert-without-import', [
      f.op('<aside', {
        ...insert,
        styleTarget: { kind: 'stylesheet', file: 'layout.module.css' },
      }),
    ]),
  ).toMatchObject({ success: false, error: expect.stringMatching(/^INVALID_TARGET:/) });
  expect(f.read()).toBe(source);
  expect(fs.readFileSync(cssFile, 'utf8')).toBe('');
  expect(f.history.getState().stack).toHaveLength(0);
});

test('accepts an absolute loaded stylesheet only within the project', async () => {
  const f = fixture();
  const inside = path.join(fs.realpathSync(f.root), 'layout.css');
  const outside = path.join(fixture().root, 'layout.css');
  fs.writeFileSync(inside, '');
  fs.writeFileSync(outside, '');
  const op = (file: string) =>
    f.op('<aside', {
      type: 'insert',
      elementType: 'frame',
      styleTarget: { kind: 'stylesheet', file },
    });
  expect(await f.service.execute('outside', [op(outside)])).toMatchObject({
    success: false,
    error: expect.stringMatching(/^INVALID_PATH:/),
    changedFiles: [],
  });
  expect(f.read()).toBe(source);
  expect(fs.readFileSync(outside, 'utf8')).toBe('');
  expect(await f.service.execute('inside', [op(inside)])).toMatchObject({ success: true });
  expect(f.read()).toContain('className="app-div"');
  expect(fs.readFileSync(inside, 'utf8')).toContain('.app-div');
});

test('adds and removes a marked auto-layout wrapper with a stylesheet class', async () => {
  const f = fixture();
  const file = 'layout.css';
  fs.writeFileSync(path.join(f.root, file), '');
  const wrapper = await f.service.execute('wrap', [
    f.op('<span>A', {
      type: 'auto-layout',
      sources: [f.ref('<span>A'), f.ref('<span>B')],
      direction: 'column',
      styleTarget: { kind: 'stylesheet', file },
    }),
  ]);
  expect(wrapper.success, wrapper.error).toBe(true);
  const current = f.read();
  expect(current).toContain('<div data-gl-auto-layout="" className="app-div">');
  expect(fs.readFileSync(path.join(f.root, file), 'utf8')).toMatch(
    /display:\s*flex;\s*flex-direction:\s*column/,
  );
  const offset = current.slice(0, current.indexOf('<div data-gl-auto-layout')).split('\n');
  const unwrapped = await f.service.execute('unwrap', [
    {
      ...f.op('<span>A', { type: 'remove-auto-layout' }),
      expectedDigest: contentDigest(current),
      line: offset.length,
      column: offset.at(-1)!.length + 1,
    },
  ]);
  expect(unwrapped.success, unwrapped.error).toBe(true);
  expect(f.read()).not.toContain('data-gl-auto-layout');
  expect(f.read()).toContain('<span>A</span><span>B</span>');
});

test.each(['paste', 'reparent'])(
  'rejects %s of a component reference across lexical scopes',
  async (type) => {
    const code =
      'const A = () => { const Widget = () => <span />; return <main><Widget /></main>; }; const B = () => <aside />;';
    const f = fixture(code);
    const change =
      type === 'paste' ? { type, source: f.ref('<Widget') } : { type, parentId: f.ref('<aside') };
    const result = await f.service.execute('scope', [
      f.op(type === 'paste' ? '<aside' : '<Widget', change),
    ]);
    expect(result.error).toContain('lexical bindings');
    expect(f.read()).toBe(code);
    expect(f.history.getState().stack).toHaveLength(0);
  },
);

test.each([
  'children="existing"',
  'dangerouslySetInnerHTML={{ __html: "existing" }}',
  '{...props}',
])('rejects insertion into a destination controlled by %s', async (attributes) => {
  const code = `const App = () => <main><aside ${attributes} /></main>;`;
  const f = fixture(code);
  const result = await f.service.execute('insert', [
    f.op('<aside', { type: 'insert', elementType: 'rectangle' }),
  ]);
  expect(result.error).toContain('Destination children');
  expect(f.read()).toBe(code);
});

test('remaps original siblings across duplication without assigning the copy their identity', async () => {
  const f = fixture();
  const result = await f.service.execute('duplicate', [f.op('<span>A', { type: 'duplicate' })]);
  expect(result.success, result.error).toBe(true);
  const mappedA = result.selectionRemaps.find((item) => item.oldSourceId === f.ref('<span>A'))!;
  const mappedB = result.selectionRemaps.find((item) => item.oldSourceId === f.ref('<span>B'))!;
  const next = await f.service.execute('edit-original', [
    {
      operationId: 'edit',
      filePath: 'App.tsx',
      expectedDigest: mappedB.newDigest,
      ...mappedB.newCoordinates,
      hash: mappedB.newHash,
      change: { type: 'text', value: 'Original B' },
    },
  ]);
  expect(next.success, next.error).toBe(true);
  expect(f.read().match(/>A<\/span>/g)).toHaveLength(2);
  expect(f.read()).toContain('>Original B</span>');
  expect(mappedA.newCoordinates.column).toBe(source.indexOf('<span>A') + 1);
});

test('a structural no-op does not create an empty undo entry', async () => {
  const f = fixture();
  const result = await f.service.execute('already-back', [
    f.op('<span>A', { type: 'arrange', action: 'back' }),
  ]);
  expect(result.success, result.error).toBe(true);
  expect(result.changedFiles).toEqual([]);
  expect(f.history.getState().stack).toHaveLength(0);
});

test('a move can end a transaction that first removes inline offsets, and one undo restores both', async () => {
  const code =
    "const App = () => <main><section><span style={{ position: 'relative', color: 'red' }}>A</span><span>B</span></section><aside /></main>;";
  const f = fixture(code);
  const result = await f.service.execute('flow', [
    {
      ...f.op('<span style', {
        type: 'remove-style',
        value: ['position'],
        removeEmptyAttribute: true,
      }),
      operationId: 'flow:0',
    },
    {
      ...f.op('<span style', {
        type: 'reorder-sibling',
        siblingId: f.ref('<span>B'),
        position: 'after',
      }),
      operationId: 'flow:1',
    },
  ]);
  expect(result.success, result.error).toBe(true);
  const updated = f.read();
  expect(updated).not.toContain("position: 'relative'");
  expect(updated).toContain("color: 'red'");
  expect(updated.indexOf('>B</span>')).toBeLessThan(updated.indexOf('>A</span>'));
  expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
  expect(f.read()).toBe(code);
});

test('a structural action still refuses other edits after it or a second structural action', async () => {
  const f = fixture();
  for (const operations of [
    [
      f.op('<span>A', { type: 'reorder-sibling', siblingId: f.ref('<span>B'), position: 'after' }),
      f.op('<span>A', { type: 'append-class', value: 'late' }),
    ],
    [
      f.op('<span>A', { type: 'text', value: 'X' }),
      f.op('<span>A', { type: 'reorder-sibling', siblingId: f.ref('<span>B'), position: 'after' }),
    ],
  ]) {
    const result = await f.service.execute(
      'mixed',
      operations.map((op, index) => ({ ...op, operationId: `mixed:${index}` })),
    );
    expect(result.success).toBe(false);
    expect(f.read()).toBe(source);
  }
});

test.each(['section', 'article', 'nav', 'header'])('inserts a semantic <%s> frame', async (tag) => {
  const f = fixture();
  const result = await f.service.execute('insert', [
    f.op('<aside', {
      type: 'insert',
      elementType: 'frame',
      tag,
      styleTarget: { kind: 'tailwind' },
    }),
  ]);
  expect(result.success, result.error).toBe(true);
  expect(f.read()).toMatch(new RegExp('<aside>\\s*<' + tag + '\\b'));
});

test.each([
  ['<p />', '<p', 'section'],
  ['<button />', '<button', 'div'],
  ['<ul />', '<ul', 'article'],
  ['<header><div /></header>', '<div', 'footer'],
  ['<footer><section /></footer>', '<section', 'header'],
  ['<div />', '<div', 'script'],
])('rejects invalid frame insertion into %s without history', async (jsx, target, tag) => {
  const code = 'const App = () => ' + jsx;
  const f = fixture(code);
  const result = await f.service.execute('insert', [
    f.op(target, { type: 'insert', elementType: 'frame', tag, styleTarget: { kind: 'tailwind' } }),
  ]);
  expect(result.success).toBe(false);
  expect(f.read()).toBe(code);
  expect(f.history.getState().stack).toHaveLength(0);
});

test.each(['reparent', 'paste'])('checks nested landmarks during %s', async (type) => {
  const code =
    'const App = () => <main><section><header /></section><footer><div /></footer></main>';
  const f = fixture(code);
  const result = await f.service.execute(type, [
    type === 'reparent'
      ? f.op('<section', { type, parentId: f.ref('<div') })
      : f.op('<div', { type, source: f.ref('<section') }),
  ]);
  expect(result.error).toContain('<header> cannot go inside <footer>');
  expect(f.read()).toBe(code);
  expect(f.history.getState().stack).toHaveLength(0);
});

test.each(['insert', 'paste', 'reparent'])(
  '%s keeps a trailing figure caption last',
  async (type) => {
    const f = fixture(
      'const App = () => <main><section /><figure><img /><figcaption>Caption</figcaption>{/* keep */} </figure></main>',
    );
    const change =
      type === 'insert'
        ? { type, elementType: 'frame', tag: 'section', styleTarget: { kind: 'tailwind' } }
        : type === 'paste'
          ? { type, source: f.ref('<section') }
          : { type, parentId: f.ref('<figure') };
    const result = await f.service.execute(type, [
      f.op(type === 'reparent' ? '<section' : '<figure', change),
    ]);
    expect(result.success, result.error).toBe(true);
    expect(f.read()).toMatch(
      /<figure>\s*<img\s*\/>\s*<section[^]*?<figcaption>Caption<\/figcaption>\s*\{\/\* keep \*\/\}\s*<\/figure>/,
    );
  },
);

test('JSX inside an attribute is not a rendered descendant of a moved frame', async () => {
  const f = fixture(
    'const App = () => <main><section><Panel slot={<header />} /></section><footer /></main>',
  );
  const result = await f.service.execute('move', [
    f.op('<section', { type: 'reparent', parentId: f.ref('<footer') }),
  ]);
  expect(result.success, result.error).toBe(true);
  expect(f.read()).toMatch(/<footer>\s*<section>/);
});

test.each([
  ['h2', 'address'],
  ['main', 'section'],
])('blocks moving %s under %s through a wrapper', async (tag, outer) => {
  const code = `const App = () => <div><${tag} /><${outer}><div id="target" /></${outer}></div>`;
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<' + tag, { type: 'reparent', parentId: f.ref('<div id') }),
  ]);
  expect(result.error).toContain(`<${tag}> cannot go inside <${outer}>`);
  expect(f.read()).toBe(code);
});

test.each([
  ['<div children={<header />} />', false],
  ['<div children={<header />}>{/* comment */}</div>', false],
  ['<div children={<header />}><span>Text</span></div>', true],
  ['<div children={<header />}>{null}</div>', true],
] as const)('checks rendered children of %s', async (content, allowed) => {
  const code = `const App = () => <main><section>${content}</section><footer /></main>`;
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<section', { type: 'reparent', parentId: f.ref('<footer') }),
  ]);
  expect(result.success, result.error).toBe(allowed);
  if (!allowed) {
    expect(result.error).toContain('<header> cannot go inside <footer>');
    expect(f.read()).toBe(code);
  }
});

test('empty expressions after a figure caption do not change the insertion point', async () => {
  const f = fixture(
    'const App = () => <figure><img /><figcaption>Caption</figcaption>{null}{false}{true}{""}</figure>',
  );
  const result = await f.service.execute('insert', [
    f.op('<figure', {
      type: 'insert',
      elementType: 'frame',
      tag: 'nav',
      styleTarget: { kind: 'tailwind' },
    }),
  ]);
  expect(result.success, result.error).toBe(true);
  expect(f.read()).toMatch(/<img\s*\/>\s*<nav[^]*<figcaption>/);
});

test.each([
  ['layout-shell', true],
  ['form', true],
  ['form aria-label="Settings"', false],
  ['form aria-labelledby="title"', false],
  ['form aria-labelledby="missing title"', false],
  ['form aria-labelledby="missing"', true],
  ['form aria-labelledby="missing" onSubmit={submit}', true],
  ['form aria-label={""}', true],
  ['form title={" "}', true],
  ['form aria-label={name}', false],
  ['form aria-labelledby={refId}', false],
  ['form title="Settings"', false],
  ['search', false],
] as const)('checks main placement inside <%s>', async (outer, allowed) => {
  const code = `const App = () => <div><span id="title">Settings</span><main /><${outer} /></div>`;
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<main', { type: 'reparent', parentId: f.ref('<' + outer) }),
  ]);
  expect(result.success, result.error).toBe(allowed);
  if (!allowed) expect(f.read()).toBe(code);
});

test('resolves label targets outside a conditional form', async () => {
  const code =
    'const App = () => <><span id={"title"}>Settings</span><main />{ok && <form aria-labelledby="title" />}</>';
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<main', { type: 'reparent', parentId: f.ref('<form') }),
  ]);
  expect(result.error).toContain('<main> cannot go inside <form>');
  expect(f.read()).toBe(code);
});

test.each([
  ['const Heading = () => <h2 id="settings-title">Settings</h2>;', '<Heading />'],
  ['const heading = <h2 id="settings-title">Settings</h2>;', '{heading}'],
  ['import Heading from "./Heading";', '<Heading />'],
  ['', '{props.heading}'],
  ['', '<h2 {...attrs}>Settings</h2>'],
  ['const AppShell = () => <><h2 id="settings-title">Settings</h2><App /></>;', ''],
])('preserves a possible external form label in %s %s', async (setup, sibling) => {
  const code = `${setup} const App = () => <div>${sibling}<main /><form aria-labelledby="settings-title" /></div>`;
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<main', { type: 'reparent', parentId: f.ref('<form') }),
  ]);
  expect(result.error).toContain('<main> cannot go inside <form>');
  expect(f.read()).toBe(code);
  expect(f.history.getState().stack).toHaveLength(0);
});

test.each(['createElement', 'React.createElement', 'h'])(
  'preserves a form label supplied by a surrounding %s call',
  async (factory) => {
    const code = `const App = () => ${factory}("div", null, ${factory}("h2", { id: "settings-title" }, "Settings"), <div><main /><form aria-labelledby="settings-title" /></div>)`;
    const f = fixture(code);
    const result = await f.service.execute('move', [
      f.op('<main', { type: 'reparent', parentId: f.ref('<form') }),
    ]);
    expect(result.error).toContain('<main> cannot go inside <form>');
    expect(f.read()).toBe(code);
    expect(f.history.getState().stack).toHaveLength(0);
  },
);

test.each([
  [
    'import { hydrateRoot } from "react-dom/client"; hydrateRoot(container, [createElement("h2", {id:"title"}, "Settings"), TREE])',
    false,
  ],
  [
    'import { memo } from "react"; const App = memo(() => [TREE, React.createElement("h2", {id:"title"})])',
    false,
  ],
  [
    'import { createRoot } from "react-dom/client"; createRoot(container).render([[h("h2", {id:"title"})], TREE])',
    false,
  ],
  ['const heading = h("h2", {id:"title"}); const App = () => [heading, TREE]', false],
  ['const App = () => [visible ? <h2 id="other">Settings</h2> : null, TREE]', true],
  ['const App = () => [visible ? null : [<h2 id="other" />], TREE]', true],
  ['const App = () => [visible ? null : <h2 id="title" />, TREE]', false],
  ['const App = () => [visible ? h("h2", {id:"title"}) : null, TREE]', false],
  ['const App = () => { const layout = TREE; return [h("h2", {id:"title"}), layout] }', false],
  ['const layout = TREE; const alias = layout; const App = () => [alias, [heading]]', false],
  ['const layout = TREE; const App = () => ok ? [layout, null] : [heading, layout]', false],
  ['const layout = TREE; const App = () => [<h2 id="other" />, layout]', true],
  [
    'const layout = TREE; const App = () => [layout, null]; const Other = (layout) => [heading, layout]',
    true,
  ],
  ['const layout = TREE; const App = () => [visible && <h2 id="other"/>, layout]', true],
  ['const App = () => [visible && <h2 id="title"/>, TREE]', false],
  ['const App = () => [visible && h("h2", {id:"title"}), TREE]', false],
  [
    'const layout = TREE; const choices = [layout, h("h2", {id:"title"})]; const App = () => choices[0]',
    true,
  ],
  ['const App = () => [heading, TREE][1]', true],
  [
    'const layout = TREE; const choices = [layout, h("h2", {id:"title"})] as const; const App = () => choices[0]',
    true,
  ],
  ['const App = () => ([heading, TREE] as const)[1]', true],
  [
    'const choices = [TREE, heading] as const satisfies readonly unknown[]; const App = () => choices![0 as const]',
    true,
  ],
  [
    'const choices = [TREE, heading] as const; const App = () => visible ? choices[0] : choices',
    false,
  ],
  [
    'const choices = [TREE, heading] as const; const App = () => [choices[0], [<h2 id="other" />] as const]',
    true,
  ],
  ['const App = () => [TREE, ([<h2 id="other" />] as const) satisfies readonly unknown[]]', true],
  ['const App = () => [TREE, [<h2 id="title" />] as const]', false],
  ['const App = () => [TREE, [h("h2", {id:"title"})] as const]', false],
  ['const choices = [TREE, heading] as const; const App = () => choices[i as 0]', false],
  ['const choices = [TREE, heading] as const; const App = () => [choices[0], otherHeading]', false],
  ['const choices = [TREE, heading]; const App = () => [choices[0], choices[1]]', false],
  ['const choices = [TREE, heading]; const App = () => visible ? choices[0] : choices', false],
  ['const choices = [TREE, heading]; const App = () => [choices[0], otherHeading]', false],
  ['const choices = [TREE, heading]; const App = () => choices[i]', false],
  [
    'import {createElement as h} from "react"; const Layout = () => TREE; const App = () => h("div", null, h("h2", {id:"title"}), h(Layout))',
    false,
  ],
  [
    'import React from "react"; function Layout() { return TREE } const App = () => React.createElement("div", null, React.createElement("h2", {id:"title"}), React.createElement(Layout))',
    false,
  ],
  [
    'const Layout = function() { return TREE }; const Alias = Layout; const App = () => [heading, h(Alias)]',
    false,
  ],
  ['import {memo} from "react"; const Layout = () => TREE; const App = memo(Layout)', true],
  ['function Layout() { return TREE } const App = (Layout) => [heading, h(Layout)]', true],
  [
    'import {createElement as h} from "react"; import {createRoot} from "react-dom/client"; const Layout = () => TREE; createRoot(container).render(h(Layout))',
    true,
  ],
  [
    'import React from "react"; import {createRoot} from "react-dom/client"; function Layout() { return TREE } createRoot(container).render(React.createElement(Layout, null))',
    true,
  ],
  [
    'import {createElement as h} from "react"; import {createRoot} from "react-dom/client"; const Layout = () => TREE; createRoot(container).render([h("h2", {id:"title"}), h(Layout)])',
    false,
  ],
  [
    'import {createElement as h} from "react"; const Layout = () => TREE; const App = () => h(Layout, null, h("h2", {id:"title"}))',
    false,
  ],
  [
    'import {createElement as h} from "other"; const Layout = () => TREE; const App = () => h(Layout)',
    false,
  ],
  ['const App = () => [TREE, ...headings]', false],
  ['const App = () => [TREE, [<h2 id="other">Settings</h2>, null, "text"]]', true],
  ['const App = () => [<h2 id="title">Settings</h2>, TREE]', false],
  ['import { memo } from "react"; const App = memo(() => TREE)', true],
  ['import React from "react"; const App = React.memo(function App() { return TREE })', true],
  [
    'import { memo as wrap } from "react"; const App = wrap(() => <><h2 id="title"/>TREE</>)',
    false,
  ],
  ['import { memo } from "other"; const App = memo(() => TREE)', false],
  ['import { memo } from "react"; const App = memo(Other, () => TREE)', false],
  ['import ReactDOM from "react-dom/client"; ReactDOM.createRoot(container).render(TREE)', true],
  ['import { hydrateRoot } from "react-dom/client"; hydrateRoot(container, TREE)', true],
  ['import Client from "react-dom/client"; Client.hydrateRoot(container, TREE)', true],
  [
    'import { hydrateRoot } from "react-dom/client"; hydrateRoot(container, <><h2 id="title"/>TREE</>)',
    false,
  ],
  ['import { hydrateRoot } from "other"; hydrateRoot(container, TREE)', false],
  ['import { createRoot } from "react-dom/client"; createRoot(container).render(TREE)', true],
  [
    'import { createRoot as mount } from "react-dom/client"; const root = mount(container); root.render(TREE)',
    true,
  ],
  ['import * as Client from "react-dom/client"; Client.createRoot(container).render(TREE)', true],
  [
    'import { createRoot } from "react-dom/client"; createRoot(container).render(<><h2 id="title">Settings</h2>TREE</>)',
    false,
  ],
  ['import { createRoot } from "other"; createRoot(container).render(TREE)', false],
  [
    'const App = () => h("div", null, h("h2", { id: "title" }, "Settings"), rows.map(row => TREE))',
    false,
  ],
  [
    'const App = () => React.createElement("div", null, React.createElement("h2", { id: "title" }), rows.map(function () { return TREE }))',
    false,
  ],
] as const)('checks possible label siblings around %s', async (wrapper, allowed) => {
  const code = wrapper.replace('TREE', '<div><main /><form aria-labelledby="title" /></div>');
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<main', { type: 'reparent', parentId: f.ref('<form') }),
  ]);
  expect(result.success, result.error).toBe(allowed);
  if (!allowed) {
    expect(result.error).toContain('<main> cannot go inside <form>');
    expect(f.read()).toBe(code);
    expect(f.history.getState().stack).toHaveLength(0);
  }
});

test.each([
  ['h("h2", {id: "title"}, "Settings")', false],
  ['React.createElement("h2", {"id": "title"})', false],
  ['h("h2", {["id"]: "title"} as const)', false],
  ['h("h2", {id: dynamicId})', false],
  ['h("h2", {...props})', false],
  ['h("h2", {id: "other"})', true],
  ['h("h2", null, "Settings")', true],
  ['otherFactory("h2", {id: "title"})', true],
  ['((h) => h("h2", {id: "title"}))(otherFactory)', true],
] as const)('checks form label IDs across React roots with %s', async (heading, allowed) => {
  const code = `import React, { createElement as h } from "react"; import { createRoot } from "react-dom/client"; const Layout = () => <div><main /><form aria-labelledby="title" /></div>; createRoot(a).render(h(Layout)); createRoot(b).render(${heading})`;
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<main', { type: 'reparent', parentId: f.ref('<form') }),
  ]);
  expect(result.success, result.error).toBe(allowed);
  if (!allowed) {
    expect(result.error).toContain('<main> cannot go inside <form>');
    expect(f.read()).toBe(code);
    expect(f.history.getState().stack).toHaveLength(0);
  }
});

test.each([
  ['const App = () => [layout, <div {...{children: <h2 id="title" />}} />][0]', true],
  ['const App = () => [layout, h("div", null, ...[HEADING])][0]', true],
  ['const App = () => [layout, h("div", {...{children: HEADING}})][0]', true],
  ['const App = () => [layout, <div {...{children: createRoot(b).render(HEADING)}} />][0]', false],
  ['const App = () => [layout, h("div", null, ...[createRoot(b).render(HEADING)])][0]', false],
  [
    'import Heading from "./Heading"; createRoot(a).render(layout); createRoot(b).render(h(Heading))',
    false,
  ],
  [
    'import {Heading as Title} from "./Heading"; const Alias = Title; createRoot(a).render(layout); createRoot(b).render(h(Alias))',
    false,
  ],
  [
    'import * as UI from "./Heading"; createRoot(a).render(layout); createRoot(b).render(h(UI.Heading))',
    false,
  ],
  ['import Heading from "./Heading"; const App = () => [layout, h(Heading)][0]', true],
  [
    'import Heading from "./Heading"; createRoot(b).render(h(Heading!)); createRoot(a).render(layout)',
    false,
  ],
  [
    'import Heading from "./Heading"; const Alias = Heading as React.ComponentType; createRoot(b).render(h(Alias)); createRoot(a).render(layout)',
    false,
  ],
  [
    'import {Fragment} from "react"; createRoot(b).render(h(Fragment, null, h("p", null, "Other"))); createRoot(a).render(layout)',
    true,
  ],
  [
    'import React from "react"; createRoot(b).render(h(React.Fragment, null, h("p", null, "Other"))); createRoot(a).render(layout)',
    true,
  ],
  [
    'import * as React from "react"; const F = React.Fragment!; createRoot(b).render(h(F, null, h("p"))); createRoot(a).render(layout)',
    true,
  ],
  [
    'import {Fragment as F} from "react"; createRoot(b).render(h(F, null, HEADING)); createRoot(a).render(layout)',
    false,
  ],
  [
    'import {Fragment} from "./other"; createRoot(b).render(h(Fragment)); createRoot(a).render(layout)',
    false,
  ],
  [
    'import {Fragment} from "react"; import {headingProps} from "./heading"; createRoot(b).render(h(...[Fragment, null, headingProps.children], null)); createRoot(a).render(layout)',
    false,
  ],
  [
    'import {Fragment} from "react"; const matching = <p id="title">Settings</p>; createRoot(b).render(h(Fragment, null, matching)); createRoot(a).render(layout)',
    false,
  ],
  ['const choices = [layout, HEADING]; const App = () => choices[0]', true],
  ['const choices = [HEADING, layout] as const; const App = () => choices[1]', true],
  ['const App = () => [layout, <h2 id="title" />][0]', true],
  ['const App = () => [layout, [visible ? HEADING : null] as const][0]', true],
  [
    'const root = createRoot(b); const App = () => [layout, h("div", null, root.render(HEADING))][0]',
    false,
  ],
  ['const App = () => [layout, <div data-value={createRoot(b).render(HEADING)} />][0]', false],
  [
    'const App = () => [layout, <><div>{createRoot(b).render(<h2 id="title" />)}</div></>][0]',
    false,
  ],
  ['const App = () => [layout, h("div", {value: createRoot(b).render(HEADING)})][0]', false],
  ['const App = () => [layout, h("div", null, HEADING)][0]', true],
  ['const App = () => [layout, <div data-value={HEADING}><h2 id="title" /></div>][0]', true],
  ['const App = () => [layout, <div>{createRoot(b).render(<h2 id="other" />)}</div>][0]', true],
  ['const App = () => [layout, createRoot(b).render(HEADING)][0]', false],
  [
    'const choices = [layout, HEADING]; const App = () => choices[0]; const Other = () => choices[1]',
    false,
  ],
  ['const choices = [layout, HEADING]; const App = () => choices[i]', false],
  [
    'const choices = [layout, HEADING]; const App = () => choices[0]; createRoot(b).render(HEADING)',
    false,
  ],
] as const)('checks which heading alternatives can render in %s', async (wrapper, allowed) => {
  const code = `import {createElement as h} from "react"; import {createRoot} from "react-dom/client"; const layout = <div><main /><form aria-labelledby="title" /></div>; ${wrapper.replaceAll('HEADING', 'h("h2", {id:"title"}, "Settings")')}`;
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<main', { type: 'reparent', parentId: f.ref('<form') }),
  ]);
  expect(result.success, result.error).toBe(allowed);
  if (!allowed) {
    expect(result.error).toContain('<main> cannot go inside <form>');
    expect(f.read()).toBe(code);
    expect(f.history.getState().stack).toHaveLength(0);
  }
});

test.each([
  ['...[null, headingProps.children], null', false],
  ['null, extra', true],
  ['{children: alias}', true],
  ['null, mutable', false],
  ['headingProps', false],
  ['null, headingProps.children', false],
  ['{children: headingProps.children}', false],
  ['null, ["Text", headingProps.children]', false],
  ['null, h("div", null, headingProps.children)', false],
  ['headingProps, h("p", null, "Other")', true],
  ['{children: headingProps.children}, null', true],
  ['{children: <h2 id="other" />}', true],
  ['null, h("p"), <span>Text</span>', true],
] as const)('checks effective Fragment children for %s', async (args, allowed) => {
  const code = `import {createElement as h, Fragment} from "react"; import {createRoot} from "react-dom/client"; import {headingProps} from "./heading"; const extra = <p id="other">Other</p>; const alias = extra; let mutable = extra; mutable = headingProps.children; const layout = <div><main /><form aria-labelledby="title" /></div>; createRoot(a).render(layout); createRoot(b).render(h(Fragment, ${args}))`;
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<main', { type: 'reparent', parentId: f.ref('<form') }),
  ]);
  expect(result.success, result.error).toBe(allowed);
  if (!allowed) {
    expect(result.error).toContain('<main> cannot go inside <form>');
    expect(f.read()).toBe(code);
    expect(f.history.getState().stack).toHaveLength(0);
  }
});

test.each([
  ['h(Heading, {...{heading: headingProps.children}})', false],
  ['h(Heading, {heading: headingProps.children})', false],
  ['h(Heading, {...{heading: <p id="other" />}})', true],
  ['h(Fragment, {children: <h2 id="title" />, ...headingProps}, null)', true],
  ['h(Fragment, {...{children: <h2 id="title" />}, ...headingProps}, null)', true],
  ['h(Fragment, {children: <h2 id="title" />, ...headingProps})', false],
  [
    'h(Fragment, {children: createRoot(c).render(<h2 id="title" />), ...headingProps}, null)',
    false,
  ],
  ['h("div", {dangerouslySetInnerHTML: null}, "Other")', true],
  ['h("div", {dangerouslySetInnerHTML: {__html: ""}})', true],
  ['h("div", {dangerouslySetInnerHTML: {__html: headingProps.html}})', false],
  ['localFactory("h2", {id:"title"}, "Settings")', false],
  ['typedFactory("h2", {id:"title"})', false],
  ['localFactory("h2", {id:"other"})', true],
  ['h(Fragment, {...{children: h("div", null, headingProps.children)}}, null)', true],
  ['h("div", {...{children: <h2 id="title" />}}, "Other")', true],
  ['h(Fragment, {...{children: headingProps.children}})', false],
  ['h(Fragment, {...{children: createRoot(c).render(<h2 id="title"/>) }}, null)', false],
  ['h("div", {...{id:"title"}})', false],
  ['h("div", {dangerouslySetInnerHTML: headingProps.html})', false],
  ['h("div", {["dangerouslySetInnerHTML"]: {__html: "<h2 id=title>Settings</h2>"}})', false],
  ['h(Fragment, {children: h("div", null, headingProps.children)}, null)', true],
  ['h("div", {["children"]: <h2 id="title" />} as const, "Other")', true],
  ['h(Fragment, {children: h("div", null, headingProps.children)})', false],
  ['h(Fragment, {children: createRoot(c).render(<h2 id="title" />)}, null)', false],
  ['h("div", {children: null}, <h2 id="title" />)', false],
  ['h("div", null, headingProps.children)', false],
  ['h("div", {children: headingProps.children})', false],
  ['h("div", {children: headingProps.children}, null)', true],
  ['h(Fragment, ...[null, <p id="other" />], null)', true],
  ['h(Fragment, ...[null, <p id="title" />], null)', false],
  ['h(...[Fragment, ...[null, extra]] as const)', true],
  ['h("div", ...[{id:"title"}, extra])', false],
  ['h(Fragment, ...unknownArgs)', false],
  ['h(Fragment, null, typed)', true],
  ['h(Fragment, null, typedImport)', false],
] as const)('checks labels in factory input %s', async (element, allowed) => {
  const code = `import {createElement as h, Fragment} from "react"; import {createRoot} from "react-dom/client"; import {headingProps, unknownArgs} from "./heading"; const extra = <p id="other" />; const typed = extra!; const typedImport = headingProps.children as React.ReactNode; const Heading = ({heading}) => heading; const localFactory = h; const typedFactory = localFactory!; const layout = <div><main /><form aria-labelledby="title" /></div>; createRoot(a).render(layout); createRoot(b).render(${element})`;
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<main', { type: 'reparent', parentId: f.ref('<form') }),
  ]);
  expect(result.success, result.error).toBe(allowed);
  if (!allowed) {
    expect(result.error).toContain('<main> cannot go inside <form>');
    expect(f.read()).toBe(code);
    expect(f.history.getState().stack).toHaveLength(0);
  }
});

test.each([
  ['{color: "red"}', true],
  ['{opacity: 0.5, marginTop: -2, "--unit": "4px"} as const', true],
  ['{...{color: "red"}, padding: 4}', true],
  ['{theme: {palette: ["red", "blue"], enabled: true}}', true],
  ['{theme: {heading: headingProps.children}}', false],
  ['{theme: {...headingProps}}', false],
  ['{get heading() { return headingProps.children }}', false],
] as const)('checks local factory component data %s', async (data, allowed) => {
  const code = `import {createElement as h} from "react"; import {createRoot} from "react-dom/client"; import {headingProps} from "./heading"; const Panel = ({style}) => <p style={style}>Other</p>; const layout = <div><main /><form aria-labelledby="title" /></div>; createRoot(a).render(layout); createRoot(b).render(h(Panel, {style: ${data}}))`;
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<main', { type: 'reparent', parentId: f.ref('<form') }),
  ]);
  expect(result.success, result.error).toBe(allowed);
  if (!allowed) {
    expect(result.error).toContain('<main> cannot go inside <form>');
    expect(f.read()).toBe(code);
    expect(f.history.getState().stack).toHaveLength(0);
  }
});

test.each([
  ['const data = {heading: null}; data.heading = headingProps.children;', 'data.heading'],
  [
    'const data = {heading: null}; const alias = data; alias.heading = headingProps.children;',
    'data.heading',
  ],
  ['const data = []; data.push(headingProps.children);', 'data[0]'],
])('guards a label added after prop initialization: %s', async (setup, rendered) => {
  const code = `import {createElement as h} from "react"; import {createRoot} from "react-dom/client"; import {headingProps} from "./heading"; ${setup} const Heading = ({data}) => ${rendered}; const layout = <div><main /><form aria-labelledby="title" /></div>; createRoot(a).render(layout); createRoot(b).render(h(Heading, {data}))`;
  const f = fixture(code);
  const result = await f.service.execute('move', [
    f.op('<main', { type: 'reparent', parentId: f.ref('<form') }),
  ]);
  expect(result.error).toContain('<main> cannot go inside <form>');
  expect(f.read()).toBe(code);
  expect(f.history.getState().stack).toHaveLength(0);
});
