import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { chooseMenuItem } from './acceptance-menus.mjs';

const root = await mkdtemp(fileURLToPath(new URL('../.layout-fixture-', import.meta.url)));
const stylesheet = '.sample { width: 80px; }\n';
const put = (name, content) => writeFile(join(root, name), content);
let app, editor, browser;
try {
  await put('package.json', '{"type":"module"}');
  await put('index.html', '<div id="root"></div><script type="module" src="/App.tsx"></script>');
  await put(
    'App.tsx',
    `import React from 'react';
import {createRoot} from 'react-dom/client';
import './app.css';
createRoot(document.getElementById('root')).render(<button className="sample">Layout target</button>);`,
  );
  await put('app.css', stylesheet);
  app = await createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0 },
  });
  await app.listen();
  editor = new TenaoshiServer(0, app.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch({ channel: 'chromium' });
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1500, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  let popups = 0;
  page.on('popup', () => popups++);
  await page.goto('http://127.0.0.1:' + editor.server.address().port);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const target = frame.getByRole('button', { name: 'Layout target' });
  await target.waitFor();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) => name.startsWith('tenaoshi.workspace.v1.'));
    if (!key) throw new Error('Workspace key is missing.');
    localStorage.setItem(key, JSON.stringify({ panels: { layers: false, properties: true } }));
  });
  await page.reload();
  const layers = page.locator('#layers-panel');
  await layers.waitFor({ state: 'hidden' });
  await page.getByRole('banner').getByRole('button', { name: 'Layers', exact: true }).click();
  const selected = page.locator('.layer-select').filter({ hasText: 'Layout target' });
  await selected.click();
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  await page.getByLabel('Writeback mode').selectOption('staged');
  await width.fill('90');
  await width.press('Enter');
  await page.getByRole('button', { name: 'Review changes', exact: true }).waitFor();
  await width.fill('94');
  await page
    .getByRole('separator', { name: 'Resize layers panel', exact: true })
    .press('ArrowRight');
  const savedWidth = (await layers.boundingBox()).width;
  const dialog = page.getByRole('dialog', { name: 'Workspace layouts' });
  const layouts = dialog.getByRole('combobox', { name: 'Layout', exact: true });
  const name = dialog.getByRole('textbox', { name: 'Layout name' });
  async function positions() {
    return [
      (await layers.boundingBox()).x,
      (await page.locator('#properties-panel').boundingBox()).x,
    ];
  }
  await chooseMenuItem(page, 'Workspace layouts');
  await dialog.getByLabel('Layers dock').selectOption('right');
  await dialog.getByLabel('Properties dock').selectOption('left');
  await dialog.getByLabel('Viewport comparison layout').selectOption('vertical');
  await name.fill('Inspection');
  await dialog.getByRole('button', { name: 'Save as new layout' }).click();
  await layouts
    .getByRole('option', { name: 'Inspection', exact: true })
    .waitFor({ state: 'attached' });
  const [layerX, propertiesX] = await positions();
  assert.ok(layerX > propertiesX);
  assert.equal((await layers.boundingBox()).width, savedWidth);
  await page.locator('.canvas-stage[data-stacked=true]').waitFor();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('banner').getByRole('button', { name: 'Layers', exact: true }).click();
  await layers.waitFor({ state: 'hidden' });
  await chooseMenuItem(page, 'Workspace layouts');
  assert.equal(await layouts.inputValue(), '');
  await dialog.getByRole('button', { name: 'Update layout' }).waitFor();
  await dialog.getByRole('button', { name: 'Delete layout' }).waitFor();
  await layouts.selectOption({ label: 'Inspection' });
  await layers.waitFor({ state: 'visible' });
  assert.equal((await layers.boundingBox()).width, savedWidth);
  assert.match(await layouts.inputValue(), /^saved-/);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page
    .getByRole('separator', { name: 'Resize layers panel', exact: true })
    .press('ArrowLeft');
  assert.notEqual((await layers.boundingBox()).width, savedWidth);
  await chooseMenuItem(page, 'Workspace layouts');
  assert.equal(await layouts.inputValue(), '');
  await layouts.selectOption({ label: 'Inspection' });
  assert.equal((await layers.boundingBox()).width, savedWidth);
  await dialog.getByLabel('Layers dock').selectOption('left');
  await dialog.getByLabel('Viewport comparison layout').selectOption('single');
  assert.equal(await layouts.inputValue(), '');
  await layouts.selectOption({ label: 'Inspection' });
  assert.deepEqual(await positions(), [layerX, propertiesX]);
  await page.locator('.canvas-stage[data-stacked=true]').waitFor();
  await layouts.selectOption({ label: 'Preview layout' });
  await layers.waitFor({ state: 'hidden' });
  await layouts.selectOption({ label: 'Inspection' });
  await dialog.getByRole('button', { name: 'Close' }).click();
  assert.equal(await width.inputValue(), '94');
  await selected.and(page.locator('[data-primary=true]')).waitFor();
  await page.getByRole('button', { name: 'Review changes', exact: true }).waitFor();
  assert.equal(await readFile(join(root, 'app.css'), 'utf8'), stylesheet);

  await page.setViewportSize({ width: 640, height: 900 });
  await page.locator('.comparison-board').first().waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.locator('.canvas-stage[data-stacked=true]').waitFor();
  await chooseMenuItem(page, 'Workspace layouts');
  await name.fill('Inspection review');
  await dialog.getByLabel('Viewport comparison layout').selectOption('horizontal');
  await dialog.getByRole('button', { name: 'Update layout' }).click();
  await layouts.getByRole('option', { name: 'Inspection review' }).waitFor({ state: 'attached' });
  await dialog.getByRole('button', { name: 'Close' }).click();
  assert.equal(popups, 0);
  await page.reload();
  await target.waitFor();
  await page.locator('.canvas-stage[data-comparing=true][data-stacked=false]').waitFor();
  assert.equal((await layers.boundingBox()).width, savedWidth);
  await chooseMenuItem(page, 'Workspace layouts');
  assert.equal(await name.inputValue(), 'Inspection review');
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.evaluate(() => {
    const key = Object.keys(localStorage).find((name) => name.startsWith('tenaoshi.workspace.v1.'));
    const saved = JSON.parse(localStorage.getItem(key));
    saved.namedLayouts[0].name = 'Other tab';
    localStorage.setItem(key, JSON.stringify(saved));
  });
  await layouts.getByRole('option', { name: 'Other tab' }).waitFor({ state: 'attached' });
  assert.equal(await layouts.inputValue(), '');
  assert.equal(await dialog.getByRole('button', { name: 'Update layout' }).count(), 0);
  assert.equal(await dialog.getByRole('button', { name: 'Delete layout' }).count(), 0);
  await other.close();
  await layouts.selectOption({ label: 'Other tab' });
  assert.equal(await name.inputValue(), 'Other tab');
  await dialog.getByRole('button', { name: 'Delete layout' }).click();
  await layouts.getByRole('option', { name: 'Other tab' }).waitFor({ state: 'detached' });
  await dialog.getByRole('button', { name: 'Reset layout' }).click();
  await dialog.getByRole('button', { name: 'Close' }).click();
  const [resetLayers, resetProperties] = await positions();
  assert.ok(resetLayers < resetProperties);
  await page.locator('.comparison-board').first().waitFor({ state: 'detached' });
  await page.mouse.click(4, 900);
  const board = page.locator('iframe[title="App preview"]');
  const openMenus = page.locator('.toolbar-menu-panel:popover-open');
  for (const menu of ['Tools', 'Board settings']) {
    await page.locator('.layer-row').first().locator('.layer-select').click();
    await page.getByRole('button', { name: menu, exact: true }).click();
    await openMenus.waitFor();
    const frameBox = await board.boundingBox();
    const [x, y, frameWidth] = await target.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return [rect.x + rect.width / 2, rect.y + rect.height / 2, innerWidth];
    });
    const scale = frameBox.width / frameWidth;
    // A raw press checks that one click in the preview both dismisses and selects.
    await page.mouse.click(frameBox.x + x * scale, frameBox.y + y * scale);
    await openMenus.waitFor({ state: 'detached' });
    await page.locator('.layer-select[data-primary=true]').filter({ hasText: 'Layout' }).waitFor();
  }
  await page.getByRole('button', { name: 'Board settings', exact: true }).click();
  await openMenus.waitFor();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.waitForFunction(() => {
    const rect = document.querySelector('.toolbar-menu-panel:popover-open').getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth;
  });
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.locator('.workbench[data-compact=false]').waitFor();
  const separator = page.getByRole('separator', { name: 'Resize layers panel', exact: true });
  for (let step = 0; step < 20; step++) await separator.press('ArrowLeft');
  assert.equal((await layers.boundingBox()).width, 176);
  await page.locator('.layer-options > summary').click();
  const popup = await page.locator('.layer-options > label').boundingBox();
  assert.ok(popup.x >= 0 && popup.x + popup.width <= 176, JSON.stringify(popup));
  await page.locator('.layer-options input').check();
  console.log('PASS menus yield to preview clicks and stay on screen in narrow layouts');
  assert.equal(await readFile(join(root, 'app.css'), 'utf8'), stylesheet);
  console.log(
    'PASS named layouts, legacy settings, panel widths, responsive fallback, and preservation of unsaved input',
  );
} finally {
  await browser?.close();
  await editor?.stop();
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
