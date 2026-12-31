import { message } from '../../packages/overlay/src/react-editor/language.js';
import { afterEach, expect, test } from 'vite-plus/test';
import { mkdtempSync, realpathSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MutationService,
  contentDigest,
  type MutationOperation,
} from '../../packages/server/src/mutation-service.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { scanInlineStyles } from '../../packages/server/src/inline-style-scan.js';
import { ProjectPaths } from '../../packages/server/src/project-paths.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function project(file: string, source: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tenaoshi-scope-')));
  roots.push(root);
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => history.push({ description: 'Fixture', diffs }),
  });
  const read = (name = file) => readFileSync(join(root, name), 'utf8');
  const add = (name: string, code: string) => writeFileSync(join(root, name), code);
  if (file === 'List.jsx')
    add('package.json', JSON.stringify({ dependencies: { 'solid-js': '1.9.21' } }));
  add(file, source);
  function op(
    name: string,
    marker: string,
    change: MutationOperation['change'],
  ): MutationOperation {
    const code = read(name);
    const offset = code.indexOf(marker);
    expect(offset).toBeGreaterThanOrEqual(0);
    const prefix = code.slice(0, offset).split('\n');
    return {
      filePath: name,
      operationId: name + marker,
      line: prefix.length,
      column: prefix.at(-1)!.length + 1,
      expectedDigest: contentDigest(code),
      change,
    };
  }
  return { root, service, history, read, add, op };
}

test.each(['vue', 'svelte', 'astro', 'html'])(
  '%s maps and restores a static target and reorders siblings',
  async (ext) => {
    const file = 'Card.' + ext;
    const markup =
      '<section>\n  <button class="card" style="color: red">Save</button>\n  <button>Next</button>\n</section>';
    const source = ext === 'vue' ? '<template>\n' + markup + '\n</template>' : markup;
    const f = project(file, source);
    const edit = f.op(file, '<button class', { type: 'text', value: 'Send' });
    expect(f.service.inspectInlineStyles(file, edit)).toMatchObject({
      declarations: { color: 'red' },
      staticClasses: ['card'],
    });
    expect(f.service.inspectStyleSources(file, edit).staticClasses).toContain('card');
    expect(scanInlineStyles(new ProjectPaths(f.root)).items).toEqual([]);
    const saved = await f.service.execute('save', [edit]);
    expect(saved.success, saved.error).toBe(true);
    expect(f.read()).toBe(source.replace('Save', 'Send'));
    expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
    expect(f.read()).toBe(source);
    const result = await f.service.execute('move', [
      f.op(file, '<button class', {
        type: 'reorder-sibling',
        siblingId: file + ':' + (edit.line + 1) + ':3',
        position: 'after',
      }),
    ]);
    expect(result.success, result.error).toBe(true);
    const buttons = markup.split('\n');
    expect(f.read()).toBe(
      source.replace(markup, [buttons[0], buttons[2], buttons[1], buttons[3]].join('\n')),
    );
    expect((await f.service.restoreHistory('undo-move', f.history, 'undo')).success).toBe(true);
    expect(f.read()).toBe(source);
  },
);

test.each([
  ['vue', '<template><div><p v-if="ok">A</p></div></template>'],
  ['vue', '<template><div><p v-for="x in xs">{{ x }}</p></div></template>'],
  ['svelte', '<div>{#each xs as x}<p>{x}</p>{/each}</div>'],
  ['astro', '<div>{xs.map(x => <p>{x}</p>)}</div>'],
  ['html', '<p>Before<div>Browser repairs this</div></p>'],
])(
  'a refused %s structure operation leaves every file and history untouched: %s',
  async (ext, source) => {
    const file = 'Page.' + ext;
    const f = project(file, source);
    const other = '<main><button>Keep</button></main>';
    f.add('Other.html', other);
    const result = await f.service.execute('mixed', [
      f.op('Other.html', '<button', { type: 'text', value: 'Changed' }),
      f.op(file, '<p', { type: 'delete' }),
    ]);
    expect(result.error).toMatch(/UNSUPPORTED_OPERATION|NODE_NOT_FOUND/);
    expect(f.read()).toBe(source);
    expect(f.read('Other.html')).toBe(other);
    expect(f.history.getState().stack).toEqual([]);
  },
);

// Separately verify an explicit replacement through the guarded replacement API.
test('an explicit HTML sibling swap preserves surrounding bytes and survives reparse and Undo', async () => {
  const source = '<section>\n  <p>First</p>\n  <p>Second</p>\n</section>\n';
  const file = 'index.html';
  const f = project(file, source);
  const { default: parse } = await import('html-dom-parser');
  function paragraphs(code: string) {
    const [parent] = parse(code, { withStartIndices: true, withEndIndices: true });
    if (parent.type !== 'tag' || parent.name !== 'section') throw new Error('Expected section');
    const children = parent.children.filter((child) => child.type !== 'text' || child.data.trim());
    expect(children).toHaveLength(2);
    return children.map((child) => {
      if (
        child.type !== 'tag' ||
        child.name !== 'p' ||
        child.parent !== parent ||
        child.startIndex == null ||
        child.endIndex == null
      )
        throw new Error('Expected direct paragraphs');
      const text = code.slice(child.startIndex, child.endIndex + 1);
      expect(text).toMatch(/^<p>[^<>{}]+<\/p>$/);
      return { text, start: child.startIndex, end: child.endIndex + 1 };
    });
  }
  const [a, b] = paragraphs(source);
  const content =
    source.slice(0, a.start) + b.text + source.slice(a.end, b.start) + a.text + source.slice(b.end);
  const changes = [{ file, expectedDigest: contentDigest(source), content }];
  const preview = await f.service.previewReplacements(changes);
  expect(preview.success).toBe(true);
  expect(f.read()).toBe(source);
  expect((await f.service.applyReplacements('swap', changes, [])).success).toBe(true);
  expect(f.read()).toBe('<section>\n  <p>Second</p>\n  <p>First</p>\n</section>\n');
  expect(paragraphs(f.read()).map((node) => node.text)).toEqual([b.text, a.text]);
  expect((await f.service.restoreHistory('restore', f.history, 'undo')).success).toBe(true);
  expect(f.read()).toBe(source);
});

test.each(['vue', 'svelte', 'astro', 'html'])(
  '%s verifies exact static edits, remaps and history',
  async (ext) => {
    const file = 'Page.' + ext;
    const group = '<section><p>Same</p></section>';
    const markup = '<main>\n  ' + group + '\n  <div><p>Same</p></div>\n</main>';
    const source = ext === 'vue' ? '<template>\n' + markup + '\n</template>' : markup;
    const f = project(file, source);
    const ref = (marker: string, code = source, start = 0) => {
      const parts = code.slice(0, code.indexOf(marker, start)).split('\n');
      return file + ':' + parts.length + ':' + (parts.at(-1)!.length + 1);
    };
    const cases: [string, MutationOperation['change'], string][] = [
      [
        '<section',
        { type: 'insert', elementType: 'frame', tag: 'article' },
        source.replace('</section>', '<article></article></section>'),
      ],
      [
        '<div',
        { type: 'insert', elementType: 'text' },
        source.replace('</div>', '<span>New text</span></div>'),
      ],
      ['<section', { type: 'delete' }, source.replace(group, '')],
      [
        '<section',
        { type: 'reparent', parentId: ref('<div') },
        source.replace(group, '').replace('</div>', group + '</div>'),
      ],
      [
        '<div',
        { type: 'reorder-sibling', siblingId: ref('<section'), position: 'before' },
        source
          .replace(group, '<div><p>Same</p></div>')
          .replace('<div><p>Same</p></div>\n</main>', group + '\n</main>'),
      ],
    ];
    for (const [index, [marker, change, after]] of cases.entries()) {
      const saved = await f.service.execute('edit' + index, [f.op(file, marker, change)]);
      expect(saved.success, saved.error).toBe(true);
      expect(f.read()).toBe(after);
      expect(f.history.getState().stack[0].diffs).toMatchObject([{ before: source, after }]);
      if (change.type === 'delete')
        expect(saved.deletedSourceIds).toEqual(
          expect.arrayContaining([ref('<section'), ref('<p>')]),
        );
      else {
        const target = ref('<p>', after, after.indexOf('<section>'));
        const remap = saved.selectionRemaps.find((move) => move.oldSourceId === ref('<p>'))!;
        expect(file + ':' + remap.newCoordinates.line + ':' + remap.newCoordinates.column).toBe(
          target,
        );
      }
      expect((await f.service.restoreHistory('undo' + index, f.history, 'undo')).success).toBe(
        true,
      );
      expect(f.read()).toBe(source);
    }
  },
);
test.each(['vue', 'svelte', 'astro', 'html'])(
  '%s rejects ambiguous structural edits without persistence',
  async (ext) => {
    const file = 'Card.' + ext;
    for (const body of [
      '<Widget></Widget>',
      '<span>{title}</span>',
      '<p v-if="ok">A</p>',
      '<p>Before<div></div></p>',
      '<p>Missing close',
      '<span {...props}></span>',
      '<div><p>Static</p></div>',
    ]) {
      const markup = '<section>' + body + '</section>';
      const source = ext === 'vue' ? '<template>' + markup + '</template>' : markup;
      const f = project(file, source);
      const op = f.op(file, '<section', { type: 'insert', elementType: 'text' });
      if (body.startsWith('<div>')) op.expectedDigest = contentDigest('stale');
      expect((await f.service.execute('reject', [op])).success).toBe(false);
      expect(f.read()).toBe(source);
      expect(f.history.getState().stack).toEqual([]);
    }
  },
);

test('HTML keeps the document shell and refuses edits outside body', async () => {
  const file = 'index.html';
  const source =
    '<!doctype html>\n<html lang="ja"><head><meta charset="utf-8"><title>Title</title></head>\n<body><main><p>Title</p></main></body></html>';
  const f = project(file, source);
  const change = { type: 'insert', elementType: 'frame', tag: 'nav' };
  expect((await f.service.execute('bad', [f.op(file, '<head>', change)])).success).toBe(false);
  expect(f.read()).toBe(source);
  expect((await f.service.execute('ok', [f.op(file, '<main>', change)])).success).toBe(true);
  expect(f.read()).toBe(source.replace('</main>', '<nav></nav></main>'));
  expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
  expect(f.read()).toBe(source);
});

test('JSX and literal HTML share one history entry and remap later siblings independently', async () => {
  const jsx =
    '// Keep spacing\nconst Page = () => <main><p className="p-2">Old</p><b>Keep</b></main>;\n';
  const html = '<!-- Keep spacing -->\n<main><p class="p-2">{old}</p><b>Keep</b></main>\n';
  const f = project('Page.tsx', jsx);
  f.add('index.html', html);
  const edits = ['Page.tsx', 'index.html'].flatMap((file) => {
    const text = f.op(file, '<p ', { type: 'text', value: 'Updated' });
    expect(f.service.inspectStyleSources(file, text).staticClasses).toEqual(['p-2']);
    expect(f.service.inspectInlineStyles(file, text).textEditable).toBe(true);
    return [
      text,
      {
        ...f.op(file, '<p ', { type: 'class', property: 'padding', value: 16 }),
        operationId: file + '-padding',
        breakpoint: 'md',
      },
    ];
  });
  const saved = await f.service.execute('both', edits);
  expect(saved.success, saved.error).toBe(true);
  expect(f.history.getState().stack).toHaveLength(1);
  const expected = [jsx.replace('Old', 'Updated'), html.replace('{old}', 'Updated')].map((code) =>
    code.replace('p-2', 'p-2 md:p-4'),
  );
  for (const [index, file] of ['Page.tsx', 'index.html'].entries()) {
    const column = (code: string) => code.split('\n')[1].indexOf('<b>') + 1;
    expect(f.read(file)).toBe(expected[index]);
    expect(saved.selectionRemaps).toContainEqual(
      expect.objectContaining({
        oldSourceId: file + ':2:' + column([jsx, html][index]),
        newCoordinates: { line: 2, column: column(expected[index]) },
        newDigest: contentDigest(expected[index]),
      }),
    );
  }
  expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
  expect([f.read(), f.read('index.html')]).toEqual([jsx, html]);
  expect((await f.service.restoreHistory('redo', f.history, 'redo')).success).toBe(true);
  expect([f.read(), f.read('index.html')]).toEqual(expected);
});

test('a dynamic Astro expression refuses the whole batch including a valid JSX edit', async () => {
  const jsx = 'const Page = () => <p>Old</p>;';
  const astro = '<p>{old}</p>';
  const f = project('Page.tsx', jsx);
  f.add('Page.astro', astro);
  const result = await f.service.execute(
    'refused',
    ['Page.tsx', 'Page.astro'].map((file) => f.op(file, '<p>', { type: 'text', value: 'Updated' })),
  );
  expect(result.success).toBe(false);
  expect(result.error).toContain('UNSUPPORTED_OPERATION');
  expect([f.read(), f.read('Page.astro')]).toEqual([jsx, astro]);
  expect(f.history.getState().stack).toEqual([]);
});

test.each([
  [
    'Rows.vue',
    '<template><main><section v-for="item in items"><span>Row</span></section></main></template>',
  ],
  ['Rows.svelte', '<main>{#each items as item}<span>Row</span>{/each}</main>'],
  ['Rows.astro', '<main>{items.map(item => <span>Row</span>)}</main>'],
  [
    'Rows.jsx',
    'const App = () => <main>{[1].map(item => <section><span>Row</span></section>)}</main>',
  ],
  ['Rows.tsx', 'const App = () => <main><For each={items}>{item => <span>Row</span>}</For></main>'],
])('%s protects a shared literal even with only one visible row', async (file, source) => {
  const f = project(file, source);
  const edit = f.op(file, '<span', { type: 'text', value: 'Changed' });
  const caps = f.service.inspectStyleSources(file, edit).capabilities!;
  expect(caps.scope).toBe('shared');
  expect(Object.keys(caps.blocked).sort()).toEqual([
    'class',
    'delete',
    'insert',
    'move',
    'style',
    'text',
  ]);
  for (const reason of Object.values(caps.blocked)) {
    expect(message('ja', reason)).toMatch(/共有/);
    expect(message('en', reason)).toMatch(/multiple rows/);
  }
  for (const operation of [
    edit,
    f.op(file, '<span', { type: 'class', property: 'padding', value: 16 }),
  ]) {
    const result = await f.service.execute('save', [operation]);
    expect(result.error).toContain('UNSUPPORTED_OPERATION');
    expect(f.read()).toBe(source);
    expect(f.history.getState().stack).toEqual([]);
  }
});

test('a previously single target cannot be saved after it becomes shared', async () => {
  const file = 'Card.jsx';
  const f = project(file, 'const App = () => <main><span>Title</span></main>');
  const edit = f.op(file, '<span', { type: 'text', value: 'New' });
  expect(f.service.inspectStyleSources(file, edit).capabilities).toEqual({
    scope: 'single',
    blocked: {},
  });
  const updated = 'const App = () => rows.map(row => <span>Title</span>)';
  f.add(file, updated);
  expect((await f.service.execute('save', [edit])).error).toContain('STALE_DIGEST');
  expect(
    f.service.inspectStyleSources(file, f.op(file, '<span', edit.change)).capabilities?.scope,
  ).toBe('shared');
  expect(f.read()).toBe(updated);
  expect(f.history.getState().stack).toEqual([]);
});

test('expressions cannot be replaced by whole literals', async () => {
  const file = 'Card.jsx';
  const source = 'const App = () => <main><span className={name}>{name}</span></main>';
  const f = project(file, source);
  const edit = f.op(file, '<span', { type: 'text', value: 'New', wholeLiteral: true });
  const blocked = f.service.inspectStyleSources(file, edit).capabilities!.blocked;
  expect(blocked.text).toBeTruthy();
  expect(blocked.class).toBeTruthy();
  expect(blocked.delete).toBeUndefined();
  expect((await f.service.execute('save', [edit])).success).toBe(false);
  expect(f.read()).toBe(source);
  expect(f.history.getState().stack).toEqual([]);
});

test('complex HTML keeps literal edits independent of structural restrictions', async () => {
  const file = 'Page.html';
  const source =
    '<main><header><h1>Title</h1></header><table><tbody></tbody></table><script>const items = []</script></main>';
  const f = project(file, source);
  const edit = f.op(file, '<h1', { type: 'text', value: 'Updated' });
  const caps = f.service.inspectStyleSources(file, edit).capabilities!;
  expect(caps.scope).toBe('single');
  expect(caps.blocked.text).toBeUndefined();
  expect(caps.blocked.delete).toBeTruthy();
  expect(message('ja', caps.blocked.delete!)).toContain('終了タグ');
  const del = f.op(file, '<header', { type: 'delete' });
  expect(f.service.inspectStyleSources(file, del).capabilities!.blocked.insert).toBeTruthy();
  expect((await f.service.execute('delete', [del])).success).toBe(false);
  expect(f.history.getState().stack).toEqual([]);
  expect((await f.service.execute('save', [edit])).success).toBe(true);
  expect(f.read()).toBe(source.replace('Title', 'Updated'));
});

const staticHeader = '<header><h1>Title</h1><p>Intro</p><div></div></header>';
async function checkStaticRegion(file: string, source: string, guarded: string[]) {
  const f = project(file, source);
  const id = (marker: string) => {
    const edit = f.op(file, marker, { type: 'delete' });
    return file + ':' + edit.line + ':' + edit.column;
  };
  const edits: [string, MutationOperation['change'], string][] = [
    [
      '<header',
      { type: 'insert', elementType: 'text' },
      staticHeader.replace('</header>', '<span>New text</span></header>'),
    ],
    ['<p>', { type: 'delete' }, staticHeader.replace('<p>Intro</p>', '')],
    [
      '<p>',
      { type: 'reparent', parentId: id('<div>') },
      '<header><h1>Title</h1><div><p>Intro</p></div></header>',
    ],
    [
      '<h1>',
      { type: 'reorder-sibling', siblingId: id('<p>'), position: 'after' },
      '<header><p>Intro</p><h1>Title</h1><div></div></header>',
    ],
    ['<h1>', { type: 'text', value: 'Updated' }, staticHeader.replace('Title', 'Updated')],
    [
      '<p>',
      { type: 'class', property: 'padding', value: 16 },
      staticHeader.replace('<p>', '<p class="p-4">'),
    ],
    [
      '<p>',
      { type: 'style', authoringRepresentation: 'tailwind', value: { opacity: '0.5' } },
      staticHeader.replace('<p>', '<p class="opacity-[0.5]">'),
    ],
  ];
  for (const [marker, change, expected] of edits) {
    const op = f.op(file, marker, change);
    const caps = f.service.inspectStyleSources(file, op).capabilities!;
    expect(
      caps.blocked[
        change.type === 'reparent' || change.type === 'reorder-sibling'
          ? 'move'
          : (change.type as 'text' | 'class' | 'style' | 'insert' | 'delete')
      ],
    ).toBeUndefined();
    const later = id('<footer');
    const result = await f.service.execute('save-' + change.type, [op]);
    expect(result.success, result.error).toBe(true);
    expect(f.read()).toBe(source.replace(staticHeader, expected));
    const footer = f.op(file, '<footer', { type: 'delete' });
    expect(
      result.selectionRemaps.find((remap) => remap.oldSourceId.endsWith(later))?.newCoordinates,
    ).toMatchObject({ line: footer.line, column: footer.column });
    expect((await f.service.restoreHistory('undo-' + change.type, f.history, 'undo')).success).toBe(
      true,
    );
    expect(f.read()).toBe(source);
  }
  // Both roots accept new children. Neither can be moved into the other tree.
  const root = f.op(file, '<header', { type: 'delete' });
  const other = f.op(file, '<footer', { type: 'insert', elementType: 'frame' });
  const capabilities = f.service.inspectStyleSources(file, root).capabilities!.blocked;
  expect(capabilities.delete).toBeTruthy();
  expect(capabilities.move).toBeTruthy();
  expect(f.service.inspectStyleSources(file, other).capabilities!.blocked.insert).toBeUndefined();
  for (const op of [
    root,
    f.op(file, '<p>', { type: 'reparent', parentId: id('<footer') }),
    f.op(file, '<header', { type: 'reorder-sibling', siblingId: id('<footer'), position: 'after' }),
  ]) {
    const history = f.history.getState();
    const result = await f.service.execute('boundary-' + op.change.type, [op]);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/^UNSUPPORTED_OPERATION:/);
    expect(f.read()).toBe(source);
    expect(f.history.getState()).toEqual(history);
  }
  for (const marker of guarded) {
    const op = f.op(file, marker, { type: 'insert', elementType: 'text' });
    expect(f.service.inspectStyleSources(file, op).capabilities?.blocked.insert).toBeTruthy();
    for (const invalid of [op, f.op(file, '<p>', { type: 'reparent', parentId: id(marker) })]) {
      const history = f.history.getState();
      expect(
        (await f.service.execute('reject-' + marker + invalid.change.type, [invalid])).success,
      ).toBe(false);
      expect(f.read()).toBe(source);
      expect(f.history.getState()).toEqual(history);
    }
  }
}

test('Vue scopes static edits within an SFC with directives, slots and scoped CSS', async () => {
  const source = [
    '<script setup lang="ts">const rows = [1]</script>',
    '<template><main>' + staticHeader + '<footer><p>End</p></footer>',
    '<section v-if="rows.length"><div id="condition"></div></section>',
    '<div v-for="x in rows"><div id="row"></div></div>',
    '<Widget><div id="component"></div></Widget><slot><div id="slot"></div></slot>',
    '<section :class="classes" :style="styles">{{ name }}</section>',
    '</main></template>',
    '<style scoped>h1 { color: blue }</style>',
  ].join('\r\n');
  await checkStaticRegion('Mixed.vue', source, [
    '<main>',
    '<div id="condition"',
    '<div id="row"',
    '<div id="component"',
    '<div id="slot"',
    '<section :class',
  ]);
});

test('Svelte scopes edits away from state, blocks, snippets and directives', async () => {
  const source = [
    '<script>let rows = $state([1]); let name = $state("")</script>',
    '<main>' + staticHeader + '<footer><p>End</p></footer>',
    '{#if rows.length}<div id="condition"></div>{/if}',
    '{#each rows as row}<div id="row"></div>{/each}',
    '<Widget><div id="component"></div></Widget>',
    '{#snippet card()}<div id="snippet"></div>{/snippet}',
    '<input bind:value={name}/><section class:active={name} style:color={name}>{name}</section>',
    '</main>',
    '<style>h1 { color: blue }</style>',
  ].join('\n');
  await checkStaticRegion('Mixed.svelte', source, [
    '<main>',
    '<div id="condition"',
    '<div id="row"',
    '<div id="component"',
    '<div id="snippet"',
    '<section class:',
  ]);
});

test('Astro preserves frontmatter, scripts and component boundaries around a static subtree', async () => {
  const source = [
    '---',
    'import Card from "./Card.jsx";',
    'const items = ["日本😀"];',
    '---',
    '<!doctype html><html><head><title>ページ</title></head><body>',
    '<main><aside>😀</aside>' + staticHeader + '<footer><p>End</p></footer>',
    '{items.map(item => <div id="row">{item}</div>)}',
    '<Card client:load><div id="component"></div></Card>',
    '<slot><div id="slot"></div></slot>',
    '<section class:list={items}></section></main>',
    '<script>const sample = "<header></header>";</script></body></html>',
  ].join('\r\n');
  await checkStaticRegion('Mixed.astro', source, [
    '<main>',
    '<div id="row"',
    '<div id="component"',
    '<div id="slot"',
    '<section class:',
  ]);
});

test.each([
  ['Heading.vue', '<template><h1 :class="classes" :style="styles">Title</h1></template>'],
  ['Heading.svelte', '<h1 class:active={enabled} style:width={size}>Title</h1>'],
])('%s protects dynamic bindings and ambiguous CSS in a multi-file edit', async (file, source) => {
  const f = project(file, source);
  const css = '.active { width: 5px; }\n.active { width: 10px; }\n';
  f.add('style.css', css);
  const history = f.history.getState();
  const append = f.op(file, '<h1', { type: 'append-class', value: 'active' });
  const remove = f.op(file, '<h1', { type: 'remove-style', value: ['width'] });
  const rule = f.op('style.css', '.active', {
    type: 'css-rule',
    value: { selector: '.active', media: null, property: 'width', value: '240px' },
  });
  const text = f.op(file, '<h1', { type: 'text', value: 'Updated' });
  for (const op of [append, remove, rule]) {
    const result = await f.service.execute(
      'guard-' + op.change.type,
      op === rule ? [text, op] : [op],
    );
    expect(result.success, op.change.type).toBe(false);
    expect(result.error).toMatch(op === rule ? /^AMBIGUOUS_TARGET/ : /^UNSUPPORTED_OPERATION/);
    expect(f.read()).toBe(source);
    expect(f.read('style.css')).toBe(css);
    expect(f.history.getState()).toEqual(history);
  }
});

test('Svelte distinguishes comments from expressions in canvas text and preserves both', async () => {
  const file = 'Heading.svelte';
  const source = '<h2>Commented<!-- note --></h2><p>Count<!-- note -->{count}</p>';
  const f = project(file, source);
  const change = { type: 'text', value: 'Updated', wholeLiteral: false } as const;
  const mixed = f.op(file, '<p>', change);
  expect(f.service.inspectStyleSources(file, mixed).capabilities?.mixedText).toBe(true);
  expect((await f.service.execute('mixed', [mixed])).success).toBe(false);
  const plain = f.op(file, '<h2>', change);
  const caps = f.service.inspectStyleSources(file, plain).capabilities!;
  expect(caps.literalText).toBe('Commented');
  expect(caps.mixedText).toBeFalsy();
  expect((await f.service.execute('plain', [plain])).success).toBe(true);
  expect(f.read()).toBe(source.replace('Commented', 'Updated'));
  expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
  expect(f.read()).toBe(source);
});

test('a separate static class leaves a Svelte class directive intact', async () => {
  const file = 'Heading.svelte';
  const source = '<h1 class:active={enabled}>Title</h1>';
  const f = project(file, source);
  const append = f.op(file, '<h1', { type: 'append-class', value: 'heading' });
  expect((await f.service.execute('append', [append])).success).toBe(true);
  expect(f.read()).toBe('<h1 class="heading" class:active={enabled}>Title</h1>');
  expect((await f.service.restoreHistory('restore', f.history, 'undo')).success).toBe(true);
  expect(f.read()).toBe(source);
});

test.each([
  [
    'Heading.vue',
    '<template><h1 :class="state" :style="theme">Board {{ count }}</h1></template>',
    'Board',
  ],
  ['Heading.svelte', '<h1 class:open={open} style:width={size}>{count} Board</h1>', 'Board'],
  ['Heading.astro', '<h1 class:list={classes} style={theme}>Board</h1>', undefined],
])(
  '%s keeps text separate from bindings and rechecks the reviewed revision',
  async (file, source, literal) => {
    const f = project(file, source);
    const text = f.op(file, '<h1', { type: 'text', value: 'Plan' });
    const caps = f.service.inspectStyleSources(file, text).capabilities!;
    expect(caps.literalText).toBe(literal);
    if (literal) {
      expect(caps.mixedText).toBe(true);
      const canvas = f.op(file, '<h1', { type: 'text', value: 'Plan 1', wholeLiteral: false });
      expect((await f.service.preview([canvas])).success).toBe(false);
      expect((await f.service.execute('canvas', [canvas])).error).toContain('Properties');
      expect(f.read()).toBe(source);
      expect(f.history.getState().stack).toHaveLength(0);
    }
    expect(caps.blocked.text).toBeUndefined();
    expect(caps.blocked.style).toBeTruthy();
    const denied = await f.service.execute('style', [
      { ...text, change: { type: 'append-class', value: 'heading' } },
    ]);
    expect(denied.error).toBe('UNSUPPORTED_OPERATION: ' + caps.blocked.style);
    expect(f.history.getState().stack).toHaveLength(0);
    expect((await f.service.execute('text', [text])).success).toBe(true);
    expect(f.read()).toBe(source.replace('Board', 'Plan'));
    expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
    expect(f.read()).toBe(source);
    const history = f.history.getState();
    expect((await f.service.preview([text])).success).toBe(true);
    f.add(file, source + '\n');
    expect((await f.service.execute('stale', [text])).success).toBe(false);
    expect(f.read()).toBe(source + '\n');
    expect(f.history.getState()).toEqual(history);
  },
);

const rows = '[{"id":"a","text":"First"},{"id":"b","text":"Second"}]';
const keyed = (data: string) =>
  `<template><ul><li v-for='row in ${data}' :key="row.id" :data-row-key="row.id">{{ row.text }}</li></ul></template>`;
const rowChange = { type: 'text', row: { key: 'b', text: 'Second' }, value: 'Edited' } as const;
const each = (data: string) =>
  `<ul>{#each ${data} as row (row.id)}<li data-row-key={row.id}>{row.text}</li>{/each}</ul>`;
const mapped = [
  [
    'List.tsx',
    `export default function List() {return <ul>{${rows}.map(row => <li key={row.id} data-row-key={row.id}>{row.text}</li>)}</ul>}`,
  ],
  [
    'List.jsx',
    `/** @jsxImportSource solid-js */
import {For} from 'solid-js';export default function List() {return <ul><For each={${rows}}>{row => <li data-row-key={row.id}>{row.text}</li>}</For></ul>}`,
  ],
  ['List.astro', `<ul>{${rows}.map(row => <li data-row-key={row.id}>{row.text}</li>)}</ul>`],
];
const namedRows = 'const records = [{id:"a", text:"First"}, /* keep */ {id:"b", text:"Second"}];';
const namedLists = [
  ['List.vue', '<script setup>' + namedRows + '</script>' + keyed('records')],
  ['List.svelte', '<script>' + namedRows + '</script>' + each('records')],
  ...mapped.map(([file, source]) => [
    file,
    (file === 'List.astro' ? '---\n' + namedRows + '\n---\n' : namedRows + '\n') +
      source.replace(rows, 'records'),
  ]),
];
test.each(namedLists)(
  '%s refuses unverified constants, aliases and stale values',
  async (file, source) => {
    for (const declaration of [
      'import records from "./other";',
      namedRows.replace('const', 'let'),
      namedRows + 'records.reverse();',
      namedRows + 'const alias=records;alias[0].id="b";',
      namedRows.replace('"a"', '"b"'),
      namedRows.replace('id:"a",', ''),
      namedRows.replace('"First"', 'load()'),
      namedRows.replace('"Second"', '"Other"'),
      namedRows.replace('id:"a"', '["id"]:"a"'),
      namedRows + 'export {records};',
    ]) {
      const original = source.replace(namedRows, declaration);
      const f = project(file, original);
      const op = f.op(file, '<li', rowChange);
      expect((await f.service.preview([op])).success, declaration).toBe(false);
      expect(f.read()).toBe(original);
    }
  },
);
test.each([
  ...namedLists,
  ...mapped,
  ['List.vue', keyed(rows)],
  ['List.svelte', each(rows)],
  ['List.svelte', each(rows).replace('First', '🍀').replace('<li', '\n  <li')],
])(
  '%s requires review, an unchanged source and a matching literal for one keyed row',
  async (file, source) => {
    const f = project(file, source);
    const op = f.op(file, '<li', rowChange);
    const caps = f.service.inspectStyleSources(file, op, undefined, 'b').capabilities!;
    expect(caps.row).toEqual(rowChange.row);
    expect(caps.blocked.delete).toBeTruthy();
    expect((await f.service.execute('direct', [op])).success).toBe(false);
    const draft = f.service.beginStaged();
    f.service.captureStaged(draft, [op]);
    const { reviewed } = f.service.reviewStaged(draft, [op]);
    expect(reviewed).toBeDefined();
    f.add(file, source + '\n');
    expect((await f.service.execute('stale', [op], reviewed)).success).toBe(false);
    expect(f.read()).toBe(source + '\n');
    expect(f.history.getState().stack).toHaveLength(0);
    f.add(file, source);
    expect((await f.service.execute('approved', [op], reviewed)).success).toBe(true);
    expect(f.read()).toBe(source.replace('Second', 'Edited'));
    expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
    expect(f.read()).toBe(source);
  },
);
test.each([
  keyed(rows.replace('"a"', '"b"')),
  keyed('rows'),
  keyed(rows.replace('"Second"', 'getText()')),
  keyed(rows).replace(':key="row.id"', ':key="index"'),
  keyed(rows).replace('row.text', 'row.text + suffix'),
  keyed(rows).replace('Second', 'Other'),
])('refuses an unproven row in %s', async (source) => {
  const f = project('List.vue', source);
  const op = f.op('List.vue', '<li', rowChange);
  expect((await f.service.preview([op])).success).toBe(false);
  expect(f.read()).toBe(source);
  expect(f.history.getState().stack).toHaveLength(0);
});

test.each([
  each(rows.replace('"a"', '"b"')),
  each(rows.replace('"a"', '""')),
  each('rows'),
  each(rows.replace('"Second"', 'getText()')),
  each(rows).replace(' (row.id)', ''),
  each(rows).replace('(row.id)', '(row.text)'),
  each(rows).replace('{row.id}', '{row.other}'),
  each(rows).replace('{row.text}', '{row.text + suffix}'),
  each(rows).replace('<li', '<li {...attrs}'),
  each(rows).replace('{/each}', '<li>Extra</li>{/each}'),
  each(rows).replace('Second', 'Other'),
  '{#if visible}' + each(rows) + '{/if}',
  '{#each groups as group}' + each(rows) + '{/each}',
])('refuses an unproven Svelte row in %s', async (source) => {
  const f = project('List.svelte', source);
  const op = f.op('List.svelte', '<li', rowChange);
  expect((await f.service.preview([op])).success).toBe(false);
  expect(f.read()).toBe(source);
  expect(f.history.getState().stack).toHaveLength(0);
});

test.each(mapped)('%s refuses ambiguous data, unmatched keys and deletion', async (file, code) => {
  for (const source of [
    code.replace('"a"', '"b"'),
    code.replace('"a"', '""'),
    code.replace(rows, 'external'),
    code.replace('"Second"', 'getText()'),
    code.replace('row.text}', 'row.text + suffix}'),
    code.replace('data-row-key={row.id}', 'data-row-key={index}'),
    ...(file.endsWith('jsx')
      ? [code.replace("from 'solid-js'", "from './other'"), code.replace('List()', 'List(For)')]
      : []),
    ...(file.endsWith('tsx') ? [code.replace('key={row.id}', 'key={index}')] : []),
  ]) {
    const f = project(file, source);
    const op = f.op(file, '<li', rowChange);
    expect(
      f.service.inspectStyleSources(file, op, undefined, 'b').capabilities?.row,
    ).toBeUndefined();
    expect((await f.service.preview([op])).success).toBe(false);
    expect(f.read()).toBe(source);
    expect(f.history.getState().stack).toHaveLength(0);
  }
  const f = project(file, code);
  for (const change of [
    { type: 'delete' },
    { type: 'delete', row: rowChange.row },
    { ...rowChange, row: { key: 'a', text: 'Second' } },
  ] as const) {
    const op = f.op(file, '<li', change);
    expect((await f.service.preview([op])).success).toBe(false);
    expect((await f.service.execute('reject', [op])).success).toBe(false);
  }
  expect(f.read()).toBe(code);
  expect(f.history.getState().stack).toHaveLength(0);
});

test.each(['List.js', 'List.ts'])(
  '%s does not offer or preview an unsavable keyed edit',
  async (file) => {
    const source = mapped[0][1];
    const f = project(file, source);
    const op = f.op(file, '<li', rowChange);
    expect
      .soft(f.service.inspectStyleSources(file, op, undefined, 'b').capabilities?.row)
      .toBeUndefined();
    expect((await f.service.preview([op])).success).toBe(false);
    expect(f.read()).toBe(source);
  },
);

test.each([
  '<Transition><p>Ready</p></Transition>',
  '<transition name="fade">\n  <p class="status">Ready</p>\n</transition>',
])('Vue edits one fixed native child of %s', async (markup) => {
  const file = 'App.vue';
  const source = '<template><main>' + markup + '</main></template>';
  const f = project(file, source);
  const op = f.op(file, '<p', { type: 'text', value: 'Done' });
  const capabilities = f.service.inspectStyleSources(file, op).capabilities!;
  expect(capabilities.blocked.text).toBeUndefined();
  expect(capabilities.blocked.class).toBeTruthy();
  expect((await f.service.preview([op])).success).toBe(true);
  expect(f.read()).toBe(source);
  expect((await f.service.execute('save', [op])).success).toBe(true);
  expect(f.read()).toBe(source.replace('Ready', 'Done'));
  expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
  expect(f.read()).toBe(source);
  const edit = f.op(file, '<p', { type: 'class', property: 'padding', value: 16 });
  expect((await f.service.preview([edit])).success).toBe(false);
});

test.each([
  '<Transition><p>Ready</p><p>Other</p></Transition>',
  '<Transition><p v-if="ok">Ready</p></Transition>',
  '<Transition><p>Ready {{ value }}</p></Transition>',
  '<Transition><div><p>Ready</p></div></Transition>',
  '<Card><Transition><p>Ready</p></Transition></Card>',
  '<TransitionGroup><p>Ready</p></TransitionGroup>',
  '<Transition v-for="item in items"><p>Ready</p></Transition>',
])('Vue keeps unverified transition content read-only: %s', async (markup) => {
  const source = '<template>' + markup + '</template>';
  const f = project('App.vue', source);
  const op = f.op('App.vue', '<p', { type: 'text', value: 'Done' });
  expect(f.service.inspectStyleSources('App.vue', op).capabilities?.blocked.text).toBeTruthy();
  expect((await f.service.preview([op])).success).toBe(false);
  expect(f.read()).toBe(source);
});

test.each(['vue', 'svelte'])('%s binds one literal to a checked single-use slot', async (ext) => {
  const file = 'App.' + ext,
    child = 'Card.' + ext;
  const vue = ext === 'vue';
  const markup = '<Card><p>Same</p></Card><Card><p class="target">Same</p></Card>';
  const parent =
    '<script' +
    (vue ? ' setup' : '') +
    '>import Card from "./' +
    child +
    '";</script>' +
    (vue ? '<template>' + markup + '</template>' : markup);
  const slot = vue ? '<slot />' : '{@render children()}';
  const template = vue
    ? '<template><article><slot /></article></template>'
    : '<script>let {children}=$props();</script><div>{@render children()}</div>';
  const f = project(file, parent);
  f.add(child, template);
  const op = f.op(file, '<p class', {
    type: 'text',
    value: 'Updated',
    childDigest: contentDigest(template),
  });
  expect(f.service.inspectStyleSources(file, op).capabilities?.childDigest).toBe(
    contentDigest(template),
  );
  expect((await f.service.execute('unreviewed', [op])).success).toBe(false);
  const draft = f.service.beginStaged();
  f.service.captureStaged(draft, [op]);
  const { reviewed } = f.service.reviewStaged(draft, [op]);
  expect(reviewed).toBeDefined();
  for (const replacement of [
    slot + slot,
    vue ? '<slot>Fallback</slot>' : '{@render children(1)}',
    vue ? '<slot :item="value" />' : '{#if ok}{@render children()}{/if}',
  ]) {
    f.add(child, template.replace(slot, replacement));
    expect(f.service.inspectStyleSources(file, op).capabilities?.blocked.text).toContain(
      'single default slot',
    );
    expect((await f.service.execute('drift', [op], reviewed)).success).toBe(false);
    expect(f.read()).toBe(parent);
    expect(f.history.getState().stack).toHaveLength(0);
  }
  f.add(child, template);
  expect((await f.service.execute('approved', [op], reviewed)).success).toBe(true);
  expect(f.read()).toBe(parent.replace('target">Same', 'target">Updated'));
  expect(f.read(child)).toBe(template);
  expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
  expect(f.read()).toBe(parent);
});
test.each([
  ['Card.vue', '<template><slot><p>Fallback</p></slot></template>'],
  ['App.vue', '<template><Card v-slot="props"><p>Same</p></Card></template>'],
  [
    'Card.svelte',
    '<script>let { children }=$props();</script>{#if children}{@render children()}{:else}<p>Fallback</p>{/if}',
  ],
  ['App.svelte', '<Card>{#snippet children(value)}<p>Same</p>{/snippet}</Card>'],
])('refuses fallback and parameterized content in %s', async (file, source) => {
  const f = project(file, source);
  const op = f.op(file, '<p>', { type: 'text', value: 'New' });
  expect(f.service.inspectStyleSources(file, op).capabilities?.blocked.text).toBeTruthy();
  expect((await f.service.execute('blocked', [op])).success).toBe(false);
  expect(f.read()).toBe(source);
});

test.each(['astro', 'jsx'])(
  '%s verifies displayed edges before editing one adjacent literal',
  async (ext) => {
    const file = 'List.' + ext;
    const astro = ext === 'astro';
    const prefix = astro
      ? '---\nconst count=7;\n---\n'
      : "import {createSignal} from 'solid-js';const [count]=createSignal(7);export default ()=>";
    const expression = astro ? '{count}' : '{count()}';
    const comment = astro ? '<!--keep-->' : '{/*keep*/}';
    for (const suffix of [false, true]) {
      const body = suffix ? expression + comment + ' Score' : 'Score ' + comment + expression;
      const code = prefix + '<h1>' + body + '</h1>';
      const f = project(file, code);
      const op = f.op(file, '<h1', {
        type: 'text',
        value: 'Total',
        wholeLiteral: true,
        renderedText: suffix ? '7 Score' : 'Score 7',
      });
      expect(f.service.inspectStyleSources(file, op).capabilities).toMatchObject({
        literalText: 'Score',
        mixedText: true,
        literalEdge: suffix ? 'end' : 'start',
      });
      for (const renderedText of [undefined, 'Other 7', 'Score Score']) {
        expect(
          (await f.service.preview([{ ...op, change: { ...op.change, renderedText } }])).success,
        ).toBe(false);
        expect(f.read()).toBe(code);
      }
      const draft = f.service.beginStaged();
      f.service.captureStaged(draft, [op]);
      const { reviewed } = f.service.reviewStaged(draft, [op]);
      expect(reviewed).toBeDefined();
      f.add(file, code + '\n');
      expect((await f.service.execute('stale', [op], reviewed)).success).toBe(false);
      expect(f.history.getState().stack).toHaveLength(0);
      f.add(file, code);
      expect((await f.service.execute('save', [op], reviewed)).success).toBe(true);
      expect(f.read()).toBe(code.replace('Score', 'Total'));
      expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
      expect(f.read()).toBe(code);
    }
    for (const body of ['Score ' + expression + ' points', 'Score ' + expression + expression]) {
      const f = project(file, prefix + '<p>' + body + '</p>');
      expect(
        f.service.inspectStyleSources(file, f.op(file, '<p>', { type: 'text' })).capabilities
          ?.blocked.text,
      ).toBeTruthy();
    }
  },
);

test('Solid can edit the escaped literal again without touching the signal or comment', async () => {
  const file = 'List.jsx';
  const source =
    "import {createSignal} from 'solid-js';const [count]=createSignal(7);export default ()=><h1>Score {/*keep*/}{count()}</h1>";
  const f = project(file, source);
  const edit = (value: string, renderedText: string) =>
    f.op(file, '<h1', { type: 'text', wholeLiteral: true, value, renderedText });
  const first = edit('A & B', 'Score 7');
  expect((await f.service.execute('first', [first])).success).toBe(true);
  const escaped = f.read();
  expect(escaped).toMatch(/<h1>\{['"]A & B['"]\} \{\/\*keep\*\/\}\{count\(\)\}/);
  const second = edit('Total', 'A & B 7');
  expect(f.service.inspectStyleSources(file, second).capabilities).toMatchObject({
    literalText: 'A & B',
    literalEdge: 'start',
    mixedText: true,
  });
  expect((await f.service.execute('second', [second])).success).toBe(true);
  expect(f.read()).toBe(escaped.replace('A & B', 'Total'));
  expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
  expect(f.read()).toBe(escaped);
});
