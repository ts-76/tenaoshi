import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import {
  MutationService,
  contentDigest,
  type MutationOperation,
} from '../../packages/server/src/mutation-service.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { authoredCssRules } from '../../packages/overlay/src/react-editor/style-destinations.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const block = '<style scoped>.card { width: 120px; }</style>';
function fixture(ext: string, body?: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tenaoshi-component-rule-')));
  roots.push(root);
  const file = join(root, 'Page.' + ext);
  const markup = '<h1 class="card">🍎見出し</h1>';
  const code =
    (ext === 'vue' ? '<template>' + markup + '</template>' : markup) +
    '\n' +
    (body ?? block.replace(' scoped', ''));
  writeFileSync(file, code);
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => history.push({ description: 'width', diffs }),
  });
  const ref = {
    file,
    index: 0,
    line: 1,
    column: code.indexOf('<h1') + 1,
    expectedDigest: contentDigest(code),
  };
  const target = { selector: '.card', media: null, componentStyle: ref };
  const op: MutationOperation = {
    filePath: file,
    line: 1,
    column: 1,
    operationId: 'width',
    expectedDigest: ref.expectedDigest,
    change: { type: 'css-rule', value: { ...target, property: 'width', value: '241px' } },
  };
  return { code, file, service, ref, op, target, history, read: () => readFileSync(file, 'utf8') };
}

test.each([
  ['vue', 'vue&type=style&index=0&scoped=ac53&lang.css', '.card[data-v-ac53]'],
  ['svelte', 'svelte&type=style&lang.css', '.card.s-AB-de'],
  ['astro', 'astro&type=style&index=0&lang.css', '.card[data-astro-cid-ab12]'],
])('%s maps only its own compiled rule and preserves markup', async (ext, query, selector) => {
  const { file, code, service, ref, op, history, read } = fixture(
    ext,
    ext === 'vue' ? block : undefined,
  );
  const sources = service.inspectStyleSources(file, ref);
  const path = file.replaceAll('\\', '/');
  const compiled = { file: path, componentId: path + '?' + query, selector, media: null };
  const [entry] = authoredCssRules([compiled], sources, 1280);
  expect(entry.rule).toMatchObject({ selector: '.card', componentStyle: ref });
  for (const bad of [
    { ...compiled, file: path + '2' },
    { ...compiled, componentId: path + '?' + query + '-unknown' },
    { ...compiled, selector: '.outer ' + selector },
  ]) {
    expect(authoredCssRules([bad], sources, 1280)[0].cascadeOnly).toBe(true);
  }
  const inspected = service.inspectCssRule(file, entry.rule);
  expect(inspected).toMatchObject({
    ruleOffset: code.indexOf('.card'),
    ruleLine: 2,
    declarations: { width: '120px' },
  });
  const draft = service.beginStaged();
  service.captureStaged(draft, [op]);
  const { reviewed } = service.reviewStaged(draft, [op]);
  expect(reviewed).toBeDefined();
  writeFileSync(file, code + '\n');
  expect((await service.execute('conflict', [op], reviewed)).success).toBe(false);
  expect(read()).toBe(code + '\n');
  expect(history.getState().stack).toHaveLength(0);
  writeFileSync(file, code);
  const saved = await service.execute('width', [op], reviewed);
  expect(saved.success, saved.error).toBe(true);
  expect(read()).toBe(code.replace('120px', '241px'));
  expect((await service.restoreHistory('undo', history, 'undo')).success).toBe(true);
  expect(read()).toBe(code);
});

test.each([
  block + block,
  block.replace('scoped', 'lang="scss" scoped'),
  block.replace(' scoped', ''),
  block.replace('120px;', '120px; width: 100%;'),
  block.replace('.card', ':global(.card)'),
  block.replace('</style>', '.card { width: 0; }</style>'),
])('refuses an ambiguous or unsupported style without a history entry (%s)', async (body) => {
  const { service, file, code, target, op, history, read } = fixture('vue', body);
  expect(() => service.inspectCssRule(file, target)).toThrow();
  expect((await service.preview([op])).success).toBe(false);
  expect((await service.execute('refuse', [op])).success).toBe(false);
  expect(read()).toBe(code);
  expect(history.getState().stack).toHaveLength(0);
});

test('checks the element, block, file and declaration again at save time', async () => {
  const { service, ref, code, op, history, read } = fixture('vue', block);
  const other = join(roots.at(-1)!, 'Other.vue');
  writeFileSync(other, code);
  for (const invalid of [
    { componentStyle: undefined },
    { componentStyle: { ...ref, index: 1 } },
    { componentStyle: { ...ref, column: 2 } },
    { componentStyle: { ...ref, file: other } },
    { componentStyle: { ...ref, expectedDigest: 'stale' } },
    { property: 'height' },
    { selector: 'h2' },
    { createBase: true },
    { media: '(min-width:1px)' },
    { value: '"</style><script>"' },
  ]) {
    const edit = { ...op, change: { ...op.change, value: { ...op.change.value, ...invalid } } };
    expect((await service.execute('refuse', [edit])).success, JSON.stringify(invalid)).toBe(false);
  }
  expect(read()).toBe(code);
  expect(readFileSync(other, 'utf8')).toBe(code);
  expect(history.getState().stack).toHaveLength(0);
});

test.each(['vue', 'svelte', 'astro'])(
  '%s checks all component edits against the original before persistence',
  async (ext) => {
    const { file, code, op, service, ref, read, history } = fixture(
      ext,
      (ext === 'vue' ? block : block.replace(' scoped', '')).replace(
        '</style>',
        ' h1 { width: 140px; }</style>',
      ),
    );
    const text = {
      ...op,
      operationId: 'title',
      column: ref.column,
      change: { type: 'text', value: 'Longer title' },
    };
    const other = {
      ...op,
      operationId: 'other',
      change: { type: 'css-rule', value: { ...op.change.value, selector: 'h1', value: '81px' } },
    };
    for (const bad of [
      { ...op, operationId: 'duplicate' },
      { ...other, change: { type: 'css-rule', value: { ...other.change.value, selector: 'h3' } } },
      { ...text, operationId: 'other-text' },
    ]) {
      expect((await service.execute('reject-' + bad.operationId, [text, op, bad])).success).toBe(
        false,
      );
      expect(read()).toBe(code);
      expect(history.getState().stack).toHaveLength(0);
    }
    const ops = [text, op, other];
    const draft = service.beginStaged();
    service.captureStaged(draft, ops);
    const { reviewed } = service.reviewStaged(draft, ops);
    expect(reviewed).toBeDefined();
    writeFileSync(file, code + ' ');
    expect((await service.execute('conflict', ops, reviewed)).success).toBe(false);
    expect(read()).toBe(code + ' ');
    expect(history.getState().stack).toHaveLength(0);
    writeFileSync(file, code);
    const saved = await service.execute('save', ops, reviewed);
    expect(saved.success, saved.error).toBe(true);
    expect(read()).toBe(
      code.replace('🍎見出し', 'Longer title').replace('120px', '241px').replace('140px', '81px'),
    );
    expect(history.getState().stack).toHaveLength(1);
    expect((await service.restoreHistory('undo', history, 'undo')).success).toBe(true);
    expect(read()).toBe(code);
  },
);
