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
