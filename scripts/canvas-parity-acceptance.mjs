import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';

const source = `import './fixture.css';
function h(tag, attributes, ...children) {
  const el = ['svg', 'rect'].includes(tag)
    ? document.createElementNS('http://www.w3.org/2000/svg', tag)
    : document.createElement(tag);
  for (const [name, value] of Object.entries(attributes || {})) {
    if (name === 'style') Object.assign(el.style, value);
    else el.setAttribute(name === 'className' ? 'class' : name, value);
  }
  el.append(...children);
  return el;
}
document.body.append(
  <main>
    <section><span>A</span><span>B</span></section>
    <p className="card">Canvas text</p>
    <p style={{ width: '140px', margin: '4px' }}>Inline target</p>
    <article style={{ minHeight: '80px' }} />
    <svg width="240" height="120" viewBox="0 0 240 120"><rect x="25" y="35" width="50" height="30" fill="teal" /></svg>
  </main>
);
`;
const css = `.card { width: 120px; }
section span { display: inline-block; padding: 8px; }
`;

// Compare the fixture tree, including sibling order, direct text, authored
// attributes, and computed styles. Editor instrumentation is outside this projection.
function snapshot(main) {
  const attributes = ['id', 'class', 'href', 'aria-label', 'x', 'y', 'width', 'height', 'fill'];
  const styles = [
    'display',
    'width',
    'height',
    'color',
    'backgroundColor',
    'marginLeft',
    'position',
  ];
  function elementState(element) {
    const computed = getComputedStyle(element);
    return {
      tag: element.localName,
      attributes: attributes.map((name) => [name, element.getAttribute(name)]),
      inline: element.style.cssText,
      computed: styles.map((name) => [name, computed[name]]),
      children: [...element.childNodes].flatMap((node) => {
        if (node.nodeType === Node.ELEMENT_NODE) return [elementState(node)];
        if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) return [node.textContent];
        return [];
      }),
    };
  }
  return elementState(main);
}

const directory = await mkdtemp(join(tmpdir(), 'tenaoshi-canvas-parity-'));
let vite, editor, browser;
try {
  const root = await realpath(directory);
  const read = (file = 'App.tsx') => readFile(join(root, file), 'utf8');
  await writeFile(join(root, 'App.tsx'), source);
  await writeFile(join(root, 'fixture.css'), css);
  await writeFile(
    join(root, 'index.html'),
    '<!doctype html><html><body><script type="module" src="/App.tsx"></script></body></html>',
  );
  vite = await createServer({
    root,
    configFile: false,
    esbuild: { jsxFactory: 'h' },
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } },
  });
  await vite.listen();
  const appUrl = 'http://127.0.0.1:' + vite.httpServer.address().port;
  editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await editor.start();

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(10000);
  await page.goto('http://127.0.0.1:' + editor.server.address().port);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const main = frame.locator('main');
  const selected = frame.locator('[data-tenaoshi-selected]');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

  async function select(target) {
    await target.click();
    await target.and(selected).waitFor();
    const sourceId = await target.getAttribute('data-source');
    assert.ok(sourceId, 'selected fixture element must map to source');
    await page.waitForFunction(
      (value) =>
        document.querySelector('.selection-source')?.getAttribute('title')?.startsWith(value),
      sourceId,
    );
    await page.locator('.selection-summary [data-cause="stale"]').waitFor({ state: 'detached' });
  }

  // Every JSX save reloads the preview, possibly in the middle of a read.
  const evaluate = (locator, read) =>
    pollPreview(
      () => locator.evaluate(read),
      () => true,
    );

  async function parity(label, saved, visible = async () => {}) {
    // Observe the edited frame before checking disk so a live-only effect is
    // represented in the comparison, even if a later Vite reload removes it.
    await visible();
    const live = await evaluate(main, snapshot);
    assert.equal(await pollPreview(saved, Boolean), true, label + ' must reach disk');
    const environment = await evaluate(main, () => ({
      viewport: { width: innerWidth, height: innerHeight },
      colorScheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'reduce'
        : 'no-preference',
      deviceScaleFactor: devicePixelRatio,
      locale: navigator.language,
    }));
    const fresh = await browser.newPage(environment);
    try {
      // Force a transform from the saved files even if the watcher is behind.
      vite.moduleGraph.invalidateAll();
      await fresh.goto(appUrl);
      const loaded = await fresh.locator('main').evaluate(snapshot);
      assert.deepEqual(loaded, live, label + ' differs on a fresh load');
      console.log('PASS: ' + label);
      return live;
    } finally {
      await fresh.close();
    }
  }

  const originalFiles = async () =>
    (await read()) === source && (await read('fixture.css')) === css;
  const baseline = await parity('initial fixture', originalFiles);
  async function undo(label) {
    await button('Undo').click();
    const restored = await parity('Undo ' + label, originalFiles, async () => {
      const matches = await pollPreview(
        async () => isDeepStrictEqual(await main.evaluate(snapshot), baseline),
        Boolean,
      );
      assert.equal(matches, true, 'Undo ' + label + ' must restore the preview');
    });
    assert.deepEqual(restored, baseline);
  }

  const card = frame.locator('.card');
  await select(card);
  await button('Resize from the right edge').press('Shift+ArrowRight');
  await parity(
    'class-backed width',
    async () => /\.card\s*\{[^}]*width:\s*130px/.test(await read('fixture.css')),
    async () => {
      assert.equal(
        await pollPreview(
          () => card.evaluate((el) => getComputedStyle(el).width),
          (v) => v === '130px',
        ),
        '130px',
      );
    },
  );
  await undo('class-backed width');

  const inline = frame.getByText('Inline target', { exact: true });
  await select(inline);
  await button('Move inline styles…').click();
  const migration = page.getByRole('dialog', { name: 'Move inline styles' });
  await migration.getByRole('checkbox', { name: 'margin: 4px', exact: true }).uncheck();
  await migration.getByRole('button', { name: 'Review changes', exact: true }).click();
  await migration.getByLabel('Diff for fixture.css', { exact: true }).waitFor();
  await migration.getByRole('button', { name: 'Apply migration', exact: true }).click();
  await parity(
    'inline width migrated to a generated class',
    async () => {
      const jsx = await read();
      const token = jsx.match(/className="(tenaoshi-layer-[a-f0-9]{12})"/)?.[1];
      return Boolean(
        token &&
        !jsx.includes("width: '140px'") &&
        (await read('fixture.css')).includes('.' + token),
      );
    },
    async () => {
      await inline
        .and(frame.locator('[class^="tenaoshi-layer-"]:not([style*="width:"])'))
        .waitFor();
      assert.equal(await evaluate(inline, (el) => getComputedStyle(el).width), '140px');
    },
  );
  await undo('inline migration');

  await card.dblclick();
  const editable = card.and(frame.locator('[contenteditable="plaintext-only"]'));
  await editable.fill('Edited canvas text');
  await editable.press('Enter');
  await parity(
    'text',
    async () => (await read()).includes('>Edited canvas text</p>'),
    async () => {
      await card.filter({ hasText: /^Edited canvas text$/ }).waitFor();
    },
  );
  await undo('text');

  await select(frame.locator('svg rect'));
  await button('Edit SVG shape').click();
  const geometry = page.getByRole('dialog', { name: 'SVG geometry' });
  const x = geometry.getByLabel('X', { exact: true }).first();
  await x.selectText();
  await x.pressSequentially('45');
  await geometry.getByRole('button', { name: 'Save shape', exact: true }).click();
  await parity(
    'SVG x attribute',
    async () => (await read()).includes('x="45"'),
    async () => {
      await frame.locator('rect[x="45"]').waitFor();
    },
  );
  await undo('SVG attribute');

  await select(frame.locator('article'));
  await button('Text').click();
  await button('Insert <span> inside <article>').click();
  await parity(
    'insert text layer',
    async () => /<article[^>]*>\s*<span[^>]*>New text/.test(await read()),
    async () => {
      await frame
        .locator('article > span')
        .filter({ hasText: /^New text$/ })
        .waitFor();
    },
  );
  await undo('insert');

  const a = frame.getByText('A', { exact: true });
  const b = frame.getByText('B', { exact: true });
  await select(b);
  await page.locator('.layer-select[data-primary="true"]').press('Alt+ArrowUp');
  await parity(
    'move sibling',
    async () => /<span>B<\/span>\s*<span>A<\/span>/.test(await read()),
    async () => {
      await frame.locator('section > span:first-child').and(b).waitFor();
    },
  );
  await undo('move');

  await select(a);
  await b.click({ modifiers: ['Shift'] });
  await page.getByText('2 layers selected').waitFor();
  await page.keyboard.press(mod + '+g');
  await parity(
    'group siblings',
    async () => /<section>\s*<div>\s*<span>A<\/span>\s*<span>B<\/span>/.test(await read()),
    async () => {
      await frame.locator('section > div > span + span').and(b).waitFor();
    },
  );
  await undo('group');

  await select(a);
  await page.keyboard.press('Delete');
  await parity(
    'delete layer',
    async () => !(await read()).includes('>A</span>'),
    async () => {
      await a.waitFor({ state: 'detached' });
    },
  );
  await undo('delete');
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await editor?.stop();
    } finally {
      try {
        await vite?.close();
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  }
}
