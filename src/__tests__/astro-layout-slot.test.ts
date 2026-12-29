import { afterEach, expect, test } from 'vite-plus/test';
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MutationService,
  contentDigest,
  type MutationOperation,
} from '../../packages/server/src/mutation-service.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { externalWidthAllowed } from '../../packages/overlay/src/react-editor/dynamic-color.js';
import { ruleKey } from '../../packages/overlay/src/react-editor/style-destinations.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const layout =
  '<html><head><title>記事</title></head><body><article><slot /></article><a href="/about">About</a></body></html>\n';
const page = `---
import Layout from '../layouts/Layout.astro';
import '../styles.css';
---
<Layout><p class="about-copy">One</p></Layout>
`;
const other = page.replace('about-copy', 'home-copy').replace('One', 'Home');
const css = '.home-copy { width: 180px; }\n.about-copy { width: 180px; }\n';
const about = 'src/pages/about.astro';
const home = 'src/pages/index.astro';
const shared = 'src/layouts/Layout.astro';
const styles = 'src/styles.css';

function fixture(markup = page, template = layout) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tenaoshi-slot-')));
  roots.push(root);
  mkdirSync(join(root, 'src/pages'), { recursive: true });
  mkdirSync(join(root, 'src/layouts'));
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => history.push({ description: 'Slot', diffs }),
  });
  const write = (file: string, value: string) => writeFileSync(join(root, file), value);
  const read = (file: string) => readFileSync(join(root, file), 'utf8');
  write(about, markup);
  write(shared, template);
  write(styles, css);
  write(home, other);
  function ref(file: string, tag: string) {
    const code = read(file);
    const prefix = code.slice(0, code.indexOf(tag)).split('\n');
    return {
      file,
      line: prefix.length,
      column: prefix.at(-1)!.length + 1,
      expectedDigest: contentDigest(code),
    };
  }
  const location = ref(about, '<p');
  const layoutDigest = contentDigest(template);
  const text: MutationOperation = {
    ...location,
    filePath: about,
    operationId: 'text',
    change: { type: 'text', value: 'Updated', astroLayoutDigest: layoutDigest },
  };
  const width: MutationOperation = {
    filePath: styles,
    line: 1,
    column: 1,
    expectedDigest: contentDigest(css),
    operationId: 'width',
    change: {
      type: 'css-rule',
      value: {
        selector: '.about-copy',
        media: null,
        property: 'width',
        value: '240px',
        astroSlot: { ...location, layoutDigest },
      },
    },
  };
  function review(op: MutationOperation) {
    const draft = service.beginStaged();
    service.captureStaged(draft, [op]);
    return service.reviewStaged(draft, [op]);
  }
  return { service, history, read, write, text, width, location, ref, review };
}

test('the minimal default slot needs neither a class nor a stylesheet for text', async () => {
  const markup = page.replace("import '../styles.css';\n", '').replace(' class="about-copy"', '');
  const f = fixture(markup, '<article><slot /></article>');
  const sources = f.service.inspectStyleSources(about, f.location);
  expect(sources.capabilities?.astroSlot?.stylesheet).toBeUndefined();
  const { reviewed } = f.review(f.text);
  expect(reviewed).toBeDefined();
  expect((await f.service.execute('text', [f.text], reviewed)).success).toBe(true);
  expect(f.read(about)).toBe(markup.replace('<p>One</p>', '<p>Updated</p>'));
  expect(f.read(shared)).toBe('<article><slot /></article>');
});

test('byte offsets distinguish static siblings after non-ASCII text', async () => {
  const markup = page.replace('<Layout>', '<Layout><h1>記事😀</h1>');
  const f = fixture(markup);
  expect((await f.service.execute('text', [f.text])).success).toBe(true);
  expect(f.read(about)).toBe(markup.replace('One', 'Updated'));
});

test('only the page owns the default slot literal and its explicit existing width', async () => {
  const f = fixture();
  const sources = f.service.inspectStyleSources(about, f.location);
  expect(sources.capabilities).toMatchObject({
    scope: 'single',
    astroSlot: { layoutDigest: contentDigest(layout) },
  });
  expect(sources.capabilities?.blocked.text).toBeUndefined();
  for (const action of ['class', 'move', 'delete', 'insert', 'style'] as const)
    expect(sources.capabilities?.blocked[action]).toBeTruthy();
  const rule = { file: styles, selector: '.about-copy', media: null };
  const destination = { rule, source: f.service.inspectCssRule(styles, rule) };
  const context = {
    preferred: ruleKey(rule),
    width: 1200,
    sources,
    rules: [destination],
    inlineHas: () => false,
    cssHas: () => true,
  };
  expect(externalWidthAllowed(context, 'width')).toBe(true);
  expect(externalWidthAllowed({ ...context, preferred: 'auto' }, 'width')).toBe(false);
  expect(externalWidthAllowed(context, 'height')).toBe(false);
  for (const op of [f.text, f.width]) {
    const { result, reviewed } = f.review(op);
    expect(result).toMatchObject({ success: true, files: [{ file: op.filePath }] });
    expect(reviewed).toBeDefined();
    expect([f.read(about), f.read(styles)]).toEqual([page, css]);
    const saved = await f.service.execute(op.operationId, [op], reviewed);
    expect(saved.success, saved.error).toBe(true);
    expect(f.read(about)).toBe(op === f.text ? page.replace('One', 'Updated') : page);
    expect(f.read(styles)).toBe(
      op === f.width ? css.replace('about-copy { width: 180', 'about-copy { width: 240') : css,
    );
    expect([f.read(home), f.read(shared)]).toEqual([other, layout]);
    expect(
      (await f.service.restoreHistory('undo-' + op.operationId, f.history, 'undo')).success,
    ).toBe(true);
    expect([f.read(about), f.read(styles), f.read(home), f.read(shared)]).toEqual([
      page,
      css,
      other,
      layout,
    ]);
  }
});

test.each([
  '<slot /><slot />',
  '<slot name="copy" />',
  '<slot>Fallback</slot>',
  '{ok && <slot />}',
  '<Frame><slot /></Frame>',
  '<template><slot /></template>',
  '<div set:html={html}><slot /></div>',
  '<slot />{Astro.slots.render("default")}',
  '<slot /><script>duplicate()</script>',
])('refuses an ambiguous layout %s', async (body) => {
  const f = fixture(page, layout.replace('<slot />', body));
  expect(f.service.inspectStyleSources(about, f.location).capabilities?.scope).toBe('shared');
  for (const op of [f.text, f.width])
    expect((await f.service.execute(op.operationId, [op])).success).toBe(false);
  expect([f.read(about), f.read(styles)]).toEqual([page, css]);
});

test.each([
  page.replace('One', '{name}'),
  page.replace('<p', '<p slot="copy"'),
  page.replace('<p', '<p {...props}'),
  page.replace('<Layout>', '<Layout data={props}>'),
  page.replace('<Layout>', '<Layout>{xs.map(x => ').replace('</Layout>', ')}</Layout>'),
  page.replace('<Layout>', '<Layout><p>Hi</p></Layout><Layout>'),
  page.replace('../layouts/Layout.astro', '../components/Layout.astro'),
  page.replace('import Layout', 'const title = 1;\nimport Layout'),
])('rejects a non-static or unverified page %s', async (markup) => {
  const f = fixture(markup);
  expect(f.service.inspectStyleSources(about, f.location).capabilities?.scope).toBe('shared');
  expect((await f.service.execute('text', [f.text])).success).toBe(false);
  expect(f.read(about)).toBe(markup);
});

test('rejects redirecting a slot edit to its layout, structure edits, unverified coordinates and combined operations', async () => {
  const f = fixture();
  const link = f.ref(shared, '<a href');
  expect(f.service.inspectStyleSources(shared, link).capabilities?.scope).toBe('single');
  for (const ops of [
    [{ ...f.text, ...link, filePath: shared }],
    [{ ...f.text, change: { type: 'text', value: 'New' } }],
    [{ ...f.text, change: { type: 'delete' } }],
    [{ ...f.text, column: f.text.column + 1 }],
    [f.text, f.width],
  ])
    expect((await f.service.execute('blocked', ops)).success).toBe(false);
  expect([f.read(about), f.read(styles), f.read(shared)]).toEqual([page, css, layout]);
  expect(f.history.getState().stack).toHaveLength(0);
});

test.each([
  [shared, layout.replace('記事', 'News')],
  [shared, layout.replace('<slot />', '<slot /><slot />')],
  [about, page.replace('One', 'Another')],
])('rejects an external edit to %s after review', async (file, changed) => {
  const f = fixture();
  const text = f.review(f.text).reviewed;
  const width = f.review(f.width).reviewed;
  expect(text && width).toBeDefined();
  f.write(file, changed);
  expect((await f.service.execute('text', [f.text], text)).success).toBe(false);
  expect((await f.service.execute('width', [f.width], width)).success).toBe(false);
  expect(f.read(file)).toBe(changed);
  expect(f.read(styles)).toBe(css);
  expect(f.history.getState().stack).toHaveLength(0);
});

test('rejects width changes to a different stylesheet, shared class or new property', async () => {
  const f = fixture();
  const op = f.width;
  f.write('src/other.css', css);
  expect(
    (await f.service.execute('different', [{ ...op, filePath: 'src/other.css' }])).success,
  ).toBe(false);
  expect(
    (
      await f.service.execute('height', [
        { ...op, change: { ...op.change, value: { ...op.change.value, property: 'height' } } },
      ])
    ).success,
  ).toBe(false);
  const { reviewed } = f.review(op);
  expect(reviewed).toBeDefined();
  f.write(home, other.replace('home-copy', 'about-copy'));
  expect((await f.service.execute('shared', [op], reviewed)).success).toBe(false);
  expect([f.read(styles), f.read('src/other.css')]).toEqual([css, css]);
});
