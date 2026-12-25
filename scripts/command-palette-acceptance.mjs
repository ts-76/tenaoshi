import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';

const root = await mkdtemp(fileURLToPath(new URL('../.palette-fixture-', import.meta.url)));
const app = `import React from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
function App() {
  return <main>
    <header><button style={{width: '80px'}}>Same label</button></header>
    <footer><button style={{width: '80px'}}>Same label</button></footer>
  </main>;
}
createRoot(document.getElementById('root')).render(<App />);
`;
const put = (name, content) => writeFile(join(root, name), content);
const source = () => readFile(join(root, 'App.tsx'), 'utf8');
const stylesheet = () => readFile(join(root, 'app.css'), 'utf8');
let vite, editor, browser;
try {
  await put('package.json', '{"type":"module"}');
  await put(
    'index.html',
    '<!doctype html><title>Fixture home</title><div id="root"></div><script type="module" src="/App.tsx"></script>',
  );
  await put('App.tsx', app);
  await put('second.html', '<!doctype html><title>Second page</title><h1>Another page</h1>');
  await put('日本語.html', '<!doctype html><title>日本語ページ</title><h1>日本語のページ</h1>');
  await put('app.css', ':root { --brand-accent: #123456; }\n');
  await put(
    'Status.tsx',
    "import React from 'react';\nexport const Status = () => <aside>Status</aside>;\n",
  );
  vite = await createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0 },
  });
  await vite.listen();
  editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 1000 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto('http://127.0.0.1:' + editor.server.address().port);

  const button = (name) => page.getByRole('button', { name, exact: true });
  const trigger = button('Command palette');
  const dialog = page.getByRole('dialog', { name: 'Command palette', exact: true });
  const search = dialog.getByRole('combobox');
  const review = page.getByRole('dialog', { name: 'Source changes' });
  const frameElement = page.locator('iframe[title="App preview"]');
  const frame = frameElement.contentFrame();
  const mainFocus = button('Properties');
  const iframeButton = frame.locator('header button');
  const paletteModal = page.locator('dialog.command-palette:modal');
  const replacements = () => page.locator('.layer-select[data-primary="true"]');

  async function ready() {
    await iframeButton.waitFor();
    await page.waitForFunction(() => !document.querySelector('.canvas-loading'));
    await page.locator('.layer-select').filter({ hasText: 'Same label' }).first().waitFor();
  }

  async function focused(locator) {
    assert.equal(
      await pollPreview(
        () => locator.evaluate((element) => element.ownerDocument.activeElement === element),
        Boolean,
        { timeout: 2000 },
      ),
      true,
    );
  }

  async function open() {
    await trigger.click();
    await dialog.waitFor();
    await focused(search);
  }

  async function find(query) {
    await search.fill(query);
    return dialog.getByRole('option');
  }

  await ready();
  for (const shortcut of ['Meta+k', 'Control+k']) {
    await mainFocus.focus();
    await page.keyboard.press(shortcut);
    await dialog.waitFor();
    await focused(search);
    await search.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await focused(mainFocus);

    await iframeButton.focus();
    await page.keyboard.press(shortcut);
    await dialog.waitFor();
    await focused(search);
    await search.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await focused(frameElement);
    await focused(iframeButton);
  }

  await mainFocus.dispatchEvent('keydown', { key: 'k', metaKey: true, isComposing: true });
  assert.equal(await paletteModal.count(), 0);
  await open();
  const matches = await find('レイヤー Same label');
  await matches.nth(1).waitFor();
  assert.equal(await matches.count(), 2);
  assert.match(await matches.first().innerText(), /header · .*App.tsx:6:/);
  assert.match(await matches.nth(1).innerText(), /footer · .*App.tsx:7:/);
  await search.press('ArrowDown');
  assert.equal(
    await search.getAttribute('aria-activedescendant'),
    await matches.nth(1).getAttribute('id'),
  );
  await search.press('ArrowUp');
  assert.equal(
    await search.getAttribute('aria-activedescendant'),
    await matches.first().getAttribute('id'),
  );
  await search.press('ArrowDown');
  await search.dispatchEvent('compositionstart');
  await search.press('Enter');
  await search.press('Escape');
  await dialog.waitFor();
  assert.equal(await replacements().count(), 0);
  await search.dispatchEvent('compositionend');
  await search.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  assert.match(await replacements().getAttribute('data-primary'), /true/);
  const primary = await replacements().locator('..').getAttribute('data-layer-id');
  assert.equal(
    primary,
    await page
      .locator('.layer-row')
      .filter({ hasText: 'Same label' })
      .last()
      .getAttribute('data-layer-id'),
  );
  await focused(trigger);

  await open();
  const denied = await find('保存');
  await denied.first().waitFor();
  assert.equal(await denied.first().getAttribute('aria-disabled'), 'true');
  assert.match(await denied.first().innerText(), /no staged changes/i);
  await search.press('Enter');
  await dialog
    .getByRole('alert')
    .filter({ hasText: /no staged changes/i })
    .waitFor();
  assert.equal(await review.count(), 0);
  await find('絶対に存在しない候補');
  await dialog.getByText('No matching items', { exact: true }).waitFor();
  await search.press('Enter');
  await dialog.waitFor();
  await search.press('Escape');

  for (const [query, result, location] of [
    ['ファイル app.css', 'app.css', 'app.css:1'],
    ['部品 Status', 'Status', 'Status.tsx:2'],
    ['変数 #123456', '--brand-accent', 'app.css:1'],
  ]) {
    await open();
    const options = await find(query);
    await options.first().getByRole('strong').filter({ hasText: result }).waitFor();
    await search.press('Enter');
    const excerpt = page.getByRole('dialog', { name: 'Source excerpt' });
    await excerpt.getByRole('heading', { name: location }).waitFor();
    await page.keyboard.press('Escape');
    await excerpt.waitFor({ state: 'hidden' });
    await focused(trigger);
  }

  await put('app.css', (await stylesheet()).replace('#123456', '#654321'));
  await open();
  const recentToken = dialog
    .getByRole('listbox', { name: 'Recently used' })
    .getByRole('option', { selected: true })
    .filter({ hasText: '#654321' });
  await recentToken.getByText('--brand-accent', { exact: true }).waitFor();
  await search.press('Enter');
  const updatedToken = page.getByRole('dialog', { name: 'Source excerpt' });
  await updatedToken.getByText(/--brand-accent: #654321/).waitFor();
  await page.keyboard.press('Escape');
  await updatedToken.waitFor({ state: 'hidden' });

  await put(
    'Status.tsx',
    "import React from 'react';\n" +
      '\n'.repeat(14) +
      'export const Status = () => <aside>Moved definition</aside>;\n',
  );
  await open();
  const moved = await find('部品 Status');
  await moved.getByText(/Status\.tsx:16:/).waitFor();
  await search.press('Enter');
  const movedExcerpt = page.getByRole('dialog', { name: 'Source excerpt' });
  await movedExcerpt.getByRole('heading', { name: 'Status.tsx:16' }).waitFor();
  await movedExcerpt.getByText(/Moved definition/).waitFor();
  await page.keyboard.press('Escape');
  await movedExcerpt.waitFor({ state: 'hidden' });

  const draftTrigger = button('Review changes');
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  await page.getByLabel('Writeback mode').selectOption('staged');
  const initial = await source();
  const initialCss = await stylesheet();
  async function stage(value) {
    await width.fill(value);
    await width.press('Enter');
    await draftTrigger.waitFor();
    await open();
    const options = await find('破棄');
    await options.first().getByText('Review staged changes').waitFor();
    assert.equal(await options.first().getAttribute('aria-disabled'), 'false');
    await search.press('Enter');
    await review.waitFor();
    assert.equal(await source(), initial);
    assert.equal(await stylesheet(), initialCss);
  }
  await stage('91');
  await review.locator('pre').first().waitFor();
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Control+k');
  assert.equal(await paletteModal.count(), 0);
  await iframeButton.dispatchEvent('keydown', { key: 'k', ctrlKey: true });
  await review.getByRole('button', { name: 'Close', exact: true }).click();
  await review.waitFor({ state: 'hidden' });
  assert.equal(await paletteModal.count(), 0);
  await focused(trigger);
  await open();
  await find('保存');
  await search.press('Enter');
  await review.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await review.waitFor({ state: 'hidden' });
  assert.equal(await source(), app);
  assert.equal(await stylesheet(), initialCss);
  await stage('96');
  await review.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await review.waitFor({ state: 'hidden' });
  assert.match(await source(), /<header><button style=\{\{width: '80px'\}\}>/);
  assert.match(await stylesheet(), /width:\s*96px\s*;/);
  assert.equal(
    await pollPreview(
      () => frame.locator('footer button').evaluate((element) => getComputedStyle(element).width),
      (value) => value === '96px',
    ),
    '96px',
  );

  const storageKey = await page.evaluate(() => {
    const { workspaceId } = JSON.parse(document.getElementById('editor-config').textContent);
    const key = 'tenaoshi.workspace.v1.' + workspaceId;
    const stored = JSON.parse(localStorage.getItem(key) || '{}');
    stored.pageLayout = {
      active: 0,
      pages: [
        { path: '/', width: 1280 },
        { path: '/second.html', width: 600 },
        { path: '/日本語.html', width: 600 },
      ],
    };
    localStorage.setItem(key, JSON.stringify(stored));
    return 'tenaoshi.command-palette.v1.' + workspaceId;
  });
  await page.reload();
  await ready();
  await open();
  const recents = dialog.getByRole('listbox', { name: 'Recently used' });
  await recents.getByRole('option').first().getByText('Review staged changes').waitFor();
  assert.ok(
    await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).length >= 5, storageKey),
  );
  const pageMatches = await find('ページ second');
  await pageMatches.first().getByText('/second.html', { exact: true }).waitFor();
  await search.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  await frame.getByRole('heading', { name: 'Another page' }).waitFor();
  assert.equal(
    await pollPreview(
      () => page.evaluate((key) => JSON.parse(localStorage.getItem(key))[0], storageKey),
      (id) => id === 'page:/second.html',
    ),
    'page:/second.html',
  );

  async function navigate(query, expectedPath, heading) {
    await open();
    const options = await find(query);
    await options.first().waitFor();
    const pages = options.filter({ has: page.getByText('Page', { exact: true }) });
    assert.equal(await pages.count(), 1, (await options.allInnerTexts()).join('\n'));
    assert.equal(
      await search.getAttribute('aria-activedescendant'),
      await pages.getAttribute('id'),
    );
    await search.press('Enter');
    await dialog.waitFor({ state: 'hidden' });
    await frame.getByRole('heading', { name: heading, exact: true }).waitFor();
    assert.equal(
      await frame.locator('body').evaluate(() => location.pathname),
      '/__tenaoshi_proxy__' + expectedPath,
    );
    assert.equal(
      await page.evaluate((key) => JSON.parse(localStorage.getItem(key))[0], storageKey),
      'page:' + expectedPath,
    );
  }

  await open();
  const secondTitle = await find('Second page');
  await secondTitle.getByText('/second.html', { exact: true }).waitFor();
  assert.equal(
    await secondTitle.filter({ has: page.getByText('Page', { exact: true }) }).count(),
    1,
    (await secondTitle.allInnerTexts()).join('\n'),
  );
  await search.press('Escape');
  await open();
  const home = await find('Fixture home');
  await home.first().waitFor();
  assert.equal(await home.filter({ has: page.getByText('Page', { exact: true }) }).count(), 1);
  await search.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  await ready();
  await navigate('Second page', '/second.html', 'Another page');
  await navigate('ページ /日本語.html', '/%E6%97%A5%E6%9C%AC%E8%AA%9E.html', '日本語のページ');

  await button('Edit / artboard').click();
  await ready();
  await open();
  const cssResult = await find('ファイル app.css');
  await cssResult.first().getByRole('strong').filter({ hasText: 'app.css' }).waitFor();
  await search.press('Enter');
  const cssExcerpt = page.getByRole('dialog', { name: 'Source excerpt' });
  await cssExcerpt.getByRole('heading', { name: 'app.css:1' }).waitFor();
  await page.keyboard.press('Escape');
  await cssExcerpt.waitFor({ state: 'hidden' });
  const history = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), storageKey);
  const previousHistory = await history();
  assert.deepEqual(previousHistory.slice(0, 2), [
    'file:app.css',
    'page:/%E6%97%A5%E6%9C%AC%E8%AA%9E.html',
  ]);

  const annotations = '**/__tenaoshi/api/annotations';
  const isCatalog = (request) =>
    request.method() === 'POST' && request.postDataJSON()?.action === 'command-palette-catalog';
  async function withHeldCatalog(check) {
    let releaseCatalog;
    const heldCatalog = new Promise((resolve) => {
      releaseCatalog = resolve;
    });
    await page.route(annotations, async (route) => {
      if (isCatalog(route.request())) await heldCatalog;
      if (!page.isClosed()) await route.continue();
    });
    try {
      const requested = page.waitForRequest(
        (request) => request.url().endsWith('/__tenaoshi/api/annotations') && isCatalog(request),
      );
      await open();
      await requested;
      await dialog.getByText('Searching project files…', { exact: true }).waitFor();
      await check(releaseCatalog);
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      releaseCatalog();
    }
  }
  const recentJapanesePage = dialog.getByRole('option').filter({ hasText: '日本語ページ' });
  await withHeldCatalog(async (releaseCatalog) => {
    const olderPage = recentJapanesePage;
    await olderPage.waitFor();
    assert.equal(
      await search.getAttribute('aria-activedescendant'),
      null,
      'The earlier history entry must not be selected while the latest entry loads',
    );
    await search.press('Enter');
    assert.ok(await dialog.isVisible());
    assert.deepEqual(await history(), previousHistory);
    assert.equal(
      await frame.locator('body').evaluate(() => location.pathname),
      '/__tenaoshi_proxy__/',
    );

    await search.press('ArrowDown');
    assert.equal(
      await search.getAttribute('aria-activedescendant'),
      await olderPage.getAttribute('id'),
    );
    await search.fill(' ');
    await search.fill('');
    releaseCatalog();
    const latestFile = dialog
      .getByRole('option', { selected: true })
      .filter({ hasText: 'app.css' });
    await latestFile.waitFor();
    await search.press('Enter');
    await cssExcerpt.getByRole('heading', { name: 'app.css:1' }).waitFor();
    assert.deepEqual(await history(), previousHistory);
    await page.keyboard.press('Escape');
    await cssExcerpt.waitFor({ state: 'hidden' });
  });

  await navigate('ページ /日本語.html', '/%E6%97%A5%E6%9C%AC%E8%AA%9E.html', '日本語のページ');
  await button('Edit / artboard').click();
  await ready();
  await open();
  const homeLayer = await find('レイヤー Same label');
  await homeLayer.first().waitFor();
  await search.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  assert.match((await history())[0], /^\["layer","\/",/);
  await button('Edit /second.html artboard').click();
  await frame.getByRole('heading', { name: 'Another page' }).waitFor();
  await withHeldCatalog(async () => {
    await recentJapanesePage.waitFor();
    assert.equal(
      await search.getAttribute('aria-activedescendant'),
      await recentJapanesePage.getAttribute('id'),
    );
    await search.press('Enter');
    await dialog.waitFor({ state: 'hidden' });
    await frame.getByRole('heading', { name: '日本語のページ' }).waitFor();
    assert.equal((await history())[0], 'page:/%E6%97%A5%E6%9C%AC%E8%AA%9E.html');
  });

  await open();
  await find('言語 日本語');
  await search.press('Enter');
  const narrowTrigger = button('コマンドパレット');
  await narrowTrigger.waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'ja');
  await page.setViewportSize({ width: 320, height: 1000 });
  await page.getByLabel('外観', { exact: true }).selectOption('dark');
  await page.locator('.workbench[data-appearance="dark"][data-compact="true"]').waitFor();
  assert.ok(
    await page
      .locator('.workbench-header')
      .evaluate(
        (header) =>
          header.scrollWidth <= header.clientWidth && header.scrollHeight <= header.clientHeight,
      ),
  );
  const releaseTrigger = page.getByRole('button', { name: /^リリース履歴/ });
  const releaseDialog = page.getByRole('dialog', { name: 'リリース履歴', exact: true });
  await releaseTrigger.click();
  await releaseDialog
    .getByRole('combobox', { name: 'リリース', exact: true })
    .selectOption('0.2.0');
  await releaseDialog.getByRole('heading', { name: '破壊的変更' }).waitFor();
  const closeRelease = releaseDialog.getByRole('button', { name: '閉じる', exact: true });
  await closeRelease.press('Control+k');
  assert.equal(await paletteModal.count(), 0);
  await closeRelease.click();
  await releaseDialog.waitFor({ state: 'hidden' });
  await focused(releaseTrigger);
  await narrowTrigger.click();
  const narrowDialog = page.getByRole('dialog', { name: 'コマンドパレット', exact: true });
  await focused(narrowDialog.getByRole('combobox'));
  await page.keyboard.press('Escape');
  await narrowDialog.waitFor({ state: 'hidden' });
  await focused(narrowTrigger);
  assert.deepEqual(errors, []);
  console.log(
    'PASS command palette shortcuts, IME, focus, bilingual search, recents, page and staged review',
  );
} finally {
  await browser?.close();
  await editor?.stop();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
}
