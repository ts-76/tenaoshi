import { afterEach, beforeEach, expect, test } from 'vite-plus/test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  buildComponentTree,
  detectProjectAdapters,
  detectProjectMeta,
  scanSourceFile,
  selectSourceAdapter,
} from '@tenaoshi/core';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import {
  MutationService,
  contentDigest,
  type MutationOperation,
} from '../../packages/server/src/mutation-service.js';
import { tenaoshiSourceStamping } from '../../packages/vite-plugin/src/index.js';

let root: string;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-adapters-')));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function write(file: string, code: string) {
  const absolute = path.join(root, file);
  fs.writeFileSync(absolute, code);
  return absolute;
}
function dependencies(...names: string[]) {
  write(
    'package.json',
    JSON.stringify({ devDependencies: Object.fromEntries(names.map((name) => [name, '*'])) }),
  );
}
async function plugin() {
  const vite: any = tenaoshiSourceStamping({ editor: false });
  await vite.configResolved({ command: 'serve', root });
  return vite;
}

test.each([
  ['react', 'react', 'none'],
  ['next', 'react', 'next'],
  ['vue', 'vue', 'none'],
  ['nuxt', 'vue', 'nuxt'],
  ['svelte', 'svelte', 'none'],
  ['@sveltejs/kit', 'svelte', 'none'],
  ['@solidjs/start', 'unknown', 'none'],
  ['astro', 'astro', 'astro'],
  ['vite', 'unknown', 'none'],
])('preserves the public project summary for %s', (dep, framework, metaFramework) => {
  dependencies(dep);
  expect(detectProjectMeta(root)).toEqual({ framework, metaFramework, srcDir: root });
});

test('distinguishes hosts, declared tools and component files in the same project', async () => {
  dependencies('@sveltejs/kit', 'vite');
  expect(detectProjectAdapters(root)).toMatchObject({
    frameworks: ['svelte'],
    metaFramework: 'sveltekit',
    buildTools: ['vite'],
  });
  dependencies('next', 'webpack');
  expect(detectProjectAdapters(root)).toMatchObject({
    frameworks: ['react'],
    metaFramework: 'next',
    buildTools: ['webpack'],
  });
  dependencies('astro', 'vue', 'react', 'solid-js', 'vite');
  const project = detectProjectAdapters(root);
  expect(project.metaFramework).toBe('astro');
  const vite = await plugin();
  for (const [ext, code] of [
    ['vue', '<template><p>Hello</p></template>'],
    ['astro', '---\nconst a = 1;\n---\n<p>Hello</p>'],
    ['svelte', '<p>Hello</p>'],
  ]) {
    const file = write('Card.' + ext, code);
    expect(selectSourceAdapter(file, code, project, 'react')).toEqual({
      adapter: ext,
      reason: 'extension',
    });
    expect(scanSourceFile(file)[0].elements[0].tagName).toBe('p');
    expect(buildComponentTree(code, file)[0].name).toBe('p');
    expect(vite.transform.handler(code, file).code).toContain('data-source=');
  }
  expect(selectSourceAdapter('Card.css', '', project)).toEqual({
    adapter: null,
    reason: 'unknown-extension',
  });
});

const jsx = 'export const Card = () => <p>Hello</p>;';
const react = '/** @jsxImportSource react */\n' + jsx;
const solid = '/** @jsxImportSource solid-js */\n' + jsx;

test('resolves conflicting JSX by directive, explicit setting, JSONC config, then dependencies', async () => {
  dependencies('solid-js');
  expect(selectSourceAdapter('A.tsx', jsx, detectProjectAdapters(root))).toEqual({
    adapter: 'solid',
    reason: 'dependency',
  });
  dependencies('react', 'solid-js');
  const mixed = detectProjectAdapters(root);
  const ambiguous = { adapter: null, reason: 'ambiguous-jsx' };
  expect(selectSourceAdapter('A.jsx', jsx, mixed)).toEqual(ambiguous);
  expect(
    selectSourceAdapter('A.tsx', 'const s = "/** @jsxImportSource react */";' + jsx, mixed),
  ).toEqual(ambiguous);
  expect(selectSourceAdapter('A.tsx', '/** @jsxImportSource solid-js */\n' + react, mixed)).toEqual(
    ambiguous,
  );
  expect(
    selectSourceAdapter('A.tsx', 'const a = <p>{/** @jsxImportSource react */}</p>', mixed),
  ).toEqual(ambiguous);
  expect(
    selectSourceAdapter('A.tsx', react.replace('export', '"use client"; export'), mixed),
  ).toEqual({ adapter: 'react', reason: 'pragma' });
  write('tsconfig.app.json', '{ // app\n "compilerOptions":{"jsxImportSource":"solid-js",}, }');
  const project = detectProjectAdapters(root);
  expect(selectSourceAdapter('A.tsx', jsx, project)).toEqual({
    adapter: 'solid',
    reason: 'config',
  });
  expect(selectSourceAdapter('A.tsx', jsx, project, 'react')).toEqual({
    adapter: 'react',
    reason: 'explicit',
  });
  expect(selectSourceAdapter('A.tsx', solid, project, 'react')).toEqual({
    adapter: 'solid',
    reason: 'pragma',
  });
  const file = path.join(root, 'A.tsx');
  const vite = await plugin();
  expect(vite.transform.handler(jsx, file)).toBeNull();
  expect(vite.transform.handler(react, file).code).toContain('data-source=');
  write('tenaoshi.config.json', '{"jsxFramework":"react"}');
  expect((await plugin()).transform.handler(jsx, file).code).toContain('data-source=');
  write('jsconfig.json', '{"compilerOptions":{"jsxImportSource":"react"}}');
  expect(selectSourceAdapter(file, jsx, detectProjectAdapters(root))).toEqual(ambiguous);
});

function edit(filePath: string, source: string): MutationOperation {
  const prefix = source.slice(0, source.indexOf('<p>')).split('\n');
  return {
    filePath,
    operationId: filePath,
    line: prefix.length,
    column: prefix.at(-1)!.length + 1,
    expectedDigest: contentDigest(source),
    change: { type: 'text', value: 'Edited' },
  };
}

test('retains standalone Solid text edits and undo without unlocking React attribute writes', async () => {
  dependencies('solid-js', 'vite-plugin-solid');
  const file = write('Card.jsx', jsx);
  const vite = await plugin();
  expect(vite.transform.handler(jsx, file).code).toContain('data-source=');
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => history.push({ description: 'Solid', diffs }),
  });
  const text = edit(file, jsx);
  expect(await service.execute('text', [text])).toMatchObject({ success: true });
  expect(fs.readFileSync(file, 'utf8')).toBe(jsx.replace('Hello', 'Edited'));
  expect((await service.restoreHistory('undo', history, 'undo')).success).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toBe(jsx);

  const before = history.review();
  const sheet = write('style.css', 'p { color: red; }');
  const insert = {
    type: 'insert',
    elementType: 'text',
    styleTarget: { kind: 'stylesheet', file: 'style.css' },
  } as const;
  for (const change of [
    { type: 'class', value: 'active' },
    { ...insert, elementType: 'frame' },
    { ...insert, x: 10, y: 10 },
    { ...insert, detached: true },
  ]) {
    expect(
      await service.execute('unsafe', [text, { ...text, operationId: 'other', change }]),
    ).toMatchObject({
      success: false,
      error: expect.stringContaining('Solid JSX'),
    });
    expect(fs.readFileSync(file, 'utf8')).toBe(jsx);
    expect(fs.readFileSync(sheet, 'utf8')).toBe('p { color: red; }');
    expect(history.review()).toEqual(before);
  }
  dependencies('solid-js', 'react');
  expect((await plugin()).transform.handler(jsx, file)).toBeNull();
  expect(await service.execute('mixed', [text])).toMatchObject({
    success: false,
    error: expect.stringContaining('Ambiguous JSX'),
  });
  expect(fs.readFileSync(file, 'utf8')).toBe(jsx);
  expect(history.review()).toEqual(before);
});

test('rechecks a stale preview and refuses the whole mixed batch without writing history', async () => {
  dependencies('react');
  const file = write('Card.tsx', jsx);
  const vue = '<template><p>Hello</p></template>';
  const other = write('Card.vue', vue);
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => history.push({ description: 'Edit', diffs }),
  });
  const batch = [edit(other, vue), edit(file, jsx)];
  expect(await service.preview(batch)).toMatchObject({ success: true });
  dependencies('solid-js', 'react');
  expect((await plugin()).transform.handler(jsx, file)).toBeNull();
  expect(await service.execute('mixed', batch)).toMatchObject({
    success: false,
    error: expect.stringContaining('Ambiguous JSX'),
  });
  expect(fs.readFileSync(file, 'utf8')).toBe(jsx);
  expect(fs.readFileSync(other, 'utf8')).toBe(vue);
  expect(history.review().stack).toHaveLength(0);
  write('Card.tsx', react);
  expect(await service.execute('resolved', [edit(other, vue), edit(file, react)])).toMatchObject({
    success: true,
  });
  expect(fs.readFileSync(file, 'utf8')).toBe(react.replace('Hello', 'Edited'));
  expect(fs.readFileSync(other, 'utf8')).toBe(vue.replace('Hello', 'Edited'));
  expect((await service.restoreHistory('undo', history, 'undo')).success).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toBe(react);
  expect(fs.readFileSync(other, 'utf8')).toBe(vue);
});

test.each([
  [solid, 'Solid JSX'],
  ['/** @jsxImportSource preact */\n' + jsx, 'Unsupported JSX'],
  [
    '<div id="app"><p>Loading</p></div><script type="module" src="/entry.js"></script>',
    'mounts an application',
  ],
])('direct saves cannot bypass selection for %s', async (code, reason) => {
  const file = write(code.startsWith('<') ? 'index.html' : 'Card.jsx', code);
  const service = new MutationService(root, { jsxFramework: 'react' });
  expect(await service.execute('save', [edit(file, code)])).toMatchObject({
    success: false,
    error: expect.stringContaining(reason),
  });
  expect(fs.readFileSync(file, 'utf8')).toBe(code);
});

test('distinguishes static pages and unknown app shells for both Vite hooks', async () => {
  const html = '<main><p>Welcome</p></main><script>const s = "<div id=root>";</script>';
  const filename = write('index.html', html);
  const vite = await plugin();
  expect(vite.transformIndexHtml.handler(html, { filename })).toContain('data-source="index.html:');
  const form = '<form><input id="search"></form><script type="module" src="/search.js"></script>';
  expect(vite.transformIndexHtml.handler(form, { filename })).toContain('data-source="index.html:');
  dependencies('another-ui', 'vite');
  const unknown = await plugin();
  for (const shell of [
    '<html><head><script type="module" src="/main.js"></script></head><body><div id="container"></div></body></html>',
    '<div id="root"></div><script type="module" src="/src/main.tsx"></script>',
    '<body><script type="module" src="/app.js"></script></body>',
    '<my-app></my-app><script type="module" src="/app.js"></script>',
  ]) {
    const page = unknown.transformIndexHtml.handler(shell, { filename });
    expect(page).toContain('__tenaoshi_initialized__');
    expect(page).not.toContain('data-source="index.html:');
    expect(unknown.transform.handler(shell, filename)).toBeNull();
  }
});

test('keeps Solid and React class attributes separate in one transaction and Undo', async () => {
  dependencies('react', 'solid-js', 'vite-plugin-solid');
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => history.push({ description: 'Mixed classes', diffs }),
  });
  const files = [
    [write('React.jsx', react), react, 'className'],
    [write('Solid.tsx', solid), solid, 'class'],
  ];
  const vite = await plugin();
  const operations = files.map(([file, code]) => {
    expect(vite.transform.handler(code, file).code).toContain('data-source=');
    return { ...edit(file, code), change: { type: 'append-class', value: 'card' } };
  });
  expect(await service.execute('mixed', operations)).toMatchObject({ success: true });
  for (const [file, code, attribute] of files) {
    expect(fs.readFileSync(file, 'utf8')).toBe(code.replace('<p>', '<p ' + attribute + '="card">'));
  }
  expect((await service.restoreHistory('undo', history, 'undo')).success).toBe(true);
  for (const [file, code] of files) expect(fs.readFileSync(file, 'utf8')).toBe(code);
});

test('reads and edits static Solid utilities while preserving a sibling signal', async () => {
  dependencies('solid-js', 'vite-plugin-solid');
  const code =
    'const Card = (props: Props) => <div><p class="card w-12">Hello</p>{props.count()}</div>';
  const file = write('Card.tsx', code);
  const service = new MutationService(root);
  const op = { ...edit(file, code), column: code.indexOf('<p ') + 1 };
  expect(service.inspectStyleSources(file, op)).toMatchObject({
    staticClasses: ['card', 'w-12'],
    tailwind: {
      classes: expect.arrayContaining([
        expect.objectContaining({ property: 'width', className: 'w-12' }),
      ]),
    },
  });
  expect(
    await service.execute('width', [
      { ...op, change: { type: 'class', property: 'width', value: '157px' } },
    ]),
  ).toMatchObject({ success: true });
  expect(fs.readFileSync(file, 'utf8')).toBe(code.replace('w-12', 'w-[157px]'));
});

test.each([
  '<p classList={{ active: active() }}>Hello</p>',
  '<p class={theme()}>Hello</p>',
  '<p className="card">Hello</p>',
  '<p {...props}>Hello</p>',
  '<Show when={ready()}><p>Hello</p></Show>',
  '<For each={rows()}>{() => <p>Hello</p>}</For>',
  '<div>{ready() && <p>Hello</p>}</div>',
  '<p>Hello {name()}</p>',
])('protects Solid expressions and component children in %s', async (element) => {
  dependencies('solid-js');
  const code = 'const Card = () => ' + element;
  const file = write('Card.jsx', code);
  const service = new MutationService(root);
  const op = { ...edit(file, code), column: code.indexOf('<p') + 1 };
  const change = element.includes('{name()}') ? op.change : { type: 'append-class', value: 'card' };
  const capabilities = service.inspectStyleSources(file, op).capabilities!;
  expect(capabilities.blocked[change.type === 'text' ? 'text' : 'class']).toBeTruthy();
  expect(await service.execute('unsafe', [{ ...op, change }])).toMatchObject({
    success: false,
    error: expect.stringContaining('UNSUPPORTED_OPERATION'),
  });
  expect(fs.readFileSync(file, 'utf8')).toBe(code);
});

test.each(['jsx', 'tsx'])(
  'SolidStart only stamps authored %s page modules before tree shaking',
  async (ext) => {
    dependencies('solid-js', '@solidjs/start', 'vite');
    expect(detectProjectAdapters(root)).toMatchObject({
      frameworks: ['solid'],
      metaFramework: 'solidstart',
      buildTools: ['vite'],
    });
    fs.mkdirSync(path.join(root, 'src/routes'), { recursive: true });
    const source = 'export default function Page() { return <p>Hello</p>; }';
    const file = write('src/routes/details.' + ext, source);
    const query = '?pick=default&pick=$css&lang.' + ext;
    const id = file + query;
    const vite = await plugin();
    expect(vite.transform.handler(source, id)).toBeNull();
    vite.configureServer({ middlewares: { use() {} } });
    const transform = vite.transform.handler;
    const server = transform(source, id, { ssr: true });
    expect(server.code).toContain(
      'details.' + ext + ':1:41" data-source-revision="' + contentDigest(source) + '"',
    );
    expect(server.code).not.toContain('import.meta.hot');
    const client = transform(source, id, { ssr: false });
    expect(client.code.startsWith(server.code)).toBe(true);
    expect(client.code).toContain('vite:afterUpdate');
    expect(client.map.sourcesContent).toEqual([source]);
    expect(transform('// compiled\n' + source, id)).toBeNull();
    for (const other of [
      file + '?pick=GET&lang.' + ext,
      file + '?pick=route&lang.' + ext,
      id + '&raw',
      id + '?v=abc',
      id + 'x',
      write('Other.' + ext, source) + query,
    ])
      expect(transform(source, other)).toBeNull();

    for (const name of ['solid-js', '@solidjs/start']) {
      dependencies(name, 'vite');
      const incomplete = await plugin();
      incomplete.configureServer({ middlewares: { use() {} } });
      expect(incomplete.transform.handler(source, id)).toBeNull();
    }

    dependencies('solid-js', '@solidjs/start', 'vite', 'react');
    const mixed = await plugin();
    mixed.configureServer({ middlewares: { use() {} } });
    expect(mixed.transform.handler(source, id)).toBeNull();
    const history = new HistoryStore();
    const service = new MutationService(root, {
      onPersist: (diffs) => history.push({ description: 'Route', diffs }),
    });
    expect(await service.execute('route', [edit(file, source)])).toMatchObject({
      success: false,
      error: expect.stringContaining('Ambiguous JSX'),
    });
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
    expect(history.review().stack).toHaveLength(0);
  },
);

function solidStructure(code: string, ext = 'tsx') {
  dependencies('solid-js', 'vite-plugin-solid');
  const file = write('Card.' + ext, code);
  const styles = write('style.css', 'h1 { color: red; }\n');
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => history.push({ description: 'Structure', diffs }),
  });
  const column = (marker: string) => {
    const offset = code.indexOf(marker);
    expect(offset).toBeGreaterThanOrEqual(0);
    return offset + 1;
  };
  return {
    file,
    history,
    service,
    read: () => fs.readFileSync(file, 'utf8'),
    css: () => fs.readFileSync(styles, 'utf8'),
    ref: (marker: string) => file + ':1:' + column(marker),
    op: (marker: string, change: MutationOperation['change']) => ({
      filePath: file,
      operationId: marker,
      expectedDigest: contentDigest(code),
      line: 1,
      column: column(marker),
      change,
    }),
  };
}

const frame = {
  type: 'insert',
  elementType: 'frame',
  styleTarget: { kind: 'stylesheet', file: 'style.css' },
} as const;

test.each(['jsx', 'tsx'])(
  'edits and restores one static Solid %s region beside a signal',
  async (ext) => {
    const first = '<span>First</span>';
    const second = '<span>Second</span>';
    const code =
      'const Card = () => <main>{count()}<section><div>' +
      first +
      second +
      '</div><aside></aside></section></main>';
    const f = solidStructure(code, ext);
    const css = f.css();
    const cases: [string, MutationOperation['change'], string][] = [
      ['<aside', frame, code.replace('</aside>', '<div class="card-div"></div></aside>')],
      [
        first,
        { type: 'reorder-sibling', siblingId: f.ref(second), position: 'after' },
        code.replace(first + second, second + first),
      ],
      [
        first,
        { type: 'reparent', parentId: f.ref('<aside') },
        code.replace(first, '').replace('</aside>', first + '</aside>'),
      ],
      [first, { type: 'delete' }, code.replace(first, '')],
    ];
    for (const [marker, change, expected] of cases) {
      const op = f.op(marker, change);
      const blocked = f.service.inspectStyleSources(f.file, op).capabilities!.blocked;
      expect(
        blocked[change.type === 'insert' ? 'insert' : change.type === 'delete' ? 'delete' : 'move'],
      ).toBeUndefined();
      const saved = await f.service.execute(change.type, [op]);
      expect(saved.success, saved.error).toBe(true);
      expect(f.read()).toBe(expected);
      if (change === frame) expect(f.css()).toContain('.card-div {');
      else expect(f.css()).toBe(css);
      expect(
        (await f.service.restoreHistory('undo-' + change.type, f.history, 'undo')).success,
      ).toBe(true);
      expect(f.read()).toBe(code);
      expect(f.css()).toBe(css);
    }
  },
);

test.each([
  '<Show when={ready()}><aside><b>Child</b></aside></Show>',
  '<For each={rows()}>{() => <aside><b>Child</b></aside>}</For>',
  '<Panel><aside><b>Child</b></aside></Panel>',
  '<aside classList={{ active: active() }}><b>Child</b></aside>',
  '<aside><b>Child</b>{count()}</aside>',
  '<aside><b>Child</b><Panel /></aside>',
  '<aside><b>Child</b><p title={signal()}>Text</p></aside>',
])('refuses Solid structure edits across %s without changing files or history', async (dynamic) => {
  const code =
    'const Card = () => <main><section><span>Keep</span></section>' + dynamic + '</main>';
  const f = solidStructure(code);
  const css = f.css();
  const operations = [
    f.op('<aside', frame),
    f.op('<aside', { type: 'delete' }),
    f.op('<b>', { type: 'delete' }),
    f.op('<span>', { type: 'reparent', parentId: f.ref('<aside') }),
    f.op('<span>', { type: 'reparent', parentId: f.ref('<b>') }),
  ];
  for (const [index, op] of operations.entries()) {
    const blocked = f.service.inspectStyleSources(f.file, op).capabilities!.blocked;
    if (op.change.type === 'insert' || op.change.type === 'delete')
      expect(blocked[op.change.type]).toBeTruthy();
    const saved = await f.service.execute('unsafe-' + index, [op]);
    expect(saved.success).toBe(false);
    expect(saved.error).toContain('UNSUPPORTED_OPERATION');
    expect(f.read()).toBe(code);
    expect(f.css()).toBe(css);
    expect(f.history.getState().stack).toHaveLength(0);
  }
});

test('keeps same-file Solid moves within the selected static region', async () => {
  const code =
    'const Card = () => <main><section><p>A</p></section><Panel /><aside><div>B</div></aside></main>';
  const f = solidStructure(code);
  const move = f.op('<p>', { type: 'reparent', parentId: f.ref('<aside') });
  expect(f.service.inspectStyleSources(f.file, move).capabilities!.blocked.move).toBeUndefined();
  const saved = await f.service.execute('outside', [move]);
  expect(saved.error).toContain('one static subtree');
  expect(f.read()).toBe(code);
  expect(f.history.getState().stack).toHaveLength(0);
});

test('SolidStart custom source root cannot escape the project', () => {
  for (const solidStartAppRoot of ['../app', '/outside', 'client/../app', 'app\\routes', '.next']) {
    expect(() => tenaoshiSourceStamping({ solidStartAppRoot })).toThrow(/solidStartAppRoot/);
  }
});
