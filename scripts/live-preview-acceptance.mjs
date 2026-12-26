import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';
import { dockLivePreview } from './acceptance-live-preview.mjs';

const root = await mkdtemp(fileURLToPath(new URL('../.live-preview-', import.meta.url)));
const appFile = join(root, 'App.tsx');
const mcpToken = randomUUID();
process.env.TENAOSHI_MCP_TOKEN = mcpToken;
const source = `import React from 'react';
import { createRoot } from 'react-dom/client';
createRoot(document.getElementById('root')).render(<main>
  <h1>Saved heading</h1>
  <label>Form value <input type="password" /></label>
  <a href="/independent">Go to a different page</a>
  <p className="animated">Animation</p>
</main>);
`;
let vite, editor, browser;

const preview = (owner) => owner.locator('iframe[title="Live app"]');
const canvas = (owner) => owner.locator('iframe[title="App preview"]');
const currentFrame = async (locator) => (await locator.elementHandle()).contentFrame();
// URL follow replaces the iframe. Resolve its current document for each assertion.
const appDocument = (locator) => locator.contentFrame().locator('html');
const path = (locator) =>
  appDocument(locator).evaluate(
    (root) =>
      root.ownerDocument.location.pathname.replace(/^\/__tenaoshi_proxy__(?=\/|$)/, '') || '/',
  );
const scroll = (locator) =>
  appDocument(locator).evaluate((root) => root.ownerDocument.defaultView.scrollY);
const check = async (actual, expected) =>
  assert.equal(await pollPreview(actual, (value) => value === expected), expected);

try {
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  await writeFile(
    join(root, 'index.html'),
    `<!doctype html><html><head><style>
      body { min-height: 3500px; }
      @keyframes fade { from { opacity: .5 } to { opacity: 1 } }
      .animated { animation: fade 2s infinite; }
    </style></head><body><div id="root"></div><script type="module" src="/App.tsx"></script></body></html>`,
  );
  await writeFile(appFile, source);
  vite = await createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } },
  });
  await vite.listen();
  editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await editor.start();
  const shell = 'http://127.0.0.1:' + editor.servedPort();

  async function selection() {
    const response = await fetch(shell + '/__tenaoshi/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + mcpToken,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_selection', arguments: {} },
      }),
    });
    assert.ok(response.ok);
    const body = await response.text();
    return JSON.parse(
      body
        .split('\n')
        .find((line) => line.startsWith('data:'))
        ?.slice(5) ?? body,
    ).result;
  }

  browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1720, height: 1000 } });
  page.setDefaultTimeout(15000);
  await page.goto(shell);
  const editorFrame = canvas(page);
  const heading = editorFrame.contentFrame().getByRole('heading', { level: 1 });
  await heading.click();
  const field = page.getByRole('textbox', { name: 'Text content', exact: true });
  await field.waitFor();
  const layout = page.locator('.live-preview-layout');
  const btn = (name, owner = page) => owner.getByRole('button', { name, exact: true });
  const chooseLayout = async (name) => {
    await btn('Open Live Preview').click();
    await btn(name).click();
  };
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const previewHeading = (owner = page) => preview(owner).contentFrame().getByRole('heading');
  const followUrl = (owner = page) => owner.getByRole('checkbox', { name: 'Follow URL' });
  const followScroll = (owner = page) => owner.getByRole('checkbox', { name: 'Follow scroll' });
  const input = (locator) => locator.contentFrame().locator('input[type=password]');
  const blockNextPopup = () =>
    page.evaluate(() => {
      const open = window.open;
      window.open = () => {
        window.open = open;
        return null;
      };
    });

  await tab('Annotations').click();
  await page.getByRole('checkbox', { name: 'Share with MCP' }).check();
  const selected = await pollPreview(selection, (result) => !result.isError);
  assert.ok(!selected.isError, JSON.stringify(selected));
  await tab('Properties').click();

  await page.getByRole('combobox', { name: 'Writeback mode' }).selectOption('staged');
  await field.fill('Unpublished heading');
  await btn('Apply text').click();
  await heading.getByText('Unpublished heading', { exact: true }).waitFor();
  await field.fill('Unsubmitted inspector text');

  // Slow down the detached shell. Only its app frame should load from a closed layout.
  const context = page.context();
  const appOrigin = new URL((await currentFrame(editorFrame)).url()).origin;
  let appDocuments = 0;
  const countAppDocument = (request) => {
    if (request.isNavigationRequest() && new URL(request.url()).origin === appOrigin)
      appDocuments++;
  };
  context.on('request', countAppDocument);
  await context.route(
    '**/__tenaoshi/live-preview',
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 850));
      assert.equal(await preview(page).count(), 0);
      await route.continue();
    },
    { times: 1 },
  );
  const [delayedPopup] = await Promise.all([
    context.waitForEvent('page'),
    chooseLayout('Separate window'),
  ]);
  await previewHeading(delayedPopup).waitFor();
  context.off('request', countAppDocument);
  assert.equal(appDocuments, 1);
  const popupClosed = delayedPopup.waitForEvent('close');
  await chooseLayout('Close Live Preview');
  await popupClosed;

  // Close a docked preview before the new shell can receive its close message.
  await chooseLayout('Split right');
  await previewHeading().waitFor();
  const shellRequested = Promise.withResolvers();
  const releaseShell = Promise.withResolvers();
  await context.route(
    '**/__tenaoshi/live-preview',
    async (route) => {
      shellRequested.resolve();
      await releaseShell.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const pendingPopup = context.waitForEvent('page');
  appDocuments = 0;
  context.on('request', countAppDocument);
  try {
    await btn('Pop out preview').click();
    await shellRequested.promise;
    await chooseLayout('Close Live Preview');
    await preview(page).waitFor({ state: 'detached' });
  } finally {
    releaseShell.resolve();
  }
  const canceledPopup = await pendingPopup;
  await canceledPopup.waitForEvent('close', { timeout: 10000 });
  context.off('request', countAppDocument);
  assert.equal(appDocuments, 0);
  assert.equal(await layout.getAttribute('data-placement'), 'off');

  // Only a failed popup falls back to a new split from the closed layout.
  await blockNextPopup();
  await chooseLayout('Separate window');
  await page.getByText('Popup blocked. Live Preview is docked.').waitFor();
  await previewHeading().waitFor();
  async function boxes() {
    return [
      await page.getByRole('main', { name: 'Canvas' }).boundingBox(),
      await page.getByRole('region', { name: 'Live Preview' }).boundingBox(),
    ];
  }
  const [left, right] = await boxes();
  assert.ok(right.x >= left.x + left.width - 1);
  await page.setViewportSize({ width: 1200, height: 1000 });
  await btn('Hand tool').click();
  await btn('Select').click();
  assert.equal(await btn('Select').getAttribute('aria-pressed'), 'true');
  await btn('Fit').click();
  await page.setViewportSize({ width: 1720, height: 1000 });
  await chooseLayout('Split below');
  const [above, below] = await boxes();
  assert.ok(below.y >= above.y + above.height - 1);

  await page.evaluate(() => sessionStorage.setItem('fixture-editor-auth', 'editor-session'));
  await (
    await currentFrame(editorFrame)
  ).evaluate(() => sessionStorage.setItem('fixture-auth', 'canvas-auth'));
  await (
    await currentFrame(preview(page))
  ).evaluate(() => history.pushState(null, '', '/split-route?access_token=dock-secret#frag'));
  // A rejected move keeps the existing app document, including unfinished input.
  assert.equal(await followUrl().isChecked(), false);
  await input(preview(page)).fill('unfinished docked form');
  const dockedFrame = await preview(page).elementHandle();
  const dockedHeading = await previewHeading().elementHandle();
  await blockNextPopup();
  await btn('Pop out preview').click();
  await page.getByText('Popup blocked. Live Preview is docked.').waitFor();
  assert.equal(await dockedFrame.evaluate((element) => element.isConnected), true);
  assert.equal(await dockedHeading.evaluate((element) => element.isConnected), true);
  assert.equal(await input(preview(page)).inputValue(), 'unfinished docked form');
  assert.equal(await path(preview(page)), '/split-route');
  await dockedFrame.dispose();
  await dockedHeading.dispose();
  const [popup] = await Promise.all([
    page.context().waitForEvent('page'),
    btn('Pop out preview').click(),
  ]);
  await previewHeading(popup).waitFor();
  assert.equal(await path(preview(popup)), '/split-route');
  assert.equal(await input(preview(popup)).inputValue(), '');
  assert.equal(
    await (await currentFrame(preview(popup))).evaluate(() => location.search + location.hash),
    '',
  );
  assert.equal(await previewHeading(popup).textContent(), 'Saved heading');
  assert.equal(await popup.evaluate(() => window.opener), null);
  assert.equal(await popup.evaluate(() => sessionStorage.getItem('fixture-editor-auth')), null);
  assert.equal(
    await (
      await currentFrame(preview(popup))
    ).evaluate(() => sessionStorage.getItem('fixture-auth')),
    null,
  );
  assert.equal(await popup.locator('#editor-config, #editor-root').count(), 0);
  assert.equal(await preview(page).count(), 0);
  assert.equal(await field.inputValue(), 'Unsubmitted inspector text');
  assert.equal(await followUrl(popup).isChecked(), false);
  assert.equal(await followScroll(popup).isChecked(), false);

  await popup.getByRole('combobox', { name: 'Viewport width' }).selectOption('mobile');
  await check(async () => (await currentFrame(preview(popup))).evaluate(() => innerWidth), 390);
  // Let the iframe's embedding element negotiate color scheme with Chromium.
  await popup.emulateMedia({ colorScheme: null });
  await popup.getByRole('combobox', { name: 'Preview color scheme' }).selectOption('dark');
  await check(
    async () =>
      (await currentFrame(preview(popup))).evaluate(
        () => matchMedia('(prefers-color-scheme: dark)').matches,
      ),
    true,
  );
  const animation = preview(popup).contentFrame().locator('.animated');
  await btn('Pause animations', popup).click();
  await check(
    () => animation.evaluate((element) => getComputedStyle(element).animationPlayState),
    'paused',
  );
  await btn('Play animations', popup).click();
  await check(
    () => animation.evaluate((element) => getComputedStyle(element).animationPlayState),
    'running',
  );

  await preview(popup).contentFrame().getByRole('link', { name: 'Go to a different page' }).click();
  await check(() => path(preview(popup)), '/independent');
  assert.equal(await path(editorFrame), '/');
  await input(preview(popup)).fill('popup-form-value');
  assert.equal(await input(editorFrame).inputValue(), '');
  await (
    await currentFrame(editorFrame)
  ).evaluate(() => {
    document.querySelector('input').value = 'canvas-form-value';
    history.pushState(null, '', '/editor-route?access_token=canvas-secret#private-fragment');
    scrollTo(0, 420);
  });
  assert.equal(await path(preview(popup)), '/independent');
  assert.equal(await scroll(preview(popup)), 0);

  // Scroll follows while the live app remains on its own path.
  await followScroll(popup).check();
  await check(() => scroll(preview(popup)), 420);
  assert.equal(await path(preview(popup)), '/independent');
  await followScroll(popup).uncheck();
  await followUrl(popup).check();
  await check(() => path(preview(popup)), '/editor-route');
  assert.equal(await input(preview(popup)).inputValue(), '');
  assert.deepEqual(
    await (
      await currentFrame(preview(popup))
    ).evaluate(() => [
      location.search,
      location.hash,
      sessionStorage.getItem('fixture-auth'),
      document.referrer,
    ]),
    ['', '', null, ''],
  );
  await (await currentFrame(editorFrame)).evaluate(() => scrollTo(0, 760));
  assert.equal(await scroll(preview(popup)), 0);
  await followScroll(popup).check();
  await check(() => scroll(preview(popup)), 760);
  await followScroll(popup).uncheck();
  await (await currentFrame(editorFrame)).evaluate(() => scrollTo(0, 0));

  // Reload from the live pane without reloading the editor or copying its form.
  await field.fill('Unsubmitted inspector text');
  await input(preview(popup)).fill('clear on reload');
  await btn('Reload preview', popup).click();
  await check(() => input(preview(popup)).inputValue(), '');
  assert.equal(await path(preview(popup)), '/editor-route');
  assert.equal(await field.inputValue(), 'Unsubmitted inspector text');
  assert.equal(await readFile(appFile, 'utf8'), source);
  assert.ok(!(await selection()).isError);

  await btn('Review changes').click();
  await btn('Apply changes').click();
  await previewHeading(popup).getByText('Unpublished heading', { exact: true }).waitFor();
  assert.equal(
    await readFile(appFile, 'utf8'),
    source.replace('Saved heading', 'Unpublished heading'),
  );
  await page.getByRole('combobox', { name: 'Writeback mode' }).selectOption('instant');
  await btn('Undo').click();
  await previewHeading(popup).getByText('Saved heading', { exact: true }).waitFor();
  assert.equal(await readFile(appFile, 'utf8'), source);

  await followUrl(popup).uncheck();
  await (
    await currentFrame(preview(popup))
  ).evaluate(() => history.pushState(null, '', '/return-route?access_token=popup-secret#frag'));
  await input(preview(popup)).fill('unsent popup form');
  await dockLivePreview(popup);
  await previewHeading().getByText('Saved heading', { exact: true }).waitFor();
  assert.equal(await path(preview(page)), '/return-route');
  assert.equal(
    await (await currentFrame(preview(page))).evaluate(() => location.search + location.hash),
    '',
  );
  assert.equal(await input(preview(page)).inputValue(), '');
  assert.equal(await layout.getAttribute('data-placement'), 'below');
  assert.equal(
    await page.getByRole('combobox', { name: 'Preview color scheme' }).inputValue(),
    'dark',
  );
  const [closedManually] = await Promise.all([
    page.context().waitForEvent('page'),
    btn('Pop out preview').click(),
  ]);
  await previewHeading(closedManually).waitFor();
  await closedManually.close({ runBeforeUnload: true });
  await previewHeading().waitFor();
  assert.equal(await layout.getAttribute('data-placement'), 'below');
  assert.ok(!(await selection()).isError);

  const [failedWindow] = await Promise.all([
    page.context().waitForEvent('page'),
    btn('Pop out preview').click(),
  ]);
  await previewHeading(failedWindow).waitFor();
  const liveUrl = new URL((await currentFrame(preview(failedWindow))).url());
  await failedWindow.route(liveUrl.href, (route) => route.abort('connectionrefused'), { times: 1 });
  await btn('Reload preview', failedWindow).click();
  await failedWindow.getByText('Preview unavailable. Reload preview to reconnect.').waitFor();
  // Writeback is still available through the original canvas.
  assert.equal(await page.getByRole('combobox', { name: 'Writeback mode' }).isEnabled(), true);
  await btn('Reload preview', failedWindow).click();
  await previewHeading(failedWindow).getByText('Saved heading', { exact: true }).waitFor();
  assert.ok(!(await selection()).isError);
  console.log(
    'PASS: Live Preview split, popup, independent sync, saved HMR, Undo and reconnection',
  );
} finally {
  await browser?.close();
  await editor?.stop();
  await vite?.close();
  await rm(root, { force: true, recursive: true });
}
