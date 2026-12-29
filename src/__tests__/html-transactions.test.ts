// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { afterEach, expect, test } from 'vite-plus/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import {
  MutationService,
  contentDigest,
  type MutationOperation,
} from '../../packages/server/src/mutation-service.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { tenaoshiSourceStamping } from '../../packages/vite-plugin/src/index.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const source = [
  '<!doctype html>',
  '<html lang="en">',
  '<head><title>Demo</title><script>const html = "<main class=\\"fake\\">";</script></head>',
  '<body>',
  '  <!-- <main class="comment"> -->',
  '  <main class="p-2"><button disabled>Save {now}</button><p>One <b>two</b></p><img src="a.png"></main>',
  '</body>',
  '</html>',
  '',
].join('\n');
const line = 6;
const column = (tag: string) => source.split('\n')[line - 1].indexOf(tag) + 1;

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-html-')));
  roots.push(root);
  fs.writeFileSync(path.join(root, 'index.html'), source);
  const store = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => store.push({ description: 'Edit', diffs }),
  });
  const operation = (
    id: string,
    tag: string,
    change: MutationOperation['change'],
  ): MutationOperation => ({
    operationId: id,
    filePath: 'index.html',
    expectedDigest: contentDigest(source),
    line,
    column: column(tag),
    change,
  });
  return {
    root,
    service,
    store,
    operation,
    read: () => fs.readFileSync(path.join(root, 'index.html'), 'utf8'),
  };
}

function devPlugin(root: string) {
  const plugin = tenaoshiSourceStamping({ editor: false }) as any;
  plugin.configResolved({ command: 'serve', root });
  return plugin;
}

test('class, style and text edits save to an HTML page and keep the rest of the file', async () => {
  const f = fixture();
  const result = await f.service.execute('html-1', [
    f.operation('a', '<main', { type: 'class', property: 'padding', value: 16 }),
    f.operation('b', '<button', { type: 'text', value: 'Send' }),
    f.operation('c', '<button', {
      type: 'style',
      authoringRepresentation: 'tailwind',
      value: { opacity: '0.5' },
    }),
  ]);
  expect(result.error).toBeUndefined();
  const after = f.read().split('\n');
  expect(after[line - 1]).toBe(
    '  <main class="p-4"><button class="opacity-[0.5]" disabled>Send</button><p>One <b>two</b></p><img src="a.png"></main>',
  );
  expect(after.filter((_, index) => index !== line - 1)).toEqual(
    source.split('\n').filter((_, index) => index !== line - 1),
  );
  const image = result.selectionRemaps.find((item) =>
    item.oldSourceId.endsWith(`index.html:${line}:${column('<img')}`),
  )!;
  expect(after[line - 1].indexOf('<img') + 1).toBe(image.newCoordinates.column);
});

test('undo restores the HTML page', async () => {
  const f = fixture();
  await f.service.execute('html-2', [
    f.operation('a', '<main', { type: 'class', property: 'padding', value: 16 }),
  ]);
  expect((await f.service.restoreHistory('undo-1', f.store, 'undo')).success).toBe(true);
  expect(f.read()).toBe(source);
});

test('unsupported HTML edits are refused and write nothing', async () => {
  const f = fixture();
  const refused = async (
    id: string,
    tag: string,
    change: MutationOperation['change'],
    reason: string,
  ) => {
    const result = await f.service.execute(id, [f.operation('a', tag, change)]);
    expect(result.success).toBe(false);
    expect(result.error).toContain(reason);
  };
  await refused('html-3', '<button', { type: 'delete' }, 'UNSUPPORTED_OPERATION');
  await refused('html-4', '<p>', { type: 'text', value: 'x' }, 'only literal text');
  await refused('html-5', '<img', { type: 'text', value: 'x' }, 'only literal text');
  expect(f.read()).toBe(source);
});

test('in a project with no framework, the dev server stamps the page at its source positions', () => {
  const f = fixture();
  const page = devPlugin(f.root).transformIndexHtml.handler(source, {
    filename: path.join(f.root, 'index.html'),
  });
  for (const tag of ['<main', '<button', '<img']) {
    expect(page).toContain(`${tag} data-source="index.html:${line}:${column(tag)}"`);
  }
  expect(page).toContain('__tenaoshi_initialized__');
  expect(page).not.toContain('class="fake" data-source');
  // Scripts add elements to <html>, <head> and <body>; a stamp there would hide that those have no source.
  expect(page).toContain('<html lang="en">');
  expect(page).toContain('<body>');
  expect(page).not.toMatch(/<(head|title) data-source/);
});

test("the page keeps the app's own data-source on <body>", () => {
  const f = fixture();
  const page = devPlugin(f.root).transformIndexHtml.handler(
    source.replace('<body>', '<body data-source="api">'),
    { filename: path.join(f.root, 'index.html') },
  );
  expect(page).toContain('<body data-source="api">');
  expect(page).not.toMatch(/<html[^>]* data-source/);
});

test('with a framework, index.html is a mount point and gets no stamps', () => {
  const f = fixture();
  fs.writeFileSync(
    path.join(f.root, 'package.json'),
    JSON.stringify({ dependencies: { react: '19.0.0' } }),
  );
  const page = devPlugin(f.root).transformIndexHtml.handler(source, {
    filename: path.join(f.root, 'index.html'),
  });
  expect(page).not.toContain('index.html:');
  expect(page).toContain('__tenaoshi_initialized__');
});

test('inspects and moves a static style into one authored class and restores the template', async () => {
  const f = fixture();
  const original = source.replace(
    '<button',
    '<button class="current" style="margin-left: 12px; color: red"',
  );
  fs.writeFileSync(
    path.join(f.root, f.operation('read', '<button', { type: 'text' }).filePath),
    original,
  );
  const edit = {
    ...f.operation('read', '<button', { type: 'text' }),
    expectedDigest: contentDigest(original),
  };
  const inline = f.service.inspectInlineStyles(edit.filePath, edit);
  expect(inline).toMatchObject({
    digest: edit.expectedDigest,
    declarations: { marginLeft: '12px', color: 'red' },
    staticClasses: ['current'],
  });
  const css = '/* authored */';
  const sheet = path.join(f.root, 'page.css');
  fs.writeFileSync(sheet, css);
  const moved = await f.service.execute('move-inline', [
    {
      ...edit,
      operationId: 'remove',
      change: { type: 'remove-style', value: ['marginLeft', 'color'], removeEmptyAttribute: true },
    },
    { ...edit, operationId: 'append', change: { type: 'append-class', value: 'app-button' } },
    {
      ...edit,
      operationId: 'rule',
      filePath: 'page.css',
      expectedDigest: contentDigest(css),
      column: 1,
      line: 1,
      change: {
        type: 'css-rule',
        value: {
          selector: '.app-button',
          media: null,
          property: 'color',
          value: 'red',
          createBase: true,
        },
      },
    },
  ]);
  expect(moved.success, moved.error).toBe(true);
  expect(f.read()).toContain('<button class="current app-button"');
  expect(f.read()).not.toContain('style="margin-left:');
  expect(await f.service.restoreHistory('undo-inline', f.store, 'undo')).toMatchObject({
    success: true,
  });
  expect(f.read()).toBe(original);
  expect(fs.readFileSync(sheet, 'utf8')).toBe(css);
});

test.each([
  ['<table><h1>Moved</h1></table>', '<h1>'],
  ['<p><b>First<i>Nested</b>Second</i></p>', '<i>'],
  ['<p>Before<div>Moved</div></p>', '<div>'],
])('rejects ambiguous HTML positions after browser recovery: %s', async (markup, tag) => {
  const f = fixture();
  const html = source.replace('<main class="p-2">', '<main class="p-2">見出し' + markup);
  fs.writeFileSync(path.join(f.root, 'index.html'), html);
  const edit = {
    ...f.operation('ambiguous', '<main', { type: 'append-class', value: 'selected' }),
    expectedDigest: contentDigest(html),
    column: html.split('\n')[line - 1].indexOf(tag) + 1,
  };
  const blocked = f.service.inspectStyleSources('index.html', edit).capabilities!.blocked;
  expect(blocked.class).toContain('Check the nesting');
  expect(blocked.style).toBe(blocked.class);
  const result = await f.service.execute('ambiguous', [edit]);
  expect(result.success).toBe(false);
  expect(result.error).toContain(blocked.class!);
  expect(f.read()).toBe(html);
  expect(f.store.getState().stack).toEqual([]);
});

test('HTML repairs elsewhere and an implicit tbody do not block unambiguous edits', async () => {
  const f = fixture();
  const markup = '<p>Intro<h1>Title</h1><table><tr><td>Cell</td></tr></table><p>A<div>B</div></p>';
  const html = source.replace('<main class="p-2">', '<main class="p-2">' + markup);
  fs.writeFileSync(path.join(f.root, 'index.html'), html);
  const edits = ['<h1>', '<td>'].map((tag) => ({
    ...f.operation(tag, '<main', { type: 'append-class', value: 'selected' }),
    expectedDigest: contentDigest(html),
    column: html.split('\n')[line - 1].indexOf(tag) + 1,
  }));
  const result = await f.service.execute('valid', edits);
  expect(result.success, result.error).toBe(true);
  expect(f.read()).toBe(
    html.replace('<h1>', '<h1 class="selected">').replace('<td>', '<td class="selected">'),
  );
  expect((await f.service.restoreHistory('undo', f.store, 'undo')).success).toBe(true);
  expect(f.read()).toBe(html);
});

const staticHeader = '<header><h1>Title</h1><p>Intro</p><div></div></header>';
const table = '<table><tr><td>Cell</td></tr></table>';

function structureFixture(markup: string) {
  const f = fixture();
  const html = source.replace(source.split('\n')[line - 1], markup);
  fs.writeFileSync(path.join(f.root, 'index.html'), html);
  const column = (marker: string) => {
    const offset = markup.indexOf(marker);
    expect(offset).toBeGreaterThanOrEqual(0);
    return offset + 1;
  };
  return {
    ...f,
    html,
    ref: (marker: string) => 'index.html:' + line + ':' + column(marker),
    op: (marker: string, change: MutationOperation['change']) => ({
      ...f.operation(marker, marker, change),
      expectedDigest: contentDigest(html),
      column: column(marker),
    }),
  };
}

test('edits only the closed HTML subtree beside a table and script and remaps later nodes', async () => {
  const f = structureFixture(
    '<main>日本😀' + staticHeader + table + '<script>run()</script></main>',
  );
  const cases: [string, MutationOperation['change'], string][] = [
    [
      '<header>',
      { type: 'insert', elementType: 'text' },
      staticHeader.replace('</header>', '<span>New text</span></header>'),
    ],
    [
      '<h1>',
      { type: 'reorder-sibling', siblingId: f.ref('<p>'), position: 'after' },
      '<header><p>Intro</p><h1>Title</h1><div></div></header>',
    ],
    [
      '<h1>',
      { type: 'reparent', parentId: f.ref('<div>') },
      '<header><p>Intro</p><div><h1>Title</h1></div></header>',
    ],
    ['<p>', { type: 'delete' }, staticHeader.replace('<p>Intro</p>', '')],
  ];
  for (const [tag, change, expected] of cases) {
    const op = f.op(tag, change);
    const blocked = f.service.inspectStyleSources('index.html', op).capabilities!.blocked;
    expect(
      blocked[change.type === 'insert' ? 'insert' : change.type === 'delete' ? 'delete' : 'move'],
    ).toBeUndefined();
    const saved = await f.service.execute(change.type, [op]);
    expect(saved.success, saved.error).toBe(true);
    expect(f.read()).toBe(f.html.replace(staticHeader, expected));
    const cell = saved.selectionRemaps.find((remap) => remap.oldSourceId === f.ref('<td>'));
    expect(cell?.newCoordinates).toEqual({
      line,
      column: f.read().split('\n')[line - 1].indexOf('<td>') + 1,
    });
    expect((await f.service.restoreHistory('undo-' + change.type, f.store, 'undo')).success).toBe(
      true,
    );
    expect(f.read()).toBe(f.html);
  }
});

test('refuses deleting the HTML region root and moving across its boundary', async () => {
  const f = structureFixture('<main>' + staticHeader + table + '<aside></aside></main>');
  const ops = [
    f.op('<header>', { type: 'delete' }),
    f.op('<main>', { type: 'insert', elementType: 'text' }),
    f.op('<h1>', { type: 'reparent', parentId: f.ref('<aside>') }),
    f.op('<p>', { type: 'reorder-sibling', siblingId: f.ref('<aside>'), position: 'before' }),
  ];
  for (const op of ops) {
    const saved = await f.service.execute(op.change.type, [op]);
    expect(saved.error).toMatch(/^UNSUPPORTED_OPERATION:/);
    expect(f.read()).toBe(f.html);
    expect(f.store.getState().stack).toEqual([]);
  }
});

test.each([
  '<table>' + staticHeader + '</table>',
  '<p>Before' + staticHeader + '</p>',
  '<p>Before' + staticHeader + table + '</p>',
  '<main>' + staticHeader + table,
  '<main data-source="other">' + staticHeader + table + '</main>',
  '<main class=unquoted>' + staticHeader + table + '</main>',
  '<main :class="classes">' + staticHeader + table + '</main>',
  '<my-page>' + staticHeader + '</my-page>',
])('blocks structure edits after an HTML repair or ambiguous ancestor: %s', async (markup) => {
  const f = structureFixture(markup);
  const op = f.op('<h1>', { type: 'delete' });
  expect(f.service.inspectStyleSources('index.html', op).capabilities!.blocked.delete).toBeTruthy();
  const saved = await f.service.execute('unsafe', [op]);
  expect(saved.success).toBe(false);
  expect(f.read()).toBe(f.html);
  expect(f.store.getState().stack).toEqual([]);
});
