// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { pollPreview } from './acceptance-poll.mjs';
// Real-browser check of the editor hosted by the Vite dev server: the editor and the app have
// different origins, edits still work, and app scripts cannot reach the editor. Run after vp run build.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { chooseMenuItem, inToolbarMenu } from './acceptance-menus.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const requireRepo = createRequire(path.join(repo, 'package.json'));
const { chromium } = requireRepo('playwright');
const { createServer } = await import(pathToFileURL(requireRepo.resolve('vite')));
const { tenaoshiSourceStamping } = await import(
  pathToFileURL(path.join(repo, 'dist/vite-plugin.js'))
);

const project = fs.realpathSync.native(
  fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-hosted-check-')),
);
fs.writeFileSync(
  path.join(project, 'index.html'),
  '<html><head></head><body><script type="module" src="/App.tsx"></script></body></html>',
);
fs.writeFileSync(
  path.join(project, 'App.tsx'),
  `import './responsive.css';
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === 'style') Object.assign(el.style, value);
    else el.setAttribute(key === 'className' ? 'class' : key, value);
  }
  el.append(...children.flat().filter(child => child !== false && child !== null)); return el;
}
document.body.append(<button style={{ width: '160px', height: '60px' }}>Hosted button</button>);
document.body.append(<span>Hosted note</span>);
document.body.append(<ol>{['First hosted item', 'Second hosted item', 'Third hosted item'].map(label => <li>{label}</li>)}</ol>);
document.body.append(<button className="responsive">Responsive button</button>);
document.body.append(<button className="shared-width mobile-height">Split dimensions</button>);
document.body.append(<button className="conflict-a conflict-b">Overlapping rules</button>);
document.body.append(<div className="size-parent"><button className="size-modes">Responsive size modes</button></div>);
document.body.append(<button className="inline-conflict" style={{ width: '140px', height: '30px', margin: '4px' }}>Inline priority</button>);
document.body.append(<button className="media-only" style={{ width: '160px' }}>Media-only base</button>);
document.body.append(<button style={{ height: '44px', padding: '8px' }}>No class base</button>);
document.body.append(<section>Image canvas</section>);
const fallback=<img src="/@brand/logo@2x.png" alt="Picture fallback" width="32" height="32" />;
document.body.append(<picture><source srcset="/cat%20one.png" />{fallback}</picture>);
document.body.append(<textarea defaultValue="note"/>);
document.body.append(<div className="arrange-demo"><button className="alpha">Align A</button><button className="beta">Align B</button><button className="gamma">Align C</button></div>);
document.body.append(<button className="anchor" style={{opacity: Number('1')}}>Dynamic anchor</button>);
document.body.append(<button className="offset-peer">Offset peer</button>);
globalThis.h = h;
import('./Panel.tsx');
`,
);
fs.writeFileSync(
  path.join(project, 'responsive.css'),
  `
.anchor { display: block; }
.offset-peer { display: block; margin-left: 30px; }
.arrange-demo { display: flex; align-items: start; }
.alpha { width: 80px; }
.beta { width: 80px; margin-top: 20px; }
.gamma { width: 80px; margin-left: 40px; margin-top: 10px; }
.responsive { width: 220px; height: 48px; }
.shared-width { width: 220px; }
.inline-conflict { width: 120px; }
.size-parent { color: rgb(16, 32, 48); }
.size-modes { width: fit-content; height: 48px; font-size: 19px; color: rgb(8, 10, 12); }
@media (max-width: 780px) {
  .responsive { width: 160px; }
  .shared-width { width: 160px; }
  .size-modes { margin-left: 12px; color: inherit; }
}
@media (width <= 600px) {
  .responsive { width: 120px; height: 36px; }
  .mobile-height { height: 42px; }
  .size-modes { margin-left: 18px; }
  .inline-conflict { width: 100px; height: 40px !important; margin-left: 10px; }
  .media-only { width: 80px; }
  .conflict-a { width: 90px; }
  .conflict-b { width: 100px; }
}
@media (min-width: 1200px), (orientation: portrait) {
  .responsive { color: red; }
}
`,
);
// A second file that is never selected: drawing into it needs a digest the editor has not loaded.
fs.writeFileSync(
  path.join(project, 'Panel.tsx'),
  `document.body.append(<main style={{ position: 'relative', width: '600px', height: '300px', marginTop: '40px' }}><input /></main>);
`,
);
fs.writeFileSync(
  path.join(project, 'tenaoshi.config.json'),
  JSON.stringify({ defaultViewport: { width: 800, height: 600 } }),
);
fs.mkdirSync(path.join(project, 'public', '@brand'), { recursive: true });
for (const name of ['cat one.png', '@brand/logo@2x.png']) {
  fs.writeFileSync(
    path.join(project, 'public', name),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  );
}
const read = (file = 'App.tsx') => fs.readFileSync(path.join(project, file), 'utf8');
async function waitForSource(predicate, what, file) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (predicate(read(file))) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Timed out waiting for: ' + what);
}

let vite, browser;
try {
  vite = await createServer({
    root: project,
    cacheDir: '.vite',
    configFile: false,
    logLevel: 'silent',
    esbuild: { jsxFactory: 'h' },
    plugins: [tenaoshiSourceStamping()],
    server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } },
  });
  await vite.listen();
  const port = vite.httpServer.address().port;
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // Opened by name, the editor moves to the loopback IP; the preview stays on "localhost".
  const preview = page.locator('iframe[title="App preview"]');
  for (let attempt = 0; attempt < 20; attempt++) {
    await page.goto(`http://localhost:${port}/__tenaoshi/`);
    if (page.url().includes('/__tenaoshi/') && (await preview.count())) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.equal(new URL(page.url()).origin, `http://127.0.0.1:${port}`);
  await page.locator('.connection-label[data-state="ready"]').waitFor();
  const frame = page.frameLocator('iframe[title="App preview"]');
  await frame.locator('main').waitFor();
  assert.equal(
    new URL(await preview.getAttribute('src'), page.url()).origin,
    `http://localhost:${port}`,
  );
  assert.equal(
    await preview.evaluate((element) => {
      try {
        return !!element.contentDocument;
      } catch {
        return false;
      }
    }),
    false,
    'the editor must not be able to read the preview document either: the origins differ',
  );
  console.log('PASS: editor on 127.0.0.1, preview on localhost');

  // Drawing asks the page for the container through the bridge.
  await page.keyboard.press('r');
  await page.getByLabel('Place rectangle on canvas', { exact: true }).waitFor();
  const box = await frame.locator('main').boundingBox();
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 120, { steps: 6 });
  await page
    .getByText(/^Canvas parent · (?!Finding canvas parent|No unique canvas parent)/)
    .waitFor();
  await page.mouse.up();
  await waitForSource(
    (code) => (code.match(/<div/g) || []).length >= 1,
    'drawn rectangle',
    'Panel.tsx',
  );
  console.log('PASS: draw a shape through the bridge query, into a file that was never selected');
  // The preview reloads for the changed file; the next step runs a script in it.
  await frame.locator('main div').waitFor();

  // A script in the app cannot reach the editor or its token.
  const appFrame = page.frames().find((item) => item.url().startsWith(`http://localhost:${port}/`));
  const attack = await appFrame.evaluate(async (port) => {
    const result = {};
    try {
      result.parentDocument = !!window.parent.document;
    } catch {
      result.parentDocument = false;
    }
    const body = async (url) => {
      try {
        return await (await fetch(url)).text();
      } catch {
        return null;
      }
    };
    result.ownOrigin = await body('/__tenaoshi/');
    result.editorOrigin = await body(`http://127.0.0.1:${port}/__tenaoshi/`);
    const socket = (url) =>
      new Promise((resolve) => {
        const ws = new WebSocket(url);
        ws.onopen = () => resolve('open');
        ws.onerror = () => resolve('refused');
        ws.onclose = () => resolve('refused');
      });
    result.socketEditorHost = await socket(`ws://127.0.0.1:${port}/__tenaoshi/ws`);
    result.socketAppHost = await socket(`ws://localhost:${port}/__tenaoshi/ws`);
    return result;
  }, port);
  assert.deepEqual(attack, {
    parentDocument: false,
    ownOrigin: null,
    editorOrigin: null,
    socketEditorHost: 'refused',
    socketAppHost: 'refused',
  });
  console.log(
    'PASS: app scripts cannot read the editor page, fetch the token, or open the editor socket',
  );

  await page.goto(`http://localhost:${port}/__tenaoshi/`);
  await page.locator('.connection-label[data-state="ready"]').waitFor();
  assert.equal(new URL(page.url()).origin, `http://127.0.0.1:${port}`);
  const reactPreview = page.locator('iframe[title="App preview"]');
  assert.equal(new URL(await reactPreview.getAttribute('src')).origin, `http://localhost:${port}`);
  const reactItems = page.frameLocator('iframe[title="App preview"]').locator('ol > li');
  const second = page.getByRole('button', { name: 'Second hosted item', exact: true });
  const third = page.getByRole('button', { name: 'Third hosted item', exact: true });
  await reactItems.nth(1).hover();
  await second.locator('..').and(page.locator('[data-hovered="true"]')).waitFor();
  await reactItems.nth(1).click();
  await page
    .getByRole('button', { name: 'Second hosted item', exact: true, pressed: true })
    .waitFor();
  // Wait for source inspection to finish before checking the rendered layer count.
  await page
    .locator('.selection-summary')
    .getByText('This source can render multiple rows.', { exact: false })
    .waitFor();
  await page.getByText('3 layers share this source.', { exact: false }).waitFor();
  await third.click();
  await reactItems.nth(2).and(page.locator('[data-tenaoshi-selected]')).waitFor();
  assert.equal(await reactItems.nth(1).getAttribute('data-tenaoshi-selected'), null);
  console.log(
    'PASS: React editor hosted redirect, separate preview origin, and independent repeated layers',
  );

  const workbenchFrame = page.frameLocator('iframe[title="App preview"]');
  const arrangePanel = page.getByRole('region', { name: 'Arrange selected layers' });
  const originalLayout = read(),
    originalSheet = read('responsive.css');
  const demo = workbenchFrame.locator('.arrange-demo');
  const arrangeUndo = page.getByRole('button', { name: 'Undo', exact: true });
  const anchor = workbenchFrame.locator('.anchor');
  const peer = workbenchFrame.locator('.offset-peer');
  await page.getByRole('button', { name: 'Dynamic anchor', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Offset peer', exact: true }).press('Shift+Enter');
  const alignLeft = arrangePanel.getByRole('button', { name: 'Align left', exact: true });
  for (const name of ['Duplicate 2', 'Delete 2']) {
    await arrangePanel.getByRole('button', { name, disabled: true }).waitFor();
  }
  await anchor.evaluate((el) => (el.style.visibility = 'hidden'));
  await alignLeft.click();
  await arrangePanel.getByRole('alert').filter({ hasText: 'visible block siblings' }).waitFor();
  assert.equal(read('responsive.css'), originalSheet);
  await anchor.evaluate((el) => el.style.removeProperty('visibility'));
  await alignLeft.click();
  await waitForSource(
    (css) => css.includes('translate: -30px 0px'),
    'align against dynamic root anchor',
    'responsive.css',
  );
  assert.equal(read(), originalLayout);
  const left = (el) => el.getBoundingClientRect().left;
  const anchorLeft = await anchor.evaluate(left);
  assert.equal(
    await pollPreview(
      () => peer.evaluate(left),
      (v) => v === anchorLeft,
    ),
    anchorLeft,
  );
  await arrangeUndo.click();
  await waitForSource((css) => css === originalSheet, 'undo root alignment', 'responsive.css');
  console.log(
    'PASS: hidden anchors are refused and stationary dynamic root siblings need no style edit',
  );
  async function selectDemo() {
    for (const [index, name] of ['Align A', 'Align B', 'Align C'].entries()) {
      const layer = page.getByRole('button', { name, exact: true });
      await layer.press(index ? 'Shift+Enter' : 'Enter');
      await page.getByRole('button', { name, exact: true, pressed: true }).waitFor();
    }
    await page.getByText('3 layers selected', { exact: true }).waitFor();
  }
  for (const [label, axis, expected] of [
    ['Align top', 'top', [0, 0, 0]],
    ['Distribute horizontal gaps', 'left', [0, 100, 200]],
  ]) {
    await selectDemo();
    await arrangePanel.getByRole('button', { name: label, exact: true }).click();
    await waitForSource((css) => css !== originalSheet, label, 'responsive.css');
    const coordinates = () =>
      demo.evaluate(
        (node, axis) =>
          Array.from(
            node.children,
            (child) => child.getBoundingClientRect()[axis] - node.getBoundingClientRect()[axis],
          ),
        axis,
      );
    assert.deepEqual(
      await pollPreview(
        coordinates,
        (values) => JSON.stringify(values) === JSON.stringify(expected),
      ),
      expected,
    );
    await arrangeUndo.click();
    await waitForSource(
      (code) => code === originalLayout && read('responsive.css') === originalSheet,
      'Undo ' + label,
    );
  }
  for (const [label, count] of [
    ['Duplicate 3', 6],
    ['Delete 3', 0],
  ]) {
    await selectDemo();
    await arrangePanel.getByRole('button', { name: label, disabled: false }).click();
    await waitForSource((code) => (code.match(/Align [ABC]/g) || []).length === count, label);
    const childCount = () => demo.locator('button').count();
    assert.equal(await pollPreview(childCount, (n) => n === count), count);
    await arrangeUndo.click();
    await waitForSource((code) => code === originalLayout, 'Undo ' + label);
    assert.equal(await pollPreview(childCount, (n) => n === 3), 3);
    await page.reload();
    await page.locator('.connection-label[data-state="ready"]').waitFor();
    await demo.locator('button').nth(2).waitFor();
  }
  console.log('PASS: align, distribute, duplicate and delete selected siblings with one Undo each');
  const workbenchButton = workbenchFrame.getByRole('button', {
    name: 'Hosted button',
    exact: true,
  });
  await workbenchButton.click();
  await workbenchButton
    .and(workbenchFrame.locator('[data-tenaoshi-workbench-draggable]'))
    .waitFor();
  const dragBox = await workbenchButton.boundingBox();
  const beforeMove = read();
  assert.ok(dragBox);
  await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(dragBox.x + dragBox.width / 2 + 44, dragBox.y + dragBox.height / 2, {
    steps: 6,
  });
  await workbenchButton.and(workbenchFrame.locator('[style*="translate:"]')).waitFor();
  assert.equal(read(), beforeMove);
  await page.mouse.up();
  // The drag adds a class to App.tsx. Its reload can discard a click in the old preview
  // even after the translation has reached disk.
  await waitForSource(
    (code) => code !== beforeMove && read('responsive.css').includes('translate:'),
    'workbench body drag',
  );
  const movedRevision = createHash('sha256').update(read()).digest('hex');
  console.log(
    'PASS: React workbench drags the selected element across origins through the hosted bridge',
  );

  const responsiveButton = workbenchFrame.getByRole('button', {
    name: 'Responsive button',
    exact: true,
  });
  const source = page.getByRole('combobox', { name: 'Edit styles in' });
  const viewport = page.getByRole('combobox', { name: 'Viewport', exact: true });
  const east = page.getByRole('button', { name: 'Resize from the right edge' });
  const moved = page.getByRole('button', { name: 'Move layer', exact: true });
  const appBefore = read();
  const cssBefore = read('responsive.css');
  const dimensions = (element) => [
    getComputedStyle(element).width,
    getComputedStyle(element).height,
  ];
  const expectTarget = (label) => source.filter({ hasText: label }).waitFor();
  async function setViewport(label) {
    await viewport.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  }
  await responsiveButton
    .and(workbenchFrame.locator(`[data-source-revision="${movedRevision}"]`))
    .click();
  await expectTarget('Auto · .responsive · Base');
  assert.deepEqual(await responsiveButton.evaluate(dimensions), ['220px', '48px']);
  await setViewport('Tablet');
  await expectTarget('Auto · .responsive · (max-width: 780px)');
  assert.deepEqual(await responsiveButton.evaluate(dimensions), ['160px', '48px']);
  await setViewport('Custom');
  const width = page.getByRole('textbox', { name: 'Viewport width', exact: true });
  await width.fill('600');
  await width.press('Enter');
  await expectTarget('Auto · .responsive · (width <= 600px)');
  await width.fill('601');
  await width.press('Enter');
  await expectTarget('Auto · .responsive · (max-width: 780px)');
  await setViewport('Mobile');
  await expectTarget('Auto · .responsive · (width <= 600px)');
  assert.deepEqual(await responsiveButton.evaluate(dimensions), ['120px', '36px']);

  await east.and(page.locator(':enabled')).waitFor();
  const handle = await east.boundingBox();
  const zoom = await reactPreview.evaluate(
    (element) => element.getBoundingClientRect().width / element.offsetWidth,
  );
  const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 30 * zoom, start.y, { steps: 6 });
  await page.mouse.up();
  await waitForSource(
    (css) => css.includes('.responsive { width: 150px; height: 36px; }'),
    'canvas resize in the mobile rule',
    'responsive.css',
  );
  const compare = page.getByRole('button', { name: 'Compare viewports', exact: true });
  await compare.click();
  const mirror = (label) =>
    page.frameLocator('iframe[title="' + label + ' comparison"]').locator('.responsive');
  assert.deepEqual(await mirror('Desktop').evaluate(dimensions), ['220px', '48px']);
  assert.deepEqual(await mirror('Tablet').evaluate(dimensions), ['160px', '48px']);
  // History-only transitions do not trigger a DOM-tree refresh.
  const initialRoute = await responsiveButton.evaluate(() => location.href);
  for (const [method, route] of [
    ['pushState', '?details=1'],
    ['back', initialRoute],
    ['forward', '?details=1'],
    ['replaceState', '?details=2#summary'],
    ['replaceState', initialRoute],
  ]) {
    await responsiveButton.evaluate(
      (_, [method, route]) => {
        if (method === 'back' || method === 'forward') history[method]();
        else history[method](history.state, '', route);
      },
      [method, route],
    );
    const expected = new URL(route, initialRoute).href;
    const appFrame = await (await reactPreview.elementHandle()).contentFrame();
    await appFrame.waitForURL(expected, { timeout: 5000 });
    await page.waitForFunction(
      (url) => {
        const boards = document.querySelectorAll('.comparison-board iframe');
        return boards.length === 2 && Array.from(boards).every((frame) => frame.src === url);
      },
      expected,
      { timeout: 5000 },
    );
    if (route === '?details=2#summary') {
      const context = page.context();
      const count = context.pages().length;
      const canvasScroll = await responsiveButton.evaluate(() => scrollY);
      const selected = responsiveButton.and(workbenchFrame.locator('[data-tenaoshi-selected]'));
      await selected.waitFor();
      const opened = context.waitForEvent('page');
      await page.getByRole('button', { name: 'Open Live Preview' }).click();
      await page.getByRole('button', { name: 'Open in new tab' }).click();
      const live = await opened;
      try {
        await live.waitForURL(expected);
        const button = live.locator('.responsive');
        await button.waitFor();
        assert.equal(
          await live.evaluate(
            () => window.opener === null && !window.__tenaoshi_initialized__ && !document.referrer,
          ),
          true,
        );
        await button.evaluate((el) => {
          el.onclick = () => history.pushState({}, '', '?other');
          document.body.style.minHeight = '300vh';
          el.animate([{ opacity: 1 }, { opacity: 0.5 }], { duration: 500, iterations: Infinity });
        });
        await button.click();
        await live.waitForURL(new URL('?other', initialRoute).href);
        await live.evaluate(() => scrollTo(0, 400));
        await live.waitForFunction(
          () => scrollY > 0 && document.getAnimations().some((a) => a.playState === 'running'),
        );
        assert.equal(await responsiveButton.evaluate(() => scrollY), canvasScroll);
        assert.equal(appFrame.url(), expected);
        await selected.waitFor();
        await live.reload();
        await button.waitFor();
        assert.equal(await live.locator('[data-tenaoshi-selected]').count(), 0);
      } finally {
        await live.close();
      }
      assert.equal(context.pages().length, count);
      await selected.waitFor();
      await expectTarget('Auto · .responsive · (width <= 600px)');
      assert.equal(appFrame.url(), expected);
      console.log('PASS: Live Preview isolates navigation, animation, scroll, reload and close');
    }
    for (const label of ['Desktop', 'Tablet']) {
      const frame = await (
        await page.locator('iframe[title="' + label + ' comparison"]').elementHandle()
      ).contentFrame();
      await frame.waitForURL(expected, { timeout: 5000 });
    }
  }
  console.log(
    'PASS: comparison frames follow pushState, single Back and Forward, and replaceState',
  );
  await mirror('Tablet').evaluate((el) =>
    el.ownerDocument.defaultView.parent.postMessage(
      { type: 'tenaoshi:dom-tree', tree: [], rendered: true },
      '*',
    ),
  );
  await page.getByRole('button', { name: 'Edit Desktop artboard' }).click();
  await expectTarget('Auto · .responsive · Base');
  await page.getByRole('button', { name: 'Edit Tablet artboard' }).press('Enter');
  await expectTarget('Auto · .responsive · (max-width: 780px)');
  await page.getByRole('button', { name: 'Edit Mobile artboard' }).click();
  await expectTarget('Auto · .responsive · (width <= 600px)');
  assert.equal(await reactPreview.evaluate((el) => el.offsetWidth), 390);
  const height = page.getByRole('textbox', { name: 'Height', exact: true });
  await height.and(page.locator(':enabled')).fill('42');
  await height.press('Enter');
  await waitForSource(
    (css) => css.includes('.responsive { width: 150px; height: 42px; }'),
    'Properties writes to the same rule',
    'responsive.css',
  );
  assert.deepEqual(await mirror('Desktop').evaluate(dimensions), ['220px', '48px']);
  assert.deepEqual(await mirror('Tablet').evaluate(dimensions), ['160px', '48px']);
  await page.getByRole('button', { name: 'Edit Desktop artboard' }).click();
  await expectTarget('Auto · .responsive · Base');
  assert.deepEqual(await mirror('Mobile').evaluate(dimensions), ['150px', '42px']);
  await page.getByRole('button', { name: 'Edit Mobile artboard' }).click();
  await compare.click();
  await expectTarget('Auto · .responsive · (width <= 600px)');
  assert.equal(await page.locator('.comparison-board').count(), 0);
  console.log('PASS: compare viewports, switch active widths, scope edits and return to one board');
  await moved.and(page.locator(':enabled')).press('Shift+ArrowRight');
  await waitForSource(
    (css) => /width: 150px; height: 42px; translate: 10px/.test(css),
    'canvas movement in the mobile rule',
    'responsive.css',
  );
  assert.equal(read(), appBefore);
  assert.match(read('responsive.css'), /\.responsive \{ width: 220px; height: 48px; \}/);
  assert.match(read('responsive.css'), /\.responsive \{ width: 160px; \}/);
  await setViewport('Desktop');
  await expectTarget('Auto · .responsive · Base');
  assert.deepEqual(await responsiveButton.evaluate(dimensions), ['220px', '48px']);
  await setViewport('Mobile');
  await expectTarget('Auto · .responsive · (width <= 600px)');
  assert.deepEqual(await responsiveButton.evaluate(dimensions), ['150px', '42px']);
  console.log(
    'PASS: viewport scopes Properties, pointer resize and keyboard movement to the same CSS rule',
  );

  const beforeDraft = read('responsive.css');
  const mode = page.getByLabel('Writeback mode');
  await mode.selectOption('staged');
  await east.and(page.locator(':enabled')).press('Shift+ArrowRight');
  assert.equal(read('responsive.css'), beforeDraft);
  await setViewport('Desktop');
  await expectTarget('Auto · .responsive · Base');
  await page.getByRole('button', { name: 'Review changes' }).click();
  const diff = page.getByRole('dialog', { name: 'Source changes' });
  await diff
    .getByText(/width: 160px; height: 42px;/)
    .first()
    .waitFor();
  await diff.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await waitForSource(
    (css) => /width: 160px; height: 42px;/.test(css),
    'staged mobile resize',
    'responsive.css',
  );
  await diff.waitFor({ state: 'hidden' });
  assert.equal(
    read('responsive.css'),
    beforeDraft.replace('150px; height: 42px;', '160px; height: 42px;'),
  );
  assert.deepEqual(await responsiveButton.evaluate(dimensions), ['220px', '48px']);
  await setViewport('Mobile');
  await expectTarget('Auto · .responsive · (width <= 600px)');
  assert.deepEqual(
    await pollPreview(
      () => responsiveButton.evaluate(dimensions),
      ([width]) => width === '160px',
    ),
    ['160px', '42px'],
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForSource(
    (css) => css === beforeDraft,
    'Undo restores only the last CSS edit',
    'responsive.css',
  );
  assert.deepEqual(
    await pollPreview(
      () => responsiveButton.evaluate(dimensions),
      ([width]) => width === '150px',
    ),
    ['150px', '42px'],
  );
  await mode.selectOption('instant');
  console.log('PASS: staged canvas resize persists the scoped CSS and undoes it as one change');

  await setViewport('Mobile');
  await responsiveButton.click();
  await expectTarget('Auto · .responsive · (width <= 600px)');
  const details = page.locator('.property-details');
  await details.locator('> summary').click();
  // Properties follows the last focused field (Height) across viewport changes.
  await details.getByRole('combobox', { name: 'Inspect property' }).click();
  await page.getByRole('option', { name: 'width', exact: true }).click();
  await details.getByText('220px', { exact: true }).waitFor();
  await details.locator('dt:has-text("Override") + dd').filter({ hasText: '150px' }).waitFor();
  const removeWidth = details.getByRole('button', { name: 'Remove width override' });
  // The mobile rule also applies to the named phone presets.
  const sharedWidth = details.getByRole('button', { name: 'Remove shared width override…' });
  const removal = page.getByRole('alertdialog');
  await sharedWidth.click();
  assert.match(await removal.innerText(), /Mobile .*iPhone 14 .*Pixel 7/);
  // Neither canvas nor editing shortcuts reach the page behind the question.
  const hand = page.getByRole('button', { name: 'Hand tool', exact: true, includeHidden: true });
  const handBefore = await hand.getAttribute('aria-pressed');
  await page.keyboard.press('h');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await hand.getAttribute('aria-pressed'), handBefore);
  await page.keyboard.press('Escape');
  await removal.waitFor({ state: 'detached' });
  assert.equal(read('responsive.css'), beforeDraft);
  await sharedWidth.click();
  await removal.getByRole('button', { name: 'Remove', exact: true }).click();
  await waitForSource(
    (css) => css === beforeDraft.replace('width: 150px; height: 42px;', 'height: 42px;'),
    'remove only the mobile width',
    'responsive.css',
  );
  await sharedWidth.waitFor({ state: 'hidden' });
  await expectTarget('Auto · .responsive · (width <= 600px)');
  if (!(await details.evaluate((el) => el.open))) await details.locator('> summary').click();
  await details.getByText('Not set', { exact: true }).waitFor();
  await details
    .locator('dt:has-text("Save to") + dd')
    .filter({ hasText: '(width <= 600px)' })
    .waitFor();
  await details
    .locator('dt:has-text("Source") + dd')
    .filter({ hasText: '(max-width: 780px)' })
    .waitFor();
  assert.equal(await removeWidth.count(), 0);
  assert.equal(await sharedWidth.count(), 0);
  await page.reload();
  await page.locator('.connection-label[data-state="ready"]').waitFor();
  await setViewport('Mobile');
  await responsiveButton.click();
  await expectTarget('Auto · .responsive · (width <= 600px)');
  assert.deepEqual(await responsiveButton.evaluate(dimensions), ['160px', '42px']);
  await setViewport('Tablet');
  await expectTarget('Auto · .responsive · (max-width: 780px)');
  assert.deepEqual(await responsiveButton.evaluate(dimensions), ['160px', '48px']);
  await setViewport('Desktop');
  await expectTarget('Auto · .responsive · Base');
  assert.deepEqual(await responsiveButton.evaluate(dimensions), ['220px', '48px']);
  assert.equal(await removeWidth.count(), 0);
  console.log('PASS: removing Mobile width preserves Tablet and Base through reload');
  await setViewport('Mobile');
  const split = workbenchFrame.getByRole('button', { name: 'Split dimensions', exact: true });
  await split.click();
  await details.locator('> summary').click();
  await details.getByText(/Shared rule for Tablet .*Mobile/).waitFor();
  assert.equal(await removeWidth.count(), 0);
  const beforeCorner = read('responsive.css');
  await sharedWidth.click();
  assert.match(await removal.innerText(), /Tablet .*Mobile/);
  await removal.getByRole('button', { name: 'Cancel' }).click();
  await removal.waitFor({ state: 'detached' });
  assert.equal(read('responsive.css'), beforeCorner);
  const corner = page.getByRole('button', {
    name: 'Resize from the bottom-right edge',
    disabled: false,
  });
  await corner.waitFor();
  const cornerBox = await corner.boundingBox();
  const scale = await reactPreview.evaluate(
    (el) => el.getBoundingClientRect().width / el.offsetWidth,
  );
  const x = cornerBox.x + cornerBox.width / 2;
  const y = cornerBox.y + cornerBox.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20 * scale, y + 10 * scale, { steps: 6 });
  await page.mouse.up();
  await waitForSource(
    (css) =>
      css ===
      beforeCorner
        .replace('.shared-width { width: 160px; }', '.shared-width { width: 180px; }')
        .replace('.mobile-height { height: 42px; }', '.mobile-height { height: 52px; }'),
    'corner resize routes each axis to its own rule',
    'responsive.css',
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForSource(
    (css) => css === beforeCorner,
    'one Undo restores both dimensions',
    'responsive.css',
  );
  console.log('PASS: shared removal needs confirmation and split-axis resizing undoes atomically');
  await workbenchFrame.getByRole('button', { name: 'Overlapping rules', exact: true }).click();
  await expectTarget('Auto · New class in responsive.css');
  await source.click();
  await page
    .getByRole('option', { name: '.conflict-b · (width <= 600px) · responsive.css' })
    .click();
  await east.and(page.locator(':enabled')).press('Shift+ArrowRight');
  await waitForSource(
    (css) => css.includes('.conflict-b { width: 110px; }'),
    'explicit choice for overlapping rules',
    'responsive.css',
  );
  await setViewport('Desktop');
  await expectTarget('.conflict-b · (width <= 600px)');
  assert.ok(!read('responsive.css').includes('.conflict-a { width: 110px; }'));
  assert.equal(read(), appBefore);
  assert.ok(read('responsive.css').includes('@media (min-width: 1200px), (orientation: portrait)'));
  assert.notEqual(read('responsive.css'), cssBefore);
  console.log('PASS: an explicit choice among competing selectors stays selected on resize');

  const sizeButton = page.getByRole('complementary', { name: 'Layers panel' }).getByRole('button', {
    name: 'Responsive size modes',
    exact: true,
  });
  const widthMode = page.getByRole('combobox', { name: 'Width mode', exact: true });
  const heightMode = page.getByRole('combobox', { name: 'Height mode', exact: true });
  const properties = page.getByRole('complementary', { name: 'Properties panel' });
  async function expectValue(label, value) {
    await properties
      .getByRole('textbox', { name: label, exact: true })
      .and(page.locator(`input[value="${value}"]`))
      .waitFor();
  }
  await sizeButton.click();
  await expectTarget('Auto · .size-modes · Base');
  await widthMode.filter({ hasText: 'Hug' }).waitFor();
  await expectValue('Text color', 'rgb(8, 10, 12)');
  for (const [preset, rule, margin] of [
    ['Tablet', '(max-width: 780px)', '12px'],
    ['Mobile', '(width <= 600px)', '18px'],
  ]) {
    await setViewport(preset);
    await expectTarget(`Auto · .size-modes · ${rule}`);
    await widthMode.filter({ hasText: 'Hug' }).waitFor();
    await heightMode.filter({ hasText: 'Fixed' }).waitFor();
    await expectValue('Width', 'fit-content');
    await expectValue('Height', '48px');
    await expectValue('Font size', '19px');
    await expectValue('Text color', 'rgb(16, 32, 48)');
    await expectValue('Left margin', margin);
  }
  const beforeSizeMode = read('responsive.css');
  await widthMode.click();
  await page.getByRole('option', { name: 'Fill', exact: true }).click();
  await waitForSource(
    (css) => /\.size-modes \{ margin-left: 18px; width: (stretch|100%); \}/.test(css),
    'Mobile Fill in the matching CSS rule',
    'responsive.css',
  );
  await widthMode.filter({ hasText: 'Fill' }).waitFor();
  const mobileRule = '@media (width <= 600px)';
  assert.equal(read('responsive.css').split(mobileRule)[0], beforeSizeMode.split(mobileRule)[0]);
  assert.equal(read(), appBefore);
  await setViewport('Desktop');
  await expectTarget('Auto · .size-modes · Base');
  await widthMode.filter({ hasText: 'Hug' }).waitFor();
  console.log(
    'PASS: Properties shows inherited values and the same sizing controls at every width',
  );

  await setViewport('Mobile');
  const conflict = workbenchFrame.getByRole('button', { name: 'Inline priority', exact: true });
  await conflict.click();
  await expectTarget('Auto · .inline-conflict · (width <= 600px)');
  await expectValue('Width', '140px');
  await expectValue('Left margin', '4px');
  await expectValue('Height', '40px');
  const beforeConflict = read('responsive.css');
  const beforeConflictInline = read();
  const panelWidth = properties.getByRole('textbox', { name: 'Width', exact: true });
  const margin = properties.getByRole('textbox', { name: 'Left margin', exact: true });
  const conflictFrame = await (await conflict.elementHandle()).ownerFrame();
  await panelWidth.fill('150');
  await panelWidth.press('Enter');
  await waitForSource(
    (css) => /\.inline-conflict\s*\{[^}]*width: 150px/.test(css),
    'Auto moves inline width into CSS',
    'responsive.css',
  );
  await conflictFrame.waitForFunction(() => {
    const element = document.querySelector('.inline-conflict');
    return element && getComputedStyle(element).width === '150px';
  });
  assert.doesNotMatch(read(), /width: '140px'/);
  const widthOnly = read();
  const widthOnlyCss = read('responsive.css');
  await margin.fill('20');
  await margin.press('Enter');
  await waitForSource(
    (css) => {
      const [base, mobile] = css.split('@media (width <= 600px)');
      return (
        /\.inline-conflict\s*\{[^}]*width: 140px[^}]*margin: 4px/.test(base) &&
        /\.inline-conflict\s*\{[^}]*width: 150px[^}]*margin-left: 20px/.test(mobile)
      );
    },
    'Auto preserves inline width and margin in Base and writes only overrides in Mobile',
    'responsive.css',
  );
  await conflictFrame.waitForFunction(() => {
    const element = document.querySelector('.inline-conflict');
    if (!element) return false;
    const style = getComputedStyle(element);
    return (
      [style.marginTop, style.marginRight, style.marginBottom, style.marginLeft].join(' ') ===
      '4px 4px 4px 20px'
    );
  });
  await setViewport('Desktop');
  await conflictFrame.waitForFunction(() => {
    const style = getComputedStyle(document.querySelector('.inline-conflict'));
    return style.width === '140px' && style.marginLeft === '4px';
  });
  await setViewport('Mobile');
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  await waitForSource(
    (code) => code === widthOnly && read('responsive.css') === widthOnlyCss,
    'undo the inline margin migration',
  );
  // The file writes can finish before Vite reloads the iframe. Observe the
  // intermediate JSX and Mobile CSS together before starting the next Undo.
  await conflictFrame.waitForFunction(() => {
    const element = document.querySelector('.inline-conflict');
    if (!element || element.style.margin !== '4px' || element.style.width) return false;
    const style = getComputedStyle(element);
    return style.marginLeft === '4px' && style.width === '150px';
  });
  await undo.click();
  await waitForSource(
    (code) => code === beforeConflictInline && read('responsive.css') === beforeConflict,
    'undo the inline width migration',
  );
  await conflictFrame.waitForFunction(() => {
    const element = document.querySelector('.inline-conflict');
    return element?.style.width === '140px' && getComputedStyle(element).width === '140px';
  });
  await conflict.click();
  await expectValue('Width', '140px');
  await expectValue('Left margin', '4px');

  await source.click();
  await page
    .getByRole('option', {
      name: '.inline-conflict · (width <= 600px) · responsive.css',
      exact: true,
    })
    .click();
  await east.and(page.locator(':enabled')).press('Shift+ArrowRight');
  await waitForSource(
    (css) => /\.inline-conflict\s*\{[^}]*width: 150px/.test(css),
    'explicit CSS also moves an inline width',
    'responsive.css',
  );
  assert.doesNotMatch(read(), /width: '140px'/);
  // Disk writes can finish before the iframe reloads. Observe both DOM
  // transitions so the next click cannot land on the pre-Undo button.
  await conflict.and(workbenchFrame.locator(':not([style*="width: 140px"])')).waitFor();
  await undo.click();
  await waitForSource(
    (code) => code === beforeConflictInline && read('responsive.css') === beforeConflict,
    'undo the explicit migration',
  );
  await conflict.and(workbenchFrame.locator('[style*="width: 140px"]')).waitFor();
  await conflict.click();
  await source.click();
  await page
    .getByRole('option', {
      name: 'Auto · .inline-conflict · (width <= 600px) · responsive.css',
      exact: true,
    })
    .click();
  await height.fill('51');
  await height.press('Enter');
  await waitForSource(
    (css) => css.includes('height: 51px !important;'),
    'edit an existing important declaration',
    'responsive.css',
  );
  await conflictFrame.waitForFunction(() => {
    const element = document.querySelector('.inline-conflict');
    // The important CSS can apply before JSX drops the inline height.
    return element && !element.style.height && getComputedStyle(element).height === '51px';
  });
  assert.deepEqual(await conflict.evaluate(dimensions), ['140px', '51px']);
  assert.doesNotMatch(read(), /height: '30px'/);
  console.log(
    'PASS: Auto and explicit CSS migrate inline values, preserve shorthand sides, and edit important rules',
  );

  const beforeMoveInline = read();
  const beforeMoveCss = read('responsive.css');
  const migrate = page.getByRole('button', { name: 'Move inline styles…', exact: true });
  const migration = page.getByRole('dialog', { name: 'Move inline styles', exact: true });
  await conflict.click();
  async function reviewWidthMigration() {
    await migrate.click();
    await migration.getByRole('checkbox', { name: 'margin: 4px', exact: true }).uncheck();
    await migration.getByRole('button', { name: 'Review changes', exact: true }).click();
    await migration.getByLabel('Diff for App.tsx', { exact: true }).waitFor();
    await migration.getByLabel('Diff for responsive.css', { exact: true }).waitFor();
    assert.equal(read(), beforeMoveInline);
    assert.equal(read('responsive.css'), beforeMoveCss);
  }
  await reviewWidthMigration();
  await migration.getByRole('button', { name: 'Cancel', exact: true }).click();
  await migration.waitFor({ state: 'hidden' });
  assert.equal(read(), beforeMoveInline);
  assert.equal(read('responsive.css'), beforeMoveCss);
  await reviewWidthMigration();
  await migration.getByRole('button', { name: 'Apply migration', exact: true }).click();
  await migration.waitFor({ state: 'hidden' });
  await waitForSource(
    (css) =>
      /\.inline-conflict\s*\{[^}]*width: 140px;/.test(css.split('@media (width <= 600px)')[0]),
    'migrated base width',
    'responsive.css',
  );
  await waitForSource(
    (code) => /className="inline-conflict" style=\{\{\s*margin: ['"]4px['"]/.test(code),
    'remove only the selected inline width',
  );
  await conflict.and(workbenchFrame.locator(':not([style*="width: 140px"])')).waitFor();
  assert.equal(await conflict.evaluate((element) => getComputedStyle(element).width), '100px');
  await setViewport('Desktop');
  assert.equal(await conflict.evaluate((element) => getComputedStyle(element).width), '140px');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForSource(
    (code) => code === beforeMoveInline && read('responsive.css') === beforeMoveCss,
    'one Undo restores both files',
  );
  await conflict.and(workbenchFrame.locator('[style*="width: 140px"]')).waitFor();
  console.log(
    'PASS: reviewed inline migration, cancellation, responsive visibility and one-step undo',
  );

  await setViewport('Mobile');
  const mediaOnly = workbenchFrame.getByRole('button', { name: 'Media-only base', exact: true });
  await page
    .getByRole('complementary', { name: 'Layers panel' })
    .getByRole('button', { name: 'Media-only base', exact: true })
    .click();
  await expectTarget('Auto · .media-only · (width <= 600px)');
  await migrate.click();
  await migration
    .getByRole('combobox', { name: 'Base CSS rule' })
    .filter({ hasText: 'New base CSS rule' })
    .waitFor();
  await migration
    .getByRole('combobox', { name: 'Class for new rule' })
    .filter({ hasText: 'Reuse .media-only' })
    .waitFor();
  await migration.getByRole('button', { name: 'Review changes', exact: true }).click();
  await migration.getByLabel('Diff for responsive.css', { exact: true }).waitFor();
  assert.equal(read('responsive.css'), beforeMoveCss);
  assert.equal(read(), beforeMoveInline);
  await migration.getByRole('button', { name: 'Apply migration', exact: true }).click();
  await migration.waitFor({ state: 'hidden' });
  await waitForSource(
    (css) => /\.media-only\s*\{\s*width: 160px;?\s*\}/.test(css.split(mobileRule)[0]),
    'new base width before the responsive rules',
    'responsive.css',
  );
  assert.ok(read().includes('<button className="media-only">Media-only base</button>'));
  await mediaOnly.and(workbenchFrame.locator(':not([style])')).waitFor();
  assert.equal(await mediaOnly.evaluate((element) => getComputedStyle(element).width), '80px');
  await setViewport('Desktop');
  assert.equal(await mediaOnly.evaluate((element) => getComputedStyle(element).width), '160px');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForSource(
    (code) => code === beforeMoveInline && read('responsive.css') === beforeMoveCss,
    'undo creating a base rule',
  );

  await page.reload();
  await page.locator('.connection-label[data-state="ready"]').waitFor();
  const noClass = workbenchFrame.getByRole('button', { name: 'No class base', exact: true });
  await page
    .getByRole('complementary', { name: 'Layers panel' })
    .getByRole('button', { name: 'No class base', exact: true })
    .click();
  await migrate.click();
  await migration
    .getByRole('combobox', { name: 'Class for new rule' })
    .filter({ hasText: 'New class for this layer' })
    .waitFor();
  await migration.getByRole('button', { name: 'Review changes', exact: true }).click();
  await migration.getByLabel('Diff for App.tsx', { exact: true }).waitFor();
  await migration.getByRole('button', { name: 'Cancel', exact: true }).click();
  await migration.waitFor({ state: 'hidden' });
  assert.equal(read('responsive.css'), beforeMoveCss);
  assert.equal(read(), beforeMoveInline);
  await migrate.click();
  await migration.getByRole('button', { name: 'Review changes', exact: true }).click();
  await migration.getByRole('button', { name: 'Apply migration', exact: true }).click();
  await migration.waitFor({ state: 'hidden' });
  const generated = read().match(/className="(tenaoshi-layer-[a-f0-9]{12})">No class base/);
  assert.ok(generated, 'a dedicated JSX class replaces the inline style');
  assert.match(
    read('responsive.css'),
    new RegExp(`\\.${generated[1]}\\s*\\{\\s*height: 44px;\\s*padding: 8px;?\\s*\\}`),
  );
  await noClass.and(workbenchFrame.locator(`.${generated[1]}`)).waitFor();
  assert.deepEqual(
    await noClass.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.height, style.padding];
    }),
    ['44px', '8px'],
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForSource(
    (code) => code === beforeMoveInline && read('responsive.css') === beforeMoveCss,
    'undo the generated class and its base rule',
  );
  console.log(
    'PASS: create base rules with a media-only class or a dedicated JSX class, cancel, and undo',
  );
  const originalImages = read();
  await page.reload();
  await page.locator('.connection-label[data-state="ready"]').waitFor();
  const assets = page.getByRole('button', { name: 'Image assets', exact: true });
  const picker = page.getByRole('dialog', { name: 'Image assets' });
  for (const [node, action, hint] of [
    [
      workbenchFrame.locator('textarea'),
      'Insert image',
      'Choose an HTML container that accepts images.',
    ],
    [
      workbenchFrame.getByAltText('Picture fallback'),
      'Replace image',
      'Edit picture or srcSet sources in code.',
    ],
  ]) {
    await node.click();
    await node.and(workbenchFrame.locator('[data-tenaoshi-selected]')).waitFor({ timeout: 8000 });
    await assets.click();
    await picker.getByRole('button', { name: '@brand/logo@2x.png' }).click();
    await picker.getByText(hint).waitFor({ timeout: 5000 });
    assert.ok(await picker.getByRole('button', { name: action }).isDisabled());
    await picker.getByRole('button', { name: 'Close' }).click();
    assert.equal(read(), originalImages);
  }
  console.log('PASS: textarea and separately declared picture fallback remain unchanged');
  const container = workbenchFrame.getByText('Image canvas', { exact: true });
  await container.click();
  await container
    .and(workbenchFrame.locator('[data-tenaoshi-workbench-draggable]'))
    .waitFor({ timeout: 8000 });
  await assets.click();
  const thumbnail = picker.getByRole('button', { name: 'cat one.png' });
  await thumbnail.click();
  assert.equal(
    await thumbnail.locator('img').evaluate(async (image) => {
      await image.decode();
      return image.naturalWidth;
    }),
    1,
  );
  const alt = 'A "cat" & <dog>';
  await picker.getByLabel('Alternative text').fill(alt);
  await picker.getByRole('button', { name: 'Insert image' }).click();
  await waitForSource(
    (code) => code !== originalImages && code.includes('/cat%20one.png'),
    'image insert',
  );
  const inserted = read();
  const placed = workbenchFrame.getByAltText(alt, { exact: true });
  await placed
    .and(workbenchFrame.locator('[data-tenaoshi-workbench-draggable]'))
    .waitFor({ timeout: 10000 });
  await assets.click();
  await picker.getByRole('button', { name: '@brand/logo@2x.png' }).click();
  await picker.getByRole('button', { name: 'Replace image' }).click();
  await waitForSource(
    (code) => code !== inserted && code.includes('/@brand/logo@2x.png'),
    'image replace',
  );
  await placed.and(workbenchFrame.locator('[src="/@brand/logo@2x.png"]')).waitFor();
  await undo.click();
  await waitForSource((code) => code === inserted, 'undo image replacement');
  await placed.and(workbenchFrame.locator('[src="/cat%20one.png"]')).waitFor();
  await undo.click();
  await waitForSource((code) => code === originalImages, 'undo image insertion');
  await workbenchFrame
    .locator('section:not(:has(img))')
    .filter({ hasText: 'Image canvas' })
    .waitFor();
  console.log('PASS: image preview, insert, replacement, alt retention and two undos');
  await container.click();
  await container.and(workbenchFrame.locator('[data-tenaoshi-workbench-draggable]')).waitFor();
  const png = fs.readFileSync(path.join(project, 'public', 'cat one.png'));
  const imported = path.join(project, 'public', 'assets', 'new cat.png');
  await assets.click();
  await picker
    .locator('input[type=file]:enabled')
    .setInputFiles({ name: 'new cat.png', mimeType: 'image/png', buffer: png });
  await picker.getByAltText('Local preview').waitFor();
  await picker.getByRole('button', { name: 'Close' }).click();
  assert.equal(read(), originalImages);
  assert.ok(!fs.existsSync(imported));
  const dropImage = () =>
    container.evaluate(
      (el, bytes) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([new Uint8Array(bytes)], 'new cat.png', { type: 'image/png' }));
        el.dispatchEvent(
          new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
      },
      [...png],
    );
  const sidebar = page.getByRole('button', { name: 'Properties', exact: true });
  const propertiesTab = page.getByRole('tab', { name: 'Properties', exact: true });
  await page.getByRole('tab', { name: 'Annotations' }).click();
  await dropImage();
  await picker.getByAltText('Local preview').waitFor({ timeout: 5000 });
  await picker.getByRole('button', { name: 'Close' }).click();
  await propertiesTab.click();
  await sidebar.click();
  await properties.waitFor({ state: 'hidden' });
  await dropImage();
  await picker.getByAltText('Local preview').waitFor({ timeout: 5000 });
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  await sidebar.click();
  await propertiesTab.waitFor();
  assert.equal(read(), originalImages);
  assert.ok(!fs.existsSync(imported));
  await dropImage();
  await picker.getByAltText('Local preview').waitFor({ timeout: 5000 });
  const insertImage = picker.getByRole('button', { name: 'Insert image' });
  assert.ok(await insertImage.isDisabled());
  await picker.getByLabel('Alternative text').fill('New cat');
  await insertImage.click();
  await waitForSource((code) => code.includes('/assets/new%20cat.png'), 'import PNG');
  assert.deepEqual(fs.readFileSync(imported), png);
  await workbenchFrame.getByAltText('New cat').evaluate((image) => image.decode());
  await undo.click();
  await waitForSource((code) => code === originalImages, 'undo import');
  assert.deepEqual(fs.readFileSync(imported), png);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await waitForSource((code) => code.includes('/assets/new%20cat.png'), 'redo import');
  await undo.click();
  await waitForSource((code) => code === originalImages, 'undo again');
  console.log('PASS: file picker cancel, canvas image drop, alt, Undo and Redo');
  await chooseMenuItem(page, 'Page boards');
  const settings = page.getByRole('dialog', { name: 'Page boards' });
  await settings.getByLabel('Path 1').fill('/catalog');
  await settings.getByLabel('Width 1').fill('820');
  await settings.getByLabel('Path 2').fill('/pricing');
  await settings.getByLabel('Width 2').fill('420');
  await settings.getByRole('button', { name: 'Move Board 2 left' }).click();
  await settings.getByRole('button', { name: 'Apply boards' }).click();
  const boardInfo = (el) => [
    el.ownerDocument.location.pathname,
    el.ownerDocument.defaultView.innerWidth,
  ];
  const editable = workbenchFrame.locator('.responsive');
  assert.deepEqual(await editable.evaluate(boardInfo), ['/catalog', 820]);
  assert.deepEqual(await mirror('/pricing').evaluate(boardInfo), ['/pricing', 420]);
  assert.equal(await page.locator('.comparison-board iframe[inert]').count(), 1);
  const activeLabel = page.locator('.artboard-group[data-editing=true] .artboard-label');
  await editable.evaluate(() => history.pushState({}, '', '/pricing'));
  await activeLabel.getByText('/pricing', { exact: true }).waitFor();
  await chooseMenuItem(page, 'Page boards');
  assert.equal(await settings.getByLabel('Path 2').inputValue(), '/catalog');
  await settings.getByRole('button', { name: 'Apply boards' }).click();
  assert.deepEqual(await editable.evaluate(boardInfo), ['/catalog', 820]);
  await activeLabel.getByText('/catalog', { exact: true }).waitFor();
  await editable.click();
  await workbenchFrame.locator('[data-tenaoshi-selected]').waitFor();
  const exportSelected = inToolbarMenu(page, 'Export selection').and(page.locator(':enabled'));
  await exportSelected.waitFor({ state: 'attached' });
  await mirror('/pricing').evaluate(() =>
    parent.postMessage({ type: 'tenaoshi:clear-selection' }, '*'),
  );
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(await exportSelected.count(), 1, 'a mirror cannot clear the active selection');
  await page.getByRole('button', { name: 'Edit /pricing artboard' }).click();
  assert.equal(await exportSelected.count(), 0);
  assert.deepEqual(await editable.evaluate(boardInfo), ['/pricing', 420]);
  await page.locator('.canvas-loading').waitFor({ state: 'hidden' });
  assert.equal(await workbenchFrame.locator('[data-tenaoshi-selected]').count(), 0);
  await page.reload();
  assert.deepEqual(await editable.evaluate(boardInfo), ['/pricing', 420]);
  assert.deepEqual(await mirror('/catalog').evaluate(boardInfo), ['/catalog', 820]);
  assert.equal(
    await page.locator('.artboard-group[data-editing=true]').evaluate((el) => el.style.order),
    '0',
  );
  await chooseMenuItem(page, 'Page boards');
  await settings.getByRole('button', { name: 'Exit page boards' }).click();
  await workbenchFrame.locator('.responsive').waitFor();
  assert.equal(await page.locator('.comparison-board').count(), 0);
  console.log('PASS: page board paths, editing isolation, order and active width survive reload');
  assert.deepEqual(errors, [], 'no browser errors');
  console.log('PASS: no browser errors');
} finally {
  await browser?.close();
  await vite?.close();
  fs.rmSync(project, { recursive: true, force: true });
}
