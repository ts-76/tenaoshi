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
