import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { acceptanceDiagnostics } from './acceptance-diagnostics.mjs';
import { captureAcceptance, visualAcceptance } from './acceptance-screenshot.mjs';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';
import { chooseMenuItem, setPreference } from './acceptance-menus.mjs';

const root = await mkdtemp(fileURLToPath(new URL('../.editor-fixture-', import.meta.url)));
const source = `import React from 'react'
import {createRoot} from 'react-dom/client'
import './app.css'
function App(){return <main><div className="origin"><span className="chip" style={{color:'teal'}}>Static child</span></div>
<section className="destination">Receiver</section>
<h1 className="card">Scroll card</h1></main>}
createRoot(document.querySelector('#app')).render(<App/>)
`;
const css =
  '@media (prefers-color-scheme: dark) { body .chip { background:#111 } } .chip { display:block; background:#fff; width:180px; height:50px } .card { margin-top:1100px; margin-bottom:1400px } @media (max-width:480px) { .chip { width:130px } }';
const read = (name = 'App.tsx') => readFile(join(root, name), 'utf8');
const diagnostics = acceptanceDiagnostics();
let vite, editor, browser;
async function runAcceptance() {
  await writeFile(
    join(root, 'index.html'),
    '<html><head></head><body><div id="app"></div><script type="module" src="/App.tsx"></script></body></html>',
  );
  await writeFile(
    join(root, 'Other.tsx'),
    'export default () => <><aside className="chip"/><span className="chip"/></>',
  );
  const implicitCss =
    '@scope { @container (min-width:1px) { :scope > .destination { grid-template-columns:48px 1fr } } }';
  await writeFile(join(root, 'implicit.css'), implicitCss);
  await writeFile(join(root, 'nested.css'), 'main { ' + implicitCss + ' }');
  await writeFile(join(root, 'App.tsx'), source);
  await writeFile(join(root, 'app.css'), css);
  await writeFile(join(root, 'package.json'), '{"type":"module","private":true}');
  vite = await createServer({
    root,
    configFile: false,
    plugins: [
      tenaoshiSourceStamping({ editor: false }),
      {
        name: 'error-with-shared-styles',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (req.url !== '/board-alias') return next();
            res.writeHead(302, { Location: './board-alias/' });
            res.end();
          });
          // Serve a native import without Vite inlining the imported rule.
          server.middlewares.use('/linked.css', (_req, res) => {
            res.writeHead(200, { 'Content-Type': 'text/css' });
            res.end('@import "./tracks.css";');
          });
          server.middlewares.use('/tracks.css', (_req, res) => {
            res.writeHead(200, { 'Content-Type': 'text/css' });
            res.end(
              '@container (min-width:1px) { .destination { grid-template-columns:48px 1fr } }',
            );
          });
          server.middlewares.use('/unavailable', (_req, res) => {
            res.writeHead(503, { 'Content-Type': 'text/html' });
            res.end(
              '<!doctype html><html><head><link rel="stylesheet" href="/app.css"></head><body><span class="chip">Unavailable</span></body></html>',
            );
          });
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } },
  });
  await vite.listen();
  editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch({
    channel: 'chromium',
    args: [
      '--auto-select-tab-capture-source-by-title=Tenaoshi Editor',
      '--auto-accept-this-tab-capture',
    ],
  });
  const context = await browser.newContext({
    locale: 'en-US',
    colorScheme: null,
    viewport: { width: 1500, height: 1000 },
  });
  const page = await context.newPage();
  diagnostics.step('first visit language');
  const firstVisit = await browser.newPage({ locale: 'ja-JP' });
  await diagnostics.observe(firstVisit);
  await firstVisit.goto('http://127.0.0.1:' + editor.server.address().port);
  await firstVisit.locator('select[aria-label="表示言語"]').waitFor({ state: 'attached' });
  diagnostics.step('editor connection');
  await diagnostics.observe(page);
  await firstVisit.close();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  await page.goto('http://127.0.0.1:' + editor.server.address().port);
  const board = page.locator('iframe[title="App preview"]');
  const frame = page.frameLocator('iframe[title="App preview"]');
  const child = frame.locator('.chip');
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const layer = (name) => page.locator('.layer-select').filter({ hasText: name }).last();
  const select = async (name) => {
    await layer(name).click();
    await layer(name).and(page.locator('[aria-pressed=true]')).waitFor();
  };
  const expectFile = async (expected, file) =>
    assert.equal(
      await pollPreview(
        () => read(file),
        (text) => text === expected,
      ),
      expected,
    );
  const jsx = page.getByRole('dialog', { name: 'JSX tools' });
  async function open() {
    await chooseMenuItem(page, 'JSX tools');
    await jsx.locator('fieldset:not([disabled])').waitFor();
  }
  async function apply(name) {
    const before = await read();
    await btn(name).click();
    await jsx.locator('pre').waitFor();
    assert.equal(await read(), before);
    await jsx.getByRole('button', { name: 'Apply changes' }).click();
    await jsx.waitFor({ state: 'hidden' });
  }
  diagnostics.step('initial preview, insertion and workspace');
  await child.waitFor();
  {
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await mkdir(join(root, 'public'), { recursive: true });
    await writeFile(join(root, 'public', 'logo.png'), Buffer.from(png, 'base64'));
    await select('Receiver');
    const assets = page.getByRole('dialog', { name: 'Image assets' });
    let scans = 0;
    const countScans = (request) => {
      if (
        request.method() === 'POST' &&
        request.postData() === JSON.stringify({ action: 'scan-images' })
      )
        scans++;
    };
    page.on('request', countScans);
    await frame.locator('.destination').evaluate((el, png) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(
        new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'dropped.png', {
          type: 'image/png',
        }),
      );
      el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
    }, png);
    await assets.getByText('Save to public/assets/dropped.png', { exact: true }).waitFor();
    await assets.getByAltText('Local preview').evaluate((img) => img.decode());
    const insertImage = assets.getByRole('button', { name: 'Insert image', exact: true });
    assert.ok(await insertImage.isDisabled());
    await assets.getByLabel('Decorative image').check();
    assert.ok(await insertImage.isEnabled());
    await assets.getByRole('button', { name: 'Close' }).click();
    assert.equal(scans, 0, 'dropping a file does not scan the gallery');
    await expectFile(source);
    const paste = (text) =>
      frame.locator('.destination').evaluate((el, text) => {
        const data = new DataTransfer();
        data.setData('text/html', text);
        el.dispatchEvent(
          new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
        );
      }, text);
    await paste('<script>alert(1)</script>');
    await assets.getByRole('alert').waitFor();
    await assets.getByRole('button', { name: 'Close' }).click();
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await context.grantPermissions(['clipboard-write']);
    await page.evaluate(() =>
      navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob(['<strong>Copied</strong>'], { type: 'text/html' }),
        }),
      ]),
    );
    await page.keyboard.press(mod + '+v');
    await assets.getByText('<strong>Copied</strong>', { exact: true }).waitFor();
    await expectFile(source);
    await btn('Insert markup').click();
    const copied = frame.locator('.destination strong');
    await copied.waitFor();
    const origin = await context.newPage();
    await diagnostics.observe(origin);
    await origin.setContent('<strong>Copied</strong>');
    await origin.evaluate(() => window.getSelection().selectAllChildren(document.body));
    await origin.keyboard.press(mod + '+c');
    await diagnostics.observe(page);
    await origin.close();
    await page.bringToFront();
    await select('Receiver');
    await page.keyboard.press(mod + '+v');
    await assets.getByText('<strong>Copied</strong>', { exact: true }).waitFor();
    await assets.getByRole('button', { name: 'Close' }).click();
    await btn('Undo').click();
    await expectFile(source);
    await frame.locator('.destination strong').waitFor({ state: 'detached' });
    await select('Receiver');
    await page.evaluate((png) => {
      const data = new DataTransfer();
      data.items.add(
        new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'logo.png', {
          type: 'image/png',
        }),
      );
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true }));
    }, png);
    assert.ok(await insertImage.isDisabled());
    await assets.getByLabel('Alternative text').fill('Logo');
    await btn('Insert image').click();
    await frame.locator('.destination img[alt="Logo"]').waitFor();
    const embedded = await read();
    assert.ok(embedded.includes('data:image/png;base64,' + png));
    await layer('img').waitFor();
    await select('img');
    assert.equal(scans, 0, 'pasting images and markup does not scan the gallery');
    await btn('Image assets').click();
    await assets.getByRole('button', { name: 'logo.png' }).click();
    assert.equal(scans, 1);
    await btn('Replace image').click();
    await frame.locator('.destination img[src="/logo.png"][alt="Logo"]').waitFor();
    await btn('Undo').click();
    await expectFile(embedded);
    await frame.locator('.destination img[src^="data:"]').waitFor();
    await btn('Undo').click();
    await expectFile(source);
    assert.equal(await readFile(join(root, 'public', 'logo.png'), 'base64'), png);
    await frame.locator('.destination img').waitFor({ state: 'detached' });
    await select('Receiver');
    await btn('Image assets').click();
    const search = assets.getByRole('searchbox');
    await search.waitFor();
    assert.equal(scans, 2);
    await search.fill('missing');
    assert.equal(await assets.locator('.image-grid button').count(), 0);
    await search.fill('LOGO');
    await assets.getByRole('button', { name: 'logo.png' }).click();
    await assets.getByRole('button', { name: 'Close' }).click();
    await expectFile(source);
    assert.equal(scans, 2, 'filtering uses the loaded images');
    page.off('request', countScans);
    await page.reload();
    await child.waitFor();
    console.log('PASS clipboard review, insertion, undo and public asset search');
  }
  await btn('Lock Receiver').click();
  await btn('Hide Scroll card').click();
  await btn('Collapse origin').click();
  await btn('Properties').click();
  await btn('Zoom in').click();
  const zoom = await page.getByLabel('Zoom', { exact: true }).innerText();
  const scroll = page.locator('.canvas-scroll');
  const pan = await scroll.evaluate((el) => {
    el.scrollBy(30, 50);
    return [el.scrollLeft, el.scrollTop];
  });
  await page.reload();
  await btn('Expand origin').waitFor();
  await btn('Lock Receiver').waitFor();
  await btn('Hide Scroll card').waitFor();
  const local = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('tenaoshi.workspace.'))
      .map((k) => JSON.parse(localStorage.getItem(k))),
  );
  assert.equal(local.length, 1);
  assert.ok(
    Object.keys(local[0]).every((k) =>
      ['view', 'compact', 'panels', 'closed', 'arrangement'].includes(k),
    ),
  );
  assert.deepEqual(local[0].arrangement, {
    layers: { shown: true, width: 224, dock: 'left' },
    properties: { shown: false, width: 288, dock: 'right' },
    compact: null,
    split: 'single',
  });
  assert.doesNotMatch(JSON.stringify(local), /token|data:image|sharing|hidden|locked/i);
  assert.equal(await btn('Properties').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.getByLabel('Zoom', { exact: true }).innerText(), zoom);
  assert.deepEqual(await scroll.evaluate((el) => [el.scrollLeft, el.scrollTop]), pan);
  await btn('Expand origin').click();
  await btn('Properties').click();
  await btn('Fit').click();
  console.log('PASS workspace pan, zoom, panel and layer state');
  // Exercise the whole keyboard path, including a filter that hides the selection.
  diagnostics.step('responsive panels, staging, apply and Undo');
  for (const size of [320, 600, 1500]) {
    await page.setViewportSize({ width: size, height: 1000 });
    for (const lang of ['ja', 'en']) {
      const ja = lang === 'ja';
      const captureNarrow = visualAcceptance && size === 320 && ja;
      const label = (en, jp) => (ja ? jp : en);
      await setPreference(page, /^(Editor language|表示言語)$/, lang);
      await page.locator('html[lang=' + lang + ']').waitFor();
      if (captureNarrow) await setPreference(page, '外観', 'dark');
      const layers = btn(label('Layers', 'レイヤー'));
      const properties = btn(label('Properties', 'プロパティ'));
      const reveal = async (button) => {
        if ((await button.getAttribute('aria-expanded')) !== 'true') await button.press('Enter');
      };
      await reveal(layers);
      const filter = page.getByLabel(label('Filter layers', 'レイヤーを検索'), { exact: true });
      const options = page.locator('.layer-options');
      await options.locator('summary').press('Enter');
      await options.getByRole('checkbox').press('Space');
      assert.ok(await options.getByRole('checkbox').isChecked());
      await options.getByRole('checkbox').press('Space');
      await options.locator('summary').press('Enter');
      await filter.fill('Static child');
      await layer('Static child').press('Enter');
      await layer('Static child').and(page.locator('[data-primary=true]')).waitFor();
      await filter.fill('Receiver');
      await layer('Static child').waitFor({ state: 'hidden' });
      await page.locator('.layer-current').press('Enter');
      await layer('Static child').and(page.locator(':focus')).waitFor();
      assert.equal(await filter.inputValue(), '');
      // No filter or expansion change is needed on the second reveal.
      await page.locator('.layer-current').press('Enter');
      await layer('Static child').and(page.locator(':focus')).waitFor();
      // With no filter, only expanding the parent can remount the selected row.
      const collapseOrigin = btn(label('Collapse origin', '折りたたむ origin'));
      await collapseOrigin.press('Enter');
      await layer('Static child').waitFor({ state: 'hidden' });
      assert.equal(await filter.inputValue(), '');
      await page.locator('.layer-current').press('Enter');
      await layer('Static child').and(page.locator(':focus')).waitFor();
      assert.equal(await collapseOrigin.getAttribute('aria-expanded'), 'true');
      await reveal(properties);
      const overview = page.locator('.property-overview');
      await overview.filter({ hasText: 'app.css' }).waitFor();
      assert.match(await overview.innerText(), ja ? /適用元/ : /Source/);
      assert.match(await overview.innerText(), ja ? /保存先/ : /Save to/);
      for (const text of ja
        ? ['ファイル', '影響範囲', '複数の要素で共有']
        : ['File', 'Impact', 'Shared']) {
        await overview.getByText(text, { exact: true }).waitFor();
      }
      const saveMode = page.getByLabel(label('Writeback mode', '保存方法'), { exact: true });
      await saveMode.selectOption('staged');
      const field = page.getByRole('textbox', { name: label('Width', '幅'), exact: true });
      await field.fill('201');
      await field.press('Enter');
      const changes = btn(label('Review changes', '変更を確認'));
      await changes.waitFor();
      await properties.press('Enter');
      await reveal(layers);
      assert.equal(await layer('Static child').getAttribute('aria-pressed'), 'true');
      await reveal(properties);
      assert.equal(await read('app.css'), css);
      assert.ok(
        await page
          .locator('.workbench-header')
          .evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),
        lang + ' header at ' + size,
      );
      const undo = btn(label('Undo', '元に戻す'));
      assert.ok(await undo.isDisabled());
      if (size === 1500 && !ja) {
        await frame.locator('main').evaluate((el) => {
          for (const path of ['/pricing', '/untouched', '//example.org', '/private?secret=true']) {
            const a = document.createElement('a');
            a.href = path;
            a.hidden = true;
            el.append(a);
          }
        });
        await page.route('**/pricing', async (route) => {
          const response = await route.fetch();
          await route.fulfill({
            response,
            body: (await response.text()).replace(
              '</head>',
              '<style>body .chip { width:99px !important }</style></head>',
            ),
          });
        });
      }
      await changes.press('Enter');
      const dialog = page.getByRole('dialog', { name: label('Source changes', 'ソースの変更') });
      await dialog.locator('pre').filter({ hasText: '201px' }).waitFor();
      if (captureNarrow) {
        await page.locator('.workbench[data-appearance=dark]').waitFor();
        await captureAcceptance(page, 'narrow-ja-dark');
      }
      if (size === 1500 && !ja) {
        const picker = dialog.locator('.page-impact');
        await picker.getByText(/Not visited.*pricing/).waitFor();
        assert.equal(await picker.locator('iframe').count(), 0);
        assert.doesNotMatch(await picker.innerText(), /secret|example.org/);
        await picker.getByLabel('Width (px)').fill('768');
        const compare = picker.getByRole('button', { name: 'Compare page', exact: true });
        await compare.click();
        const pairs = picker.locator('.impact-page');
        await pairs
          .first()
          .getByText(/1 changed among 1 checked/)
          .waitFor();
        assert.match(await pairs.first().innerText(), /180px → 201px/);
        await picker.getByLabel('Page candidate').selectOption({ label: '/pricing' });
        await compare.click();
        await pairs
          .nth(1)
          .getByText(/0 changed among 1 checked/)
          .waitFor();
        for (const [i, expected] of [
          [0, ['180px', '201px']],
          [1, ['99px', '99px']],
        ]) {
          for (const j of [0, 1]) {
            assert.equal(
              await pairs
                .nth(i)
                .locator('iframe')
                .nth(j)
                .contentFrame()
                .locator('.chip')
                .evaluate((el) => getComputedStyle(el).width),
              expected[j],
            );
          }
        }
        assert.match(await picker.innerText(), /Not visited.*untouched/);
        assert.equal(await read('app.css'), css);
        const failedPage = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname.endsWith('/unavailable') && response.status() === 503,
        );
        await picker.getByLabel('Page path').fill('/unavailable');
        await compare.click();
        // The comparison can remove the failed iframe before Playwright can read its response body.
        const unavailable = await page.request.get((await failedPage).url());
        assert.equal(unavailable.status(), 503);
        assert.match(await unavailable.text(), /class="chip"/);
        await pairs.nth(2).locator('[role=alert], .css-pair:visible').first().waitFor();
        assert.equal(await pairs.nth(2).locator('.css-pair:visible').count(), 0);
        await pairs
          .nth(2)
          .getByRole('alert')
          .filter({ hasText: 'Unverified' })
          .waitFor({ timeout: 20000 });
        assert.doesNotMatch(await pairs.nth(2).innerText(), /0 changed/);
        assert.equal(await read('app.css'), css);
        await page.unroute('**/pricing');
        console.log('PASS isolated multi-page impact with a local override');
      }
      await dialog
        .getByRole('button', { name: label('Apply changes', '変更を適用'), exact: true })
        .press('Enter');
      await dialog.waitFor({ state: 'hidden' });
      await expectFile(css.replace('180px', '201px'), 'app.css');
      await undo.and(page.locator(':enabled')).press('Enter');
      await expectFile(css, 'app.css');
      await saveMode.selectOption('instant');
      if (captureNarrow) await setPreference(page, '外観', 'system');
      // Leave the persisted compact panel closed for the reload check below.
      if (size <= 600) await properties.press('Enter');
      console.log('PASS keyboard layer selection, width, staged review and Undo', lang, size);
    }
  }
  await select('Receiver');
  const details = page.locator('.property-details');
  await frame.locator('.destination').evaluate((el) => {
    const peer = document.createElement('aside');
    peer.className = 'destination';
    peer.id = 'peer';
    el.after(peer);
  });
  await details.locator('> summary').click();
  await details.getByText('Check impact · .destination · Base').click();
  await details.getByText(/2 class matches/).waitFor();
  await details.getByText('App.tsx:5').waitFor();
  await expectFile(css, 'app.css');
  await details.locator('> summary').click();
  await frame.locator('#peer').evaluate((el) => el.remove());
  await select('Static child');
  const color = () => child.evaluate((el) => getComputedStyle(el).color);
  const originalColor = await color();
  const originalChipStamp = await child.getAttribute('data-source');
  assert.ok(originalChipStamp);
  const compare = btn('Compare viewports');
  await compare.click();
  const mirror = page.frameLocator('.comparison-board iframe').first().locator('.chip');
  // Media emulation overrides the iframe's inherited preference and masks regressions.
  const colorScheme = await page.evaluate(() =>
    matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  );
  const expected = colorScheme === 'dark' ? 'rgb(17, 17, 17)' : 'rgb(255, 255, 255)';
  for (const theme of ['dark', 'light', 'system']) {
    await setPreference(page, 'Editor appearance', theme);
    const appearance = theme === 'system' ? colorScheme : theme;
    await page.locator('.workbench[data-appearance="' + appearance + '"]').waitFor();
    for (const preview of [child, mirror]) {
      assert.equal(
        await pollPreview(
          () => preview.evaluate((el) => getComputedStyle(el).backgroundColor),
          (value) => value === expected,
          { timeout: 1500 },
        ),
        expected,
      );
    }
    assert.equal(await color(), originalColor);
    assert.equal(await read(), source);
    assert.equal(await read('app.css'), css);
  }
  await compare.click();
  console.log('PASS live and comparison previews follow the OS color scheme');
  diagnostics.step('multiple boards and appearance');
  const settings = page.getByRole('dialog', { name: 'Page boards' });
  await chooseMenuItem(page, 'Page boards');
  await settings.getByLabel('Path 1').fill('/');
  await settings.getByLabel('Width 1').fill('520');
  await settings.getByLabel('Height 1').fill('480');
  await settings.getByLabel('Appearance 1').selectOption('light');
  await settings.getByLabel('Path 2').fill('/pricing');
  await settings.getByLabel('Width 2').fill('390');
  await settings.getByLabel('Height 2').fill('640');
  await settings.getByLabel('Appearance 2').selectOption('dark');
  await settings.getByRole('button', { name: 'Add board' }).click();
  await settings.getByLabel('Path 3').fill('/pricing');
  const hasBoardFocus = (name) =>
    settings.getByRole('radio', { name }).evaluate((radio) => radio === document.activeElement);
  await settings.getByRole('button', { name: 'Move Board 3 left' }).press('Enter');
  assert.equal(await hasBoardFocus('Edit Board 2'), true);
  await settings.getByRole('button', { name: 'Move Board 2 left' }).press('Enter');
  assert.equal(await hasBoardFocus('Edit Board 1'), true);
  assert.equal(await settings.getByRole('radio', { name: 'Edit Board 2' }).isChecked(), true);
  await settings.getByRole('button', { name: 'Remove Board 1' }).press('Enter');
  assert.equal(await hasBoardFocus('Edit Board 1'), true);
  assert.equal(await settings.getByRole('radio', { name: 'Edit Board 1' }).isChecked(), true);
  await btn('Apply boards').click();
  const checkBoard = async (target, value) =>
    assert.equal(
      await pollPreview(
        () =>
          target.evaluate((el) =>
            [
              location.pathname.replace('/__tenaoshi_proxy__', ''),
              innerWidth,
              innerHeight,
              getComputedStyle(el).backgroundColor,
            ].join('|'),
          ),
        (actual) => actual === value,
      ),
      value,
    );
  const homeBoard = '/|520|480|rgb(255, 255, 255)';
  const pricingBoard = '/pricing|390|640|rgb(17, 17, 17)';
  await checkBoard(child, homeBoard);
  await checkBoard(mirror, pricingBoard);
  await setPreference(page, 'Editor appearance', 'dark');
  await checkBoard(child, homeBoard);
  await checkBoard(mirror, pricingBoard);
  if (visualAcceptance) {
    await page.locator('.workbench[data-appearance=dark]').waitFor();
    await captureAcceptance(page, 'boards-dark');
  }
  await setPreference(page, 'Editor appearance', 'system');
  const stageBoardText = async () => {
    await select('Static child');
    await page.getByLabel('Writeback mode').selectOption('staged');
    await page.getByRole('textbox', { name: 'Text content', exact: true }).fill('Board draft');
    const started = await page.evaluate(() => performance.timeOrigin + performance.now());
    await btn('Apply text').click();
    assert.equal(
      await pollPreview(
        () => child.textContent(),
        (value) => value === 'Board draft',
      ),
      'Board draft',
    );
    return started;
  };
  const discardBoardText = async () => {
    await btn('Review changes').click();
    await btn('Discard changes').click();
    assert.equal(
      await pollPreview(
        () => child.textContent(),
        (value) => value === 'Static child',
      ),
      'Static child',
    );
    await page.getByLabel('Writeback mode').selectOption('instant');
  };
  await stageBoardText();
  assert.equal(await mirror.textContent(), 'Static child');
  await discardBoardText();
  console.log('PASS staged text skips a different page with the same source');

  diagnostics.step('board movement, persistence and guides');
  await select('Static child');
  await btn('Zoom in').click();
  await scroll.evaluate((el) => el.scrollBy(10, 10));
  const grip = btn('Move board 1');
  await grip.scrollIntoViewIfNeeded();
  const startGrip = await grip.boundingBox();
  await page.mouse.move(startGrip.x + 8, startGrip.y + 8);
  await page.mouse.down();
  await page.mouse.move(startGrip.x + 43, startGrip.y + 53, { steps: 5 });
  await page.mouse.up();
  const movedGrip = await grip.boundingBox();
  assert.ok(
    Math.abs(movedGrip.x - startGrip.x - 35) < 2 && Math.abs(movedGrip.y - startGrip.y - 45) < 2,
    JSON.stringify({ startGrip, movedGrip }),
  );
  const savedPoint = await grip.getAttribute('title');
  await btn('Move board 2').press('Shift+ArrowDown');
  assert.match(await btn('Move board 2').getAttribute('title'), /Y 10$/);
  await layer('Static child').and(page.locator('[aria-pressed=true]')).waitFor();
  await btn('Edit /pricing artboard').click();
  await checkBoard(child, pricingBoard);
  await page
    .locator('.artboard-group[data-editing=true] .artboard-label')
    .getByText('/pricing', { exact: true })
    .waitFor();
  await select('Static child');
  await page.reload();
  await checkBoard(child, pricingBoard);
  await checkBoard(mirror, homeBoard);
  assert.equal(await grip.getAttribute('title'), savedPoint);
  await chooseMenuItem(page, 'Reset positions');
  assert.match(await grip.getAttribute('title'), /X 0 Y 0$/);
  await checkBoard(child, pricingBoard);
  await expectFile(source);
  await expectFile(css, 'app.css');
  if (visualAcceptance) {
    assert.deepEqual(errors, []);
    return;
  }
  // Equal-sized boards change origin without triggering ResizeObserver.
  await chooseMenuItem(page, 'Page boards');
  await settings.getByLabel('Width 1').fill('390');
  await settings.getByLabel('Height 1').fill('640');
  await btn('Apply boards').click();
  await checkBoard(child, pricingBoard);
  for (const direction of ['vertical', 'horizontal'])
    await btn('Draw ' + direction + ' guide').press('Enter');
  const checkOrigin = async () => {
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    const offsets = await scroll.evaluate((scene) => {
      const box = scene.getBoundingClientRect();
      const frame = scene.querySelector('.artboard-frame').getBoundingClientRect();
      return ['x', 'y'].flatMap((axis) => {
        const prop = axis === 'x' ? 'left' : 'top';
        const origin = frame[prop] - box[prop];
        const middle = origin + frame[axis === 'x' ? 'width' : 'height'] / 2;
        const zero = document.querySelector('.guide-rail[data-axis=' + axis + '] [data-zero]');
        const guide = document.querySelector('.canvas-guide[data-axis=' + axis + ']');
        return [parseFloat(zero?.style[prop]) - origin, parseFloat(guide?.style[prop]) - middle];
      });
    });
    assert.ok(
      offsets.every((delta) => Math.abs(delta) <= 1),
      JSON.stringify(offsets),
    );
  };
  await page.locator('.canvas-guide[data-axis=y]').waitFor();
  await checkOrigin();
  const handle = await btn('Move board 2').boundingBox();
  await page.mouse.move(handle.x + 8, handle.y + 8);
  await page.mouse.down();
  await page.mouse.move(handle.x + 28, handle.y + 38, { steps: 4 });
  await checkOrigin();
  await page.mouse.up();
  await checkOrigin();
  await btn('Edit / artboard').click();
  await checkBoard(child, '/|390|640|rgb(255, 255, 255)');
  await checkOrigin();
  for (const axis of ['x', 'y'])
    await page.locator('.canvas-guide[data-axis=' + axis + ']').press('Delete');
  diagnostics.step('page impact candidates by route and width');
  {
    // Keep the light and dark 390px boards. Edit at 700px to target the base CSS rule.
    await chooseMenuItem(page, 'Page boards');
    await settings.getByLabel('Path 2').fill('/');
    await btn('Add board').click();
    await settings.getByLabel('Path 3').fill('/');
    await settings.getByLabel('Width 3').fill('700');
    await settings.getByRole('radio', { name: 'Edit Board 3', exact: true }).check();
    await btn('Apply boards').click();
    await settings.waitFor({ state: 'hidden' });
    assert.equal(
      await pollPreview(
        () => child.evaluate((el) => el.offsetWidth),
        (w) => w === 180,
      ),
      180,
    );
    await select('Static child');
    await page.locator('.property-overview').filter({ hasText: 'app.css' }).waitFor();
    const saveMode = page.getByLabel('Writeback mode');
    await saveMode.selectOption('staged');
    const field = page.getByRole('textbox', { name: 'Width', exact: true });
    await field.fill('155');
    await field.press('Enter');
    await btn('Review changes').click();
    const picker = page.getByRole('dialog', { name: 'Source changes' }).locator('.page-impact');
    const candidates = picker.getByLabel('Page candidate');
    await candidates.waitFor();
    assert.deepEqual(
      (await candidates.locator('option').allTextContents()).filter((label) =>
        label.startsWith('/ · '),
      ),
      ['/ · 390px', '/ · 700px'],
    );
    await candidates.selectOption({ label: '/ · 390px' });
    const size = picker.getByLabel('Width (px)');
    assert.equal(await size.inputValue(), '390');
    await size.fill('768');
    await candidates.selectOption({ label: '/' });
    assert.equal(await size.inputValue(), '768');
    await btn('Discard changes').click();
    await saveMode.selectOption('instant');
    await expectFile(css, 'app.css');
    console.log('PASS page impact deduplicates themes, retains widths and preserves manual width');
  }
  await chooseMenuItem(page, 'Page boards');
  await btn('Exit page boards').click();
  await page.locator('.comparison-board').waitFor({ state: 'detached' });
  await select('Static child');
  console.log('PASS independent board layout, preferences, switching, restoration and reset');
  await compare.click();
  await mirror.evaluate((el) => {
    const observer = new MutationObserver(() => {
      if (el.textContent !== 'Board draft') return;
      el.dataset.previewArrival = String(performance.timeOrigin + performance.now());
      observer.disconnect();
    });
    observer.observe(el, { childList: true, characterData: true, subtree: true });
  });
  const boardEditStarted = await stageBoardText();
  assert.equal(
    await pollPreview(
      () => mirror.textContent(),
      (value) => value === 'Board draft',
    ),
    'Board draft',
  );
  const elapsed = Number(await mirror.getAttribute('data-preview-arrival')) - boardEditStarted;
  assert.ok(Number.isFinite(elapsed) && elapsed >= 0);
  await discardBoardText();
  assert.equal(
    await pollPreview(
      () => mirror.textContent(),
      (value) => value === 'Static child',
    ),
    'Static child',
  );
  assert.equal(await read(), source);
  console.log('PASS same-page staged text and discard; editor to comparison board: %d ms', elapsed);
  await stageBoardText();
  assert.equal(
    await pollPreview(
      () => mirror.textContent(),
      (value) => value === 'Board draft',
    ),
    'Board draft',
  );
  const mirrorUrl = await mirror.evaluate((element) => element.ownerDocument.URL);
  await Promise.all([
    page.waitForEvent('framenavigated', (preview) => preview.url() === mirrorUrl),
    mirror.evaluate((element) => element.ownerDocument.defaultView.location.reload()),
  ]);
  assert.equal(
    await pollPreview(
      () => mirror.textContent(),
      (value) => value === 'Static child',
    ),
    'Static child',
  );
  await discardBoardText();
  console.log('PASS a reloaded comparison board contains only the source text');

  await compare.click();
  {
    diagnostics.step('scoped canvas resize across real board widths');
    const responsiveCss =
      css +
      [
        '@media (min-width:480px) { .chip { width:200px } }',
        '@media (min-width:550px) { span.chip { height:70px } }',
        '@media (min-width:800px) { .chip { width:300px } }',
      ].join('');
    await writeFile(join(root, 'app.css'), responsiveCss);
    await writeFile(join(root, 'resize.module.css'), '.moduleButton { width:140px; height:30px }');
    const resizeSource = source
      .replace("import './app.css'", "import './app.css'\nimport resize from './resize.module.css'")
      .replace(
        '<h1 className="card">',
        '<button>New rule target</button><button className={resize.moduleButton}>Module target</button><button className="shared-resize" style={{width:140}}>Inline target</button><button className="shared-resize">Inline sibling</button><h1 className="card">',
      );

    await chooseMenuItem(page, 'Page boards');
    await settings.getByLabel('Path 1').fill('/board-alias/');
    await settings.getByLabel('Width 1').fill('600');
    await settings.getByLabel('Height 1').fill('480');
    await settings.getByLabel('Path 2').fill('/board-alias');
    await settings.getByLabel('Width 2').fill('500');
    await settings.getByLabel('Height 2').fill('480');
    await btn('Add board').click();
    await settings.getByLabel('Path 3').fill('/board-alias/');
    await settings.getByLabel('Width 3').fill('900');
    await settings.getByLabel('Height 3').fill('480');
    await btn('Add board').click();
    await settings.getByLabel('Path 4').fill('/board-alias/');
    await settings.getByLabel('Width 4').fill('450');
    await settings.getByLabel('Height 4').fill('480');
    await settings.getByRole('radio', { name: 'Edit Board 1', exact: true }).check();
    await btn('Apply boards').click();
    const resizeBoard = (boardWidth) =>
      page
        .frameLocator(`.comparison-board iframe[style*="width: ${boardWidth}px"]`)
        .locator('.chip');
    const narrow = resizeBoard(500);
    const wide = resizeBoard(900);
    const dimensionsOf = (preview) =>
      preview.evaluate((element) => [element.offsetWidth, element.offsetHeight].join('x'));
    const expectDimensions = async (preview, dimensions) =>
      assert.equal(
        await pollPreview(
          () => dimensionsOf(preview),
          (value) => value === dimensions,
        ),
        dimensions,
      );
    await expectDimensions(child, '200x70');
    await expectDimensions(narrow, '200x50');
    await expectDimensions(wide, '300x70');
    const otherQuery = resizeBoard(450);
    await otherQuery.evaluate((element) => {
      const view = element.ownerDocument.defaultView;
      view.history.replaceState(null, '', '?other=1');
    });
    assert.equal(
      await narrow.evaluate((el) =>
        el.ownerDocument.location.pathname.split('/').slice(-2).join('/'),
      ),
      'board-alias/',
    );
    await stageBoardText();
    assert.equal(
      await pollPreview(
        () => narrow.textContent(),
        (value) => value === 'Board draft',
      ),
      'Board draft',
    );
    assert.equal(await otherQuery.textContent(), 'Static child');
    await discardBoardText();
    assert.equal(
      await pollPreview(
        () => narrow.textContent(),
        (value) => value === 'Static child',
      ),
      'Static child',
    );
    await select('Static child');
    const handle = btn('Resize from the bottom-right edge').and(page.locator(':enabled'));
    await handle.click({ trial: true });
    const handleBox = await handle.boundingBox();
    assert.ok(handleBox);
    const scale = await board.evaluate(
      (element) => new DOMMatrix(getComputedStyle(element).transform).a,
    );
    const x = handleBox.x + handleBox.width / 2;
    const y = handleBox.y + handleBox.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 24 * scale, y + 20 * scale, { steps: 4 });
    try {
      const size = await pollPreview(
        () => dimensionsOf(child),
        (value) => value !== '200x70',
      );
      const [width, height] = size.split('x').map(Number);
      assert.ok(Math.abs(width - 224) <= 1 && Math.abs(height - 90) <= 1, size);
      await expectDimensions(narrow, `${width}x50`);
      await expectDimensions(wide, `300x${height}`);
      await expectDimensions(otherQuery, '130x50');
    } finally {
      await page.keyboard.press('Escape');
      await page.mouse.up();
    }
    await expectDimensions(child, '200x70');
    await expectDimensions(narrow, '200x50');
    await expectDimensions(wide, '300x70');
    const sourceResizeCss = responsiveCss + '.shared-resize { width:100px }';
    await writeFile(join(root, 'app.css'), sourceResizeCss);
    await writeFile(join(root, 'App.tsx'), resizeSource);
    await frame.getByRole('button', { name: 'New rule target', exact: true }).waitFor();
    for (const name of ['New rule target', 'Module target', 'Inline target']) {
      const selected = frame.getByRole('button', { name, exact: true });
      const matchingFrame = page.frameLocator('.comparison-board iframe[style*="width: 500px"]');
      const matching = matchingFrame.getByRole('button', { name, exact: true });
      const sibling = matchingFrame.getByRole('button', { name: 'Inline sibling', exact: true });
      const widthOf = (target) => target.evaluate((element) => element.offsetWidth);
      const originalWidth = await widthOf(matching);
      await select(name);
      const resize = btn('Resize from the right edge').and(page.locator(':enabled'));
      await resize.hover();
      const box = await resize.boundingBox();
      assert.ok(box);
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 24 * scale, y, { steps: 4 });
      try {
        const observedWidth = await pollPreview(
          () => widthOf(selected),
          (width) => width > originalWidth,
        );
        assert.ok(observedWidth > originalWidth, name);
        assert.equal(
          await pollPreview(
            () => widthOf(matching),
            (width) => width === observedWidth,
          ),
          observedWidth,
          name,
        );
        assert.equal(await widthOf(sibling), 100);
      } finally {
        await page.keyboard.press('Escape');
        await page.mouse.up();
      }
      assert.equal(
        await pollPreview(
          () => widthOf(matching),
          (width) => width === originalWidth,
        ),
        originalWidth,
        name,
      );
    }
    await expectFile(resizeSource, 'App.tsx');
    await expectFile(sourceResizeCss, 'app.css');
    await writeFile(join(root, 'app.css'), css);
    await writeFile(join(root, 'App.tsx'), source);
    await rm(join(root, 'resize.module.css'));
    await chooseMenuItem(page, 'Page boards');
    await btn('Exit page boards').click();
    await page.locator('.comparison-board').waitFor({ state: 'detached' });
    console.log('PASS corner resize preserves the wider rule and previews each axis separately');
  }
  diagnostics.step('viewport presets and source drafts');
  const viewport = async (name) => {
    await page.getByRole('combobox', { name: 'Viewport', exact: true }).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  const dimensions = () => frame.locator('html').evaluate(() => [innerWidth, innerHeight]);
  const sizesDialog = page.getByRole('dialog', { name: 'Viewport sizes' });
  const openSizes = () => chooseMenuItem(page, 'Viewport sizes');
  const sizeName = sizesDialog.getByLabel('Size name');
  const beforeSizes = await read();
  const otherTab = await context.newPage();
  await diagnostics.observe(otherTab);
  otherTab.setDefaultTimeout(10000);
  await otherTab.goto(page.url());
  const otherViewport = otherTab.getByRole('combobox', { name: 'Viewport', exact: true });
  await otherViewport.waitFor();
  await diagnostics.observe(page);
  await page.bringToFront();
  await openSizes();
  await sizeName.fill('Desktop');
  assert.ok(await btn('Save and use').isDisabled());
  await sizeName.fill('Counter');
  await sizesDialog.getByLabel('Width (px)').fill('239');
  assert.ok(await btn('Save and use').isDisabled());
  await sizesDialog.getByLabel('Width (px)').fill('410');
  await sizesDialog.getByLabel('Height (px)').fill('710');
  await page.evaluate(() => {
    window.originalSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function () {
      throw new DOMException('Quota', 'QuotaExceededError');
    };
  });
  await btn('Save and use').click();
  await sizesDialog.getByRole('alert').filter({ hasText: 'Could not save' }).waitFor();
  assert.equal(await sizeName.inputValue(), 'Counter');
  await page.evaluate(() => {
    Storage.prototype.setItem = window.originalSet;
  });
  await btn('Save and use').click();
  assert.deepEqual(await dimensions(), [410, 710]);
  await page.reload();
  await select('Static child');
  assert.deepEqual(await dimensions(), [410, 710]);
  await openSizes();
  await sizeName.fill('Kiosk');
  await sizesDialog.getByLabel('Width (px)').fill('400');
  await btn('Update and use').click();
  await diagnostics.observe(otherTab);
  await otherTab.bringToFront();
  await otherViewport.click();
  await otherTab.getByRole('option', { name: 'Tablet', exact: true }).click();
  await chooseMenuItem(otherTab, 'Viewport sizes');
  const otherDialog = otherTab.getByRole('dialog', { name: 'Viewport sizes' });
  await otherDialog.getByRole('option', { name: /Kiosk/ }).waitFor({ state: 'attached' });
  await otherDialog.getByLabel('Size name').fill('Counter');
  await otherDialog.getByRole('button', { name: 'Save and use' }).click();
  await otherDialog.waitFor({ state: 'detached' });
  await chooseMenuItem(otherTab, 'Viewport sizes');
  await otherDialog.getByLabel('Project sizes').selectOption({ index: 1 });
  await otherDialog.getByLabel('Width (px)').fill('401');
  await otherDialog.getByRole('button', { name: 'Update and use' }).click();
  await diagnostics.observe(page);
  await page.bringToFront();
  assert.deepEqual(await pollPreview(dimensions, (d) => d[0] === 401), [401, 710]);
  await diagnostics.observe(otherTab);
  await otherTab.bringToFront();
  await chooseMenuItem(otherTab, 'Viewport sizes');
  await otherDialog.getByLabel('Width (px)').fill('400');
  await otherDialog.getByRole('button', { name: 'Update and use' }).click();
  await otherDialog.waitFor({ state: 'detached' });
  await diagnostics.observe(page);
  await page.bringToFront();
  await page.reload();
  await select('Static child');
  await viewport('Desktop');
  await viewport('Kiosk');
  assert.deepEqual(await dimensions(), [400, 710]);
  assert.equal(await read(), beforeSizes);
  await expectFile(css, 'app.css');
  const writeWidth = async (value) => {
    await width.fill(String(value));
    await width.press('Enter');
    assert.equal(
      await pollPreview(
        () => child.evaluate((el) => el.offsetWidth),
        (n) => n === value,
      ),
      value,
    );
    assert.equal(await layer('Static child').getAttribute('aria-pressed'), 'true');
  };
  await writeWidth(153);
  assert.match(await read('app.css'), /max-width:480px[\s\S]*153px/);
  await btn('Undo').click();
  await expectFile(css, 'app.css');
  await btn('Rotate viewport').click();
  assert.deepEqual(await dimensions(), [710, 400]);
  await openSizes();
  await sizesDialog.getByLabel('Project sizes').selectOption({ index: 2 });
  assert.equal(await sizeName.inputValue(), 'Counter');
  await sizesDialog.getByRole('button', { name: 'Delete', exact: true }).click();
  assert.deepEqual(await dimensions(), [710, 400]);
  await openSizes();
  assert.equal(await sizeName.inputValue(), 'Kiosk');
  assert.equal(await sizesDialog.locator('option').filter({ hasText: 'Counter' }).count(), 0);
  const removedId = await sizesDialog.getByLabel('Project sizes').inputValue();
  await sizeName.fill('Restored');
  await sizesDialog.getByLabel('Width (px)').fill('431');
  await sizesDialog.getByLabel('Height (px)').fill('723');
  await diagnostics.observe(otherTab);
  await otherTab.bringToFront();
  await chooseMenuItem(otherTab, 'Viewport sizes');
  await otherDialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await otherViewport.filter({ hasText: 'Desktop' }).waitFor();
  await diagnostics.observe(page);
  await page.bringToFront();
  await sizesDialog.getByRole('status').filter({ hasText: 'deleted in another tab' }).waitFor();
  assert.equal(await sizesDialog.getByLabel('Project sizes').inputValue(), '');
  assert.equal(await sizeName.inputValue(), 'Restored');
  assert.equal(await sizesDialog.getByRole('button', { name: 'Delete', exact: true }).count(), 0);
  await btn('Save and use').click();
  assert.deepEqual(await dimensions(), [431, 723]);
  await openSizes();
  assert.notEqual(await sizesDialog.getByLabel('Project sizes').inputValue(), removedId);
  assert.equal(await sizeName.inputValue(), 'Restored');
  await sizesDialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await otherTab.close();
  await page.bringToFront();
  await openSizes();
  assert.equal(await sizesDialog.locator('option').filter({ hasText: 'Kiosk' }).count(), 0);
  await sizesDialog.getByLabel('Device sizes (CSS px)').selectOption('compact');
  assert.deepEqual(await dimensions(), [320, 568]);
  assert.equal(await read(), beforeSizes);
  await expectFile(css, 'app.css');
  await viewport('iPhone 14');
  await select('Static child');
  assert.deepEqual(await dimensions(), [390, 844]);
  console.log(
    'PASS named viewport validation, restore, update, CSS override, rotation and deletion',
  );
  await child.evaluate((el) => {
    const extra = document.createElement('aside');
    extra.hidden = true;
    extra.className = 'chip';
    extra.id = 'also';
    el.after(extra);
  });
  await details.locator('> summary').click();
  await details.locator('.shared-impact summary').click();
  await details.getByText(/390px · 2 class matches/).waitFor();
  const detailsSites = details.locator('.shared-impact').getByText('Other.tsx:1', { exact: true });
  await detailsSites.first().waitFor();
  assert.equal(await detailsSites.count(), 2);
  await details.locator('> summary').click();
  await frame.locator('#also').evaluate((el) => el.remove());
  await expectFile(css, 'app.css');
  await writeWidth(155);
  assert.match(await read('app.css'), /max-width:480px[\s\S]*155px/);
  await btn('Undo').click();
  await expectFile(css, 'app.css');
  await select('Static child');
  await btn('Rotate viewport').click();
  assert.deepEqual(await dimensions(), [844, 390]);
  await writeWidth(210);
  assert.match(await read('app.css'), /210px[\s\S]*max-width:480px[\s\S]*130px/);
  await btn('Undo').click();
  await expectFile(css, 'app.css');
  await viewport('Desktop');
  await select('Static child');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(page.url()).origin,
  });
  const history = page.locator('.session-history');
  const fullSize = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 800 });
  await history.locator('summary').click();
  const header = await page.locator('.workbench-header').boundingBox();
  const panel = await history.locator('section[aria-label="Session history"]').boundingBox();
  assert.ok(panel.y >= header.y + header.height, 'History must clear the wrapped header');
  await btn('Properties').click({ trial: true });
  await btn('Settings').click({ trial: true });
  await history.locator('summary').click();
  await page.setViewportSize(fullSize);
  const mode = page.getByLabel('Writeback mode');
  await mode.selectOption('staged');
  await width.fill('201');
  await width.press('Enter');
  await history.locator('summary').click();
  const draft = history.locator('[aria-label="Unapplied draft"]');
  await draft.locator('pre').filter({ hasText: '201px' }).waitFor();
  for (const theme of ['dark', 'light']) {
    await setPreference(page, 'Editor appearance', theme);
    const colors = await draft.evaluate((el) =>
      ['add', 'remove'].map(
        (kind) => getComputedStyle(el.querySelector('[data-kind="' + kind + '"]')).backgroundColor,
      ),
    );
    assert.notEqual(colors[0], colors[1]);
    const pre = draft.locator('pre');
    await draft.getByRole('button', { name: 'Copy diff' }).press('Tab');
    assert.ok(await pre.evaluate((el) => el.matches(':focus-visible')));
    assert.notEqual(await pre.evaluate((el) => getComputedStyle(el).outlineStyle), 'none');
    assert.equal(await color(), originalColor);
  }
  await draft.getByRole('button', { name: 'Copy diff' }).click();
  assert.match(
    await pollPreview(
      () => page.evaluate(() => navigator.clipboard.readText()),
      (text) => text.includes('201px'),
    ),
    /201px/,
  );
  await expectFile(css, 'app.css');
  await setPreference(page, 'Editor language', 'ja');
  await page.locator('html[lang=ja]').waitFor();
  await btn('変更を確認').click();
  const jaReview = page.getByRole('dialog', { name: 'ソースの変更' });
  await jaReview.locator('pre').filter({ hasText: '201px' }).waitFor();
  await jaReview.getByRole('button', { name: '閉じる' }).click();
  await setPreference(page, '表示言語', 'en');
  await btn('Review changes').click();
  const review = page.getByRole('dialog', { name: 'Source changes' });
  await review.locator('.shared-impact summary').click();
  await review.getByText(/1 class match /).waitFor();
  const reviewSites = review.locator('.shared-impact').getByText('Other.tsx:1', { exact: true });
  await reviewSites.first().waitFor();
  assert.equal(await reviewSites.count(), 2);
  await btn('Discard changes').click();
  await draft.waitFor({ state: 'hidden' });
  assert.ok(!(await history.innerText()).includes('201px'));
  await history.locator('summary').click();
  await mode.selectOption('instant');
  console.log('PASS draft diff, copy and discard without source writes');
  console.log('PASS device orientation, selection and responsive CSS destinations');
  await board.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
  const outgoing = [];
  const inspect = (request) => {
    // The inspector rechecks the selected class on viewport changes.
    if (
      request.url().endsWith('/__tenaoshi/api/annotations') &&
      request.postData() === JSON.stringify({ action: 'scan-class', name: 'chip' })
    )
      return;
    if (request.method() === 'POST' || request.url().includes('/__tenaoshi/mcp'))
      outgoing.push(request.url());
  };
  page.on('request', inspect);
  // Measure native calls without replacing the capture stream or its pixels.
  const timing = await page.evaluateHandle(() => {
    const events = [];
    function trace(proto, name) {
      const original = proto[name];
      proto[name] = function (...args) {
        const start = performance.now();
        const event = { name, ms: null };
        events.push(event);
        return original.apply(this, args).finally(() => {
          event.ms = Math.round(performance.now() - start);
        });
      };
      return () => {
        proto[name] = original;
      };
    }
    const crop = trace(BrowserCaptureMediaStreamTrack.prototype, 'cropTo');
    const play = trace(HTMLMediaElement.prototype, 'play');
    return {
      events,
      restore() {
        crop();
        play();
      },
    };
  });
  diagnostics.step('board and selection downloads');
  const rounds = Number(process.env.TENAOSHI_CAPTURE_ROUNDS ?? 1);
  assert.ok(Number.isSafeInteger(rounds) && rounds >= 1 && rounds <= 20);
  let keptBaseline = false;
  for (const capture of [
    ...Array.from({ length: rounds }, () => ['board', 'selection']).flat(),
    'board',
    'mobile',
  ]) {
    const target = capture === 'mobile' ? 'board' : capture;
    if (capture === 'mobile') {
      await viewport('iPhone 14');
      assert.deepEqual(await dimensions(), [390, 844]);
      await board.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
    }
    // Headless Chromium can skip video frames when only the editor chrome
    // repaints outside the crop. Keep pixels inside both crops changing
    // until the real capture completes, without moving the selection.
    const repaint = await child.evaluateHandle(async (el) => {
      const animation = el.animate([{ backgroundColor: '#fff' }, { backgroundColor: '#ddd' }], {
        duration: 500,
        direction: 'alternate',
        iterations: Infinity,
      });
      await animation.ready;
      return animation;
    });
    const dialog = page.getByRole('dialog', { name: 'Export image' });
    try {
      // Chromium occasionally stalls a tab capture in headless CI. Only
      // retry that specific timeout, with a new stream and the real UI.
      for (let attempt = 0; attempt < 2; attempt++) {
        await chooseMenuItem(page, 'Export ' + target);
        await dialog.waitFor();
        const stages = await timing.evaluate(({ events }) => events.splice(0));
        console.log(target + ' export stages', stages);
        const alert = dialog.getByRole('alert');
        if (!(await alert.count())) {
          assert.deepEqual(
            stages.map((stage) => stage.name),
            ['cropTo', 'play'],
          );
          assert.ok(stages.every((stage) => stage.ms !== null));
          break;
        }
        if (attempt || rounds > 1) break;
        const message = await alert.innerText();
        if (!message.startsWith('Capture timed out while ')) break;
        console.warn(target + ' export — ' + message + ' Retrying once.');
        await dialog.getByRole('button', { name: 'Close' }).click();
        await dialog.waitFor({ state: 'hidden' });
      }
    } finally {
      await repaint.evaluate((animation) => animation.cancel());
      await repaint.dispose();
    }
    assert.equal(
      await dialog.getByRole('alert').count(),
      0,
      target + ' export — ' + (await dialog.innerText()),
    );
    for (const [format, signature] of Object.entries({
      PNG: '89504e47',
      JPEG: 'ffd8',
      SVG: '3c737667',
      PDF: '25504446',
    })) {
      await dialog.getByLabel('Format').selectOption(format);
      const link = dialog.getByRole('link', { name: 'Save ' + format });
      await link.waitFor();
      const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
      const data = await readFile(await download.path());
      assert.ok(data.toString('hex').startsWith(signature));
      if (format === 'PNG') {
        const w = data.readUInt32BE(16),
          h = data.readUInt32BE(20);
        assert.ok((await dialog.getByRole('heading').innerText()).includes(w + ' × ' + h));
        const expected =
          capture === 'mobile' ? 390 / 844 : target === 'board' ? 1440 / 1024 : 180 / 50;
        assert.ok(Math.abs(w / h - expected) < 0.15);
        const blue = await dialog.locator('img').evaluate((img) => {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          for (let i = 0; i < pixels.length; i += 4)
            if (
              pixels[i + 2] > 180 &&
              pixels[i + 2] - pixels[i] > 95 &&
              pixels[i + 2] - pixels[i + 1] > 50
            )
              return true;
          return false;
        });
        assert.equal(blue, false, 'Captured selection frame');
      }
      if (format === 'PDF') {
        const text = data.toString('latin1');
        assert.equal(
          text.slice(
            Number(/startxref\n(\d+)/.exec(text)[1]),
            Number(/startxref\n(\d+)/.exec(text)[1]) + 4,
          ),
          'xref',
        );
      }
    }
    if (target === 'selection') {
      assert.equal(await dialog.locator('.board-regression').count(), 0);
    } else if (capture === 'mobile') {
      assert.equal(await dialog.getByRole('img', { name: 'Pixel differences' }).count(), 0);
      await dialog.getByRole('button', { name: 'Keep as baseline' }).click();
      await dialog.getByText('Board baselines · 2').click();
      await dialog.getByText(/Last comparison ·/).waitFor();
      await dialog.getByText('Awaiting comparison').waitFor();
      await dialog.getByRole('button', { name: 'Clear baseline' }).click();
      await dialog.getByText('Board baselines · 1').waitFor();
      await dialog.getByRole('button', { name: 'Keep as baseline' }).click();
      await dialog.getByRole('button', { name: 'Clear all baselines' }).click();
      assert.equal(await dialog.getByText(/Board baselines/).count(), 0);
      console.log('PASS: mobile and desktop baselines with independent comparison results');
    } else if (!keptBaseline) {
      await dialog.getByRole('button', { name: 'Keep as baseline' }).click();
      await dialog.getByText(/Baseline kept in this tab/).waitFor();
      keptBaseline = true;
    } else {
      await dialog.getByText(/Changed pixels ·/).waitFor();
      await dialog.getByRole('img', { name: 'Pixel differences' }).waitFor();
      await dialog.getByRole('button', { name: 'Clear baseline' }).waitFor();
      console.log('PASS: local board baseline and automatic pixel comparison');
    }
    await dialog.getByRole('button', { name: 'Close' }).click();
  }
  await timing.evaluate((t) => t.restore());
  await timing.dispose();
  page.off('request', inspect);
  assert.deepEqual(outgoing, []);
  await viewport('Desktop');
  await select('Static child');
  const originalCrop = await page.evaluateHandle(() => window.CropTarget);
  await page.evaluate(() => {
    window.CropTarget = undefined;
  });
  await chooseMenuItem(page, 'Export board');
  const unavailable = page.getByRole('dialog', { name: 'Export image' });
  await unavailable.getByRole('alert').waitFor();
  assert.equal(await unavailable.getByRole('link').count(), 0);
  await unavailable.getByRole('button', { name: 'Close' }).click();
  await page.evaluate((crop) => {
    window.CropTarget = crop;
  }, originalCrop);
  console.log(
    'PASS board and selection downloads in four formats and no fallback without crop support',
  );
  await open();
  await apply('Park static element');
  await child.waitFor({ state: 'detached' });
  await page.reload();
  await select('Receiver');
  await open();
  await apply('Move into selection');
  await frame.locator('.destination .chip').waitFor();
  assert.equal(await child.count(), 1);
  await btn('Undo').click();
  await child.waitFor({ state: 'detached' });
  await select('Receiver');
  await open();
  await apply('Restore');
  await frame.locator('.origin .chip').waitFor();
  await expectFile(source);
  await select('Static child');
  await open();
  await jsx.getByLabel('Component name').fill('Label');
  await apply('Preview extraction');
  const extracted = await read();
  const line = extracted.split('\n').findIndex((text) => text.trim().startsWith('<span')) + 1;
  await frame.locator('.chip[data-source$=":' + line + ':5"]').waitFor();
  await layer('Static child').and(page.locator('[aria-pressed=true]')).waitFor();
  assert.equal(await color(), originalColor);
  await page.reload();
  await child.waitFor();
  assert.equal(await child.count(), 1);
  assert.equal(await color(), originalColor);
  await btn('Undo').click();
  await expectFile(source);
  // Undo changes the file before Vite replaces the preview. Verify that the
  // canvas shows the restored authored stamp before operating on its layers.
  assert.equal(
    await pollPreview(
      () => child.getAttribute('data-source'),
      (stamp) => stamp === originalChipStamp,
    ),
    originalChipStamp,
  );
  console.log('PASS React park, move, restore, selection after extraction, reload and Undo');
  diagnostics.step('scroll animation and grid interactions');
  await select('Scroll card');
  await btn('Animation').click();
  const dialog = page.getByRole('dialog', { name: 'CSS animation' });
  await dialog.getByLabel('Scroll into view').check();
  await dialog.getByLabel('Entry start').fill('15');
  await dialog.getByLabel('Entry end').fill('90');
  await btn('Save animation').click();
  await dialog.waitFor({ state: 'hidden' });
  assert.match(await read('app.css'), /entry 15% entry 90%/);
  await btn('Preview').click();
  const motion = async (y) =>
    frame.locator('.card').evaluate(async (e, top) => {
      window.scrollTo(0, top);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return getComputedStyle(e).opacity;
    }, y);
  assert.equal(await motion(0), '0');
  assert.equal(await motion(500), '1');
  assert.equal(await motion(0), '0');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await motion(0), '1');
  await btn('Select').click();
  await select('Scroll card');
  await btn('Animation').click();
  assert.equal(await dialog.getByLabel('Entry start').inputValue(), '15');
  await dialog.getByLabel('Entry end').fill('50');
  await btn('Cancel').click();
  assert.match(await read('app.css'), /entry 15% entry 90%/);
  await btn('Undo').click();
  await expectFile(css, 'app.css');
  assert.deepEqual(errors, []);
  console.log('PASS scroll entry, reverse, reduced motion, reopen, cancel and Undo');
  let gridCss =
    css +
    ' .destination { display:grid; grid-template-columns: 140px 1fr; grid-template-rows: 60px 40px; gap: 12px } @media (max-width:480px) { .destination { grid-template-columns: 80px 1fr; grid-template-rows: 50px 30px; gap: 6px } }';
  await writeFile(join(root, 'app.css'), gridCss);
  await page.reload();
  await child.waitFor();
  await viewport('iPhone 14');
  const grid = frame.locator('.destination');
  const gridEditor = page.getByRole('dialog', { name: 'Edit grid' });
  await select('Receiver');
  await setPreference(page, 'Editor language', 'ja');
  await btn('1列目を調整').press('Enter');
  const localizedGrid = page.getByRole('dialog', { name: 'グリッドを編集' });
  await localizedGrid.getByLabel('グリッドの値').fill('91px 1fr');
  await page.setViewportSize({ width: 390, height: 760 });
  assert.ok(await localizedGrid.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  assert.equal(
    await localizedGrid.getByLabel('グリッドのプロパティ').inputValue(),
    'gridTemplateColumns',
  );
  // A native modal makes the toolbar inert. Dispatch the same language change
  // without dismissing it to exercise a live draft across locale changes.
  await page.locator('select[aria-label="表示言語"]').selectOption('en', { force: true });
  assert.equal(await gridEditor.getByLabel('Grid value').inputValue(), '91px 1fr');
  assert.equal(await gridEditor.getByLabel('Grid property').inputValue(), 'gridTemplateColumns');
  await page.keyboard.press('Escape');
  await gridEditor.waitFor({ state: 'hidden' });
  await page.setViewportSize(fullSize);
  await expectFile(gridCss, 'app.css');
  console.log('PASS Japanese grid keyboard controls and live draft across languages');
  async function dragTrack(label, property, before, after, delta, cancel = false) {
    await select('Receiver');
    const grip = btn('Adjust ' + label);
    await grip.waitFor();
    await grip.scrollIntoViewIfNeeded();
    const box = await grip.boundingBox();
    const scale = await board.evaluate((el) => el.getBoundingClientRect().width / el.offsetWidth);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const horizontal = label.startsWith('Column');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(
      x + (horizontal ? delta * scale : 0),
      y + (horizontal ? 0 : delta * scale),
      { steps: 5 },
    );
    await page
      .locator('.grid-guide')
      .getByText(label + ' · ' + after.split(' ')[label === 'Column gap' ? 1 : 0], { exact: true })
      .waitFor({ timeout: 2000 });
    await expectFile(gridCss, 'app.css');
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.locator('.grid-guide').waitFor({ state: 'detached' });
    if (cancel) {
      assert.ok(!(await gridEditor.isVisible()));
      await expectFile(gridCss, 'app.css');
      return;
    }
    await gridEditor.waitFor();
    assert.equal(await gridEditor.getByLabel('Grid property').inputValue(), property);
    assert.equal(await gridEditor.getByLabel('Grid value').inputValue(), after);
    await gridEditor.locator('.shared-impact summary').waitFor();
    await btn('Save grid').click();
    await gridEditor.waitFor({ state: 'hidden' });
    await expectFile(gridCss.replace(before, after), 'app.css');
    if (property === 'gap') {
      assert.equal(
        await pollPreview(
          () =>
            grid.evaluate((el) => {
              const style = getComputedStyle(el);
              return style.rowGap + ' ' + style.columnGap;
            }),
          (value) => value === after,
        ),
        after,
      );
    }
    await btn('Undo').click();
    await expectFile(gridCss, 'app.css');
    await page.reload();
    await grid.waitFor();
  }
  await dragTrack('Column 1', 'gridTemplateColumns', '80px 1fr', '96px 1fr', 16, true);
  assert.equal(await btn('Adjust Column 2').count(), 0);
  await dragTrack('Column 1', 'gridTemplateColumns', '80px 1fr', '96px 1fr', 16);
  await viewport('iPhone 14');
  await btn('Zoom in').click();
  await dragTrack('Row 1', 'gridTemplateRows', '50px 30px', '56px 30px', 6);
  await viewport('iPhone 14');
  await dragTrack('Column gap', 'gap', '6px', '6px 8px', 2);
  await viewport('iPhone 14');
  await dragTrack('Row gap', 'gap', '6px', '8px 6px', 2);
  await viewport('Desktop');
  await btn('Zoom out').click();
  await dragTrack('Column 1', 'gridTemplateColumns', '140px 1fr', '156px 1fr', 16);
  await viewport('iPhone 14');
  console.log('PASS grid drag, cancel, viewport, zoom, shared impact and single Undo');
  const editGrid = async (property, before, after, label) => {
    await select('Receiver');
    await btn('Edit grid').click();
    await gridEditor.locator('svg rect').first().waitFor();
    await gridEditor.getByLabel('Grid property').selectOption(property);
    if (before === '80px 1fr' && !label) {
      await gridEditor.locator('.shared-impact summary').click();
      await gridEditor.getByText(/390px · 1 class match /).waitFor();
      await gridEditor.getByText('App.tsx:5').waitFor();
      await gridEditor.getByRole('button', { name: 'Close' }).click();
      await gridEditor.locator('.shared-impact').waitFor({ state: 'detached' });
      await grid.evaluate((el) => {
        const peer = document.createElement('aside');
        peer.className = 'destination';
        peer.id = 'peer';
        el.after(peer);
      });
      await btn('Edit grid').click();
      await gridEditor.locator('.shared-impact summary').click();
      await gridEditor.getByText(/390px · 2 class matches/).waitFor();
      await frame.locator('#peer').evaluate((el) => el.remove());
      await gridEditor.locator('.shared-impact summary').click();
    }
    if (label) await gridEditor.locator('footer').getByText(label, { exact: true }).waitFor();
    const value = gridEditor.getByLabel('Grid value');
    assert.equal(await value.inputValue(), before);
    await value.fill('var(--unknown)');
    assert.ok(await btn('Save grid').isDisabled());
    await value.fill(after);
    await btn('Save grid').click();
    await gridEditor.waitFor({ state: 'hidden' });
    await expectFile(gridCss.replace(before, after), 'app.css');
    await page.reload();
    await grid.waitFor();
    await viewport('iPhone 14');
    assert.deepEqual(await dimensions(), [390, 844]);
    const firstSize = after.split(' ')[0];
    assert.equal(
      await pollPreview(
        () => grid.evaluate((el, key) => getComputedStyle(el)[key].split(' ')[0], property),
        (value) => value === firstSize,
      ),
      firstSize,
    );
    await btn('Undo').click();
    await expectFile(gridCss, 'app.css');
  };
  await editGrid('gridTemplateColumns', '80px 1fr', '96px 1fr');
  await editGrid('gridTemplateRows', '50px 30px', '56px 30px');
  await editGrid('gap', '6px', '8px');
  async function loadGrid(rules) {
    gridCss = css + ' ' + rules;
    await writeFile(join(root, 'app.css'), gridCss);
    await page.reload();
    await grid.waitFor();
    await viewport('iPhone 14');
  }
  const baseGrid =
    '.destination { display:grid; grid-template-columns: 80px 1fr; grid-template-rows: 50px; gap: 12px }';
  for (const overflow of ['clip visible', 'visible clip']) {
    await loadGrid(
      baseGrid
        .replace('80px 1fr', '120px 120px')
        .replace(
          '50px;',
          '120px 120px; width:100px; height:100px; overflow:' +
            overflow +
            '; overflow-clip-margin:30px;',
        ),
    );
    await select('Receiver');
    const x = overflow.startsWith('clip');
    await btn(x ? 'Adjust Row 1' : 'Adjust Column 1').waitFor();
    assert.equal(await btn(x ? 'Adjust Column 1' : 'Adjust Row 1').count(), 0);
  }
  await loadGrid(
    '.destination { display:grid; width:100px; height:100px; grid-template-columns:5px 45px 45px; grid-template-rows:5px 45px 45px; overflow:clip; overflow-clip-margin:-10px }',
  );
  await select('Receiver');
  for (const axis of ['Column', 'Row']) {
    await btn('Adjust ' + axis + ' 2').waitFor();
    assert.equal(await btn('Adjust ' + axis + ' 1').count(), 0);
    assert.equal(await btn('Adjust ' + axis + ' 3').count(), 0);
  }
  for (const overflow of ['clip', 'hidden', 'auto']) {
    await loadGrid(
      baseGrid
        .replace('80px 1fr', '120px 120px')
        .replace(
          '50px;',
          '110px 110px; width:100px; height:100px; overflow:' +
            overflow +
            '; overflow-clip-margin:30px;',
        ),
    );
    await select('Receiver');
    await btn('Edit grid').waitFor();
    if (overflow === 'clip') {
      await btn('Adjust Column 1').waitFor();
      await btn('Adjust Row 1').waitFor();
      assert.equal(await btn('Adjust Column 2').count(), 0);
      assert.equal(await btn('Adjust Row 2').count(), 0);
      await dragTrack('Column 1', 'gridTemplateColumns', '120px 120px', '128px 120px', 8);
      await viewport('iPhone 14');
      await dragTrack('Row 1', 'gridTemplateRows', '110px 110px', '118px 110px', 8);
    } else {
      assert.equal(await page.locator('.grid-grip').count(), 0);
    }
  }
  await loadGrid(
    baseGrid.replace('80px 1fr', '120px 120px').replace('display:grid', 'display:grid;width:100px'),
  );
  await select('Receiver');
  await btn('Adjust Column 2').waitFor();
  await dragTrack('Column 1', 'gridTemplateColumns', '120px 120px', '136px 120px', 16);
  await loadGrid(
    baseGrid
      .replace('80px 1fr', '80px 100.25px')
      .replace('display:grid', 'display:grid;width:fit-content;overflow:hidden'),
  );
  await select('Receiver');
  await btn('Adjust Column 2').waitFor();
  await loadGrid(baseGrid.replace('80px 1fr', '0.5px 100px'));
  await select('Receiver');
  await btn('Adjust Column gap').waitFor();
  await loadGrid(
    baseGrid.replace('80px 1fr', '0.5px 100px') + ' .destination::after{content:"";grid-column:3}',
  );
  await select('Receiver');
  await btn('Adjust Row 1').waitFor();
  assert.equal(await btn('Adjust Column gap').count(), 0);
  await loadGrid(
    baseGrid
      .replace('80px 1fr', '160px 160px')
      .replace('50px;', '110px 110px; width:220px;height:150px;overflow:auto;'),
  );
  await grid.evaluate((el) => (el.scrollLeft = 80));
  await select('Receiver');
  await btn('Zoom in').click();
  await grid.evaluate((el) => (el.scrollTop = 40));
  for (const [axis, label, pos] of [
    ['left', 'Column 1', 80],
    ['top', 'Row 1', 70],
  ]) {
    const grip = btn('Adjust ' + label);
    const offset = async () => {
      const scale = await board.evaluate((el) => el.getBoundingClientRect().width / el.offsetWidth);
      return Math.round(
        (await grip.evaluate((el, axis) => parseFloat(el.style[axis]), axis)) / scale,
      );
    };
    assert.equal(await pollPreview(offset, (n) => n === pos), pos);
  }
  assert.equal(await btn('Adjust Column 2').count(), 0);
  await dragTrack('Column 1', 'gridTemplateColumns', '160px 160px', '176px 160px', 16);
  await loadGrid(
    baseGrid.replace('80px 1fr', 'repeat(2, 100px)').replace('50px;', 'repeat(2, 50px);'),
  );
  await dragTrack('Column gap', 'gap', '12px', '12px 20px', 8);
  await viewport('iPhone 14');
  await dragTrack('Row gap', 'gap', '12px', '20px 12px', 8);
  await loadGrid(
    baseGrid
      .replace('80px 1fr', '100px 100px')
      .replace('display:grid', 'display:grid; width:324px; grid-auto-columns:1fr') +
      ' .destination::before { content:""; grid-column:-4 }',
  );
  assert.equal(
    await pollPreview(
      () => grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns),
      (value) => value === '100px 100px 100px',
    ),
    '100px 100px 100px',
  );
  await select('Receiver');
  await btn('Adjust Row 1').waitFor();
  assert.equal(await btn('Adjust Column 1').count(), 0);
  assert.equal(await btn('Adjust Column gap').count(), 0);
  await btn('Edit grid').click();
  await gridEditor.getByLabel('Grid property').selectOption('gap');
  assert.equal(await gridEditor.getByLabel('Grid value').inputValue(), '12px');
  await gridEditor.getByRole('button', { name: 'Close' }).click();
  await expectFile(gridCss, 'app.css');
  for (const columns of ['1fr 150px', '1fr 1fr', 'repeat(2, 1fr)']) {
    await loadGrid(
      baseGrid.replace('80px 1fr', columns).replace('display:grid', 'display:grid; width:320px'),
    );
    await select('Receiver');
    await btn('Adjust Row 1').waitFor();
    assert.equal(await btn('Adjust Column 2').count(), 0);
    assert.equal(await btn('Adjust Column gap').count(), 0);
    await btn('Edit grid').click();
    assert.equal(await gridEditor.getByLabel('Grid value').inputValue(), columns);
    await gridEditor.getByRole('button', { name: 'Close' }).click();
    await expectFile(gridCss, 'app.css');
  }
  for (const transform of [
    'transform:scale(0.5); transform-origin:top left',
    'offset-path:path("M 0 0 L 100 100"); offset-distance: 50%; offset-anchor: top left',
  ]) {
    await loadGrid('main { ' + transform + ' } ' + baseGrid);
    // Wait for the preview stylesheet before requesting geometry for the transformed grid.
    const property = transform.startsWith('transform:') ? 'transform' : 'offsetPath';
    const readTransform = () =>
      frame.locator('main').evaluate((element, key) => getComputedStyle(element)[key], property);
    assert.notEqual(await pollPreview(readTransform, (value) => value !== 'none'), 'none');
    await select('Receiver');
    await btn('Edit grid').click({ trial: true });
    await page.locator('.grid-grip').first().waitFor({ state: 'detached', timeout: 3000 });
    await btn('Edit grid').click();
    assert.equal(await gridEditor.getByLabel('Grid value').inputValue(), '80px 1fr');
    await gridEditor.getByRole('button', { name: 'Close' }).click();
    await expectFile(gridCss, 'app.css');
  }
  const shell = 'main { container: shell / inline-size } ' + baseGrid.replace('50px', '51px');
  await loadGrid(
    shell +
      ' @layer layout { @scope (main) { @container (min-width:1px) { main .destination {grid-template-columns:48px 1fr} } } }',
  );
  await editGrid('gridTemplateColumns', '80px 1fr', '96px 1fr', '.destination · Base · app.css');
  await loadGrid(
    shell.replace('.destination', '#app .destination') +
      ' @container (min-width:1px){ :scope .destination, #missing .destination, .destination[data-label="A&B"], .destination[lang|="en"] {grid-template-columns:48px 1fr} }',
  );
  await grid.evaluate((el) => {
    el.lang = 'en-US';
    el.dataset.label = 'A&B';
  });
  await editGrid(
    'gridTemplateColumns',
    '80px 1fr',
    '96px 1fr',
    '#app .destination · Base · app.css',
  );
  await loadGrid(shell);
  await select('Receiver');
  await btn('Edit grid').click();
  await gridEditor.getByLabel('Grid value').fill('96px 1fr');
  await grid.evaluate(() => {
    const style = document.createElement('style');
    style.textContent =
      '@container (min-width:1px){' +
      Array.from(
        { length: 4096 },
        (_, i) => '.unused' + i + '{grid-template-columns:48px 1fr}',
      ).join('') +
      '}';
    const list = document.createElement('div');
    list.innerHTML = '<i></i>'.repeat(4000);
    document.head.append(style);
    document.body.append(list);
  });
  const started = Date.now();
  await btn('Save grid').click();
  await gridEditor.waitFor({ state: 'hidden' });
  console.log('Grid save with 4096 unrelated queries (ms)', Date.now() - started);
  await expectFile(gridCss.replace('80px 1fr', '96px 1fr'), 'app.css');
  await btn('Undo').click();
  await expectFile(gridCss, 'app.css');
  await loadGrid(shell);
  async function linkGridSheet(file, media = 'all') {
    await grid.evaluate(
      (el, { file, media }) =>
        new Promise((resolve, reject) => {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.media = media;
          link.href = new URL(file, document.baseURI).href;
          link.onload = () => resolve();
          link.onerror = () => reject(new Error('Could not load ' + file));
          el.parentElement.append(link);
        }),
      { file, media },
    );
  }
  const inactiveTracks = Array.from(
    { length: 4 },
    (_, i) =>
      '@container (min-width:' +
      (5000 + i) +
      'px) {' +
      '.destination { grid-template-columns:24px 1fr }'.repeat(33) +
      '}',
  ).join(' ');
  async function addNamespacedGridRule(namespace) {
    await grid.evaluate((el, uri) => {
      const style = el.ownerDocument.createElement('style');
      style.textContent =
        '@namespace ns url("' +
        uri +
        '"); @container (min-width:1px) { ns|section.destination { grid-template-columns:48px 1fr } }';
      el.ownerDocument.head.append(style);
    }, namespace);
  }
  await loadGrid(shell + inactiveTracks);
  await addNamespacedGridRule('http://www.w3.org/2000/svg');
  await linkGridSheet('implicit.css', 'print');
  await editGrid('gridTemplateColumns', '80px 1fr', '96px 1fr', '.destination · Base · app.css');
  for (const rules of [
    'implicit.css',
    'nested.css',
    'linked.css',
    'inline',
    'adopted',
    'namespace',
    shell +
      inactiveTracks +
      ' @container (min-width:1px) { .destination { grid-template-columns:48px 1fr } }',
    shell + ' @container (min-width:1px) { & .destination { grid-template-columns:48px 1fr } }',
    shell +
      ' @container (min-width:1px) { @scope (.destination) { grid-template-columns:48px 1fr !important } }',
    shell +
      ' @scope (main) { @container (min-width:1px) { .destination { grid-template-columns:48px 1fr } } }',
    shell +
      ' @container (min-width:1px) { @scope (main) { :scope > .destination { grid-template-columns:48px 1fr } } }',
    shell +
      ' #app { @scope (& > main) { @container (min-width:1px) { :scope > .destination { grid-template-columns:48px 1fr } } } }',
    shell +
      ' #app { @scope (& > main) { @container (min-width:1px) { & > .destination { grid-template-columns:48px 1fr } } } }',
    shell +
      ' @container (min-width:1px) { :scope .destination { grid-template-columns:48px 1fr } }',
    shell.slice(0, -1) + '; @container (min-width:1px) { grid-template-columns:48px 1fr } }',
    shell +
      ' main { @container shell (min-width:1px) { & > .destination { grid-template-columns:48px 1fr } } }',
    '@layer layout { @container (min-width:1px) { .destination { grid-template-columns:48px 1fr !important } } } ' +
      shell.replace('80px 1fr', '80px 1fr !important'),
    shell + ' @container (min-width:1px) { .destination { grid-template-columns:48px 1fr } }',
  ]) {
    const runtimeSheet = ['inline', 'adopted', 'namespace'].includes(rules);
    await loadGrid(runtimeSheet || rules.endsWith('.css') ? shell : rules);
    if (rules.endsWith('.css')) await linkGridSheet(rules);
    if (rules === 'namespace') await addNamespacedGridRule('http://www.w3.org/1999/xhtml');
    else if (runtimeSheet) {
      await grid.evaluate((el, kind) => {
        const css =
          '@container (min-width:1px) { .destination { grid-template-columns:48px 1fr } }';
        const doc = el.ownerDocument;
        if (kind === 'inline') {
          const style = doc.createElement('style');
          style.textContent = css;
          doc.head.append(style);
        } else {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(css);
          doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
        }
      }, rules);
    }
    assert.equal(
      await pollPreview(
        () => grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ')[0]),
        (width) => width === '48px',
      ),
      '48px',
    );
    await select('Receiver');
    await btn('Edit grid').click();
    assert.ok(await gridEditor.locator('option[value=gridTemplateColumns]').isDisabled());
    assert.ok(await gridEditor.locator('option[value=gridTemplateRows]').isEnabled());
    await gridEditor.getByText(/Columns .*Read-only.*@container/).waitFor();
    await gridEditor.getByRole('button', { name: 'Close' }).click();
    await expectFile(gridCss, 'app.css');
    assert.ok(
      await grid.evaluate(() =>
        [...document.styleSheets, ...document.adoptedStyleSheets].every((sheet) =>
          [...sheet.cssRules].every((rule) => !rule.cssText.includes('--tenaoshi-query-')),
        ),
      ),
    );
  }
  await editGrid('gridTemplateRows', '51px', '56px', '.destination · Base · app.css');
  await loadGrid(
    shell +
      ' @scope (main) to (.destination) { @container (min-width:1px) { .destination { grid-template-columns:32px 1fr } } }' +
      ' @layer layout { @container (min-width:1px) { main .destination { grid-template-columns:48px 1fr } } }' +
      ' .missing { @scope (& > main) { @container (min-width:1px) { & > .destination { grid-template-columns:32px 1fr } } } }' +
      ' @container (min-width:1px) { .destination:scope { grid-template-columns:32px 1fr } }' +
      ' .other { @container (min-width:1px) { grid-template-columns:32px 1fr } }' +
      ' @container shell (min-width:900px) { .destination { grid-template-columns:48px 1fr } }',
  );
  await editGrid('gridTemplateColumns', '80px 1fr', '96px 1fr', '.destination · Base · app.css');
  await loadGrid(
    shell.replace('80px 1fr', '80px 1fr !important') +
      ' @scope (main) { @container (min-width:1px) { .destination { grid-template-columns:48px 1fr } } }',
  );
  await editGrid('gridTemplateColumns', '80px 1fr', '96px 1fr', '.destination · Base · app.css');
  await loadGrid(baseGrid + ' @media (max-width:480px) { .destination { gap: 6px } }');
  await editGrid('gridTemplateColumns', '80px 1fr', '96px 1fr', '.destination · Base · app.css');
  await loadGrid('main .destination { grid-template-columns: 48px 1fr } ' + baseGrid);
  await editGrid(
    'gridTemplateColumns',
    '48px 1fr',
    '72px 1fr',
    'main .destination · Base · app.css',
  );
  for (const rules of [
    baseGrid.replace('gap: 12px', 'grid-template: 50px / 48px 1fr; gap: 12px'),
    baseGrid + ' @supports (display: grid) { .destination { grid-template-columns: 48px 1fr } }',
    '[class="destination"] { grid-template-columns: 60px 1fr } ' +
      baseGrid +
      ' [class="destination"] { grid-template-columns: 48px 1fr }',
  ]) {
    await loadGrid(rules);
    assert.equal(
      await pollPreview(
        () => grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ')[0]),
        (width) => width === '48px',
      ),
      '48px',
    );
    await select('Receiver');
    await btn('Edit grid').click();
    assert.ok(await gridEditor.locator('option[value=gridTemplateColumns]').isDisabled(), rules);
    await gridEditor.getByRole('button', { name: 'Close' }).click();
    await expectFile(gridCss, 'app.css');
  }
  await loadGrid(baseGrid.replace('gap: 12px', 'gap: 12px; grid-gap: 8px; row-gap: 20px'));
  await editGrid('rowGap', '20px', '24px', '.destination · Base · app.css');
  await loadGrid(
    baseGrid +
      ' @supports (display: not-a-display) { .destination { grid-template-columns: 48px 1fr } }',
  );
  await editGrid('gridTemplateColumns', '80px 1fr', '96px 1fr', '.destination · Base · app.css');
  const cosmetic = '[class="destination"] { color: teal }';
  for (const count of [58, 59]) {
    await loadGrid(
      baseGrid + cosmetic.repeat(count) + 'main .destination { grid-template-columns: 48px 1fr }',
    );
    await select('Receiver');
    await btn('Edit grid').click();
    if (count === 58)
      assert.equal(await gridEditor.getByLabel('Grid value').inputValue(), '48px 1fr');
    else {
      await gridEditor.getByText(/Too many matching CSS rules/).waitFor();
      assert.ok(await btn('Save grid').isDisabled());
    }
    await gridEditor.getByRole('button', { name: 'Close' }).click();
    await expectFile(gridCss, 'app.css');
  }
  assert.deepEqual(errors, []);
  console.log('PASS grid tracks and gap, mobile override, reload and exact Undo');
  diagnostics.step('narrow panels and language persistence');
  await setPreference(page, 'Editor language', 'ja');
  await page.reload();
  await page.locator('html[lang=ja]').waitFor();
  await child.waitFor();
  await select('Static child');
  const jaWidth = page.getByRole('textbox', { name: '幅', exact: true });
  await jaWidth.fill('bogus');
  await jaWidth.press('Enter');
  await page.getByRole('alert').filter({ hasText: '有効なCSSの値を入力してください。' }).waitFor();
  await jaWidth.press('Escape');
  await expectFile(gridCss, 'app.css');
  await page.addStyleTag({
    content:
      '.workbench-panel.layers-panel {width:176px!important;max-width:176px!important} .workbench-panel.properties-panel {width:244px!important;max-width:244px!important}',
  });
  for (const lang of ['ja', 'en']) {
    if (lang === 'en') await setPreference(page, '表示言語', 'en');
    for (const [panel, w] of [
      ['.layers-panel', 176],
      ['.properties-panel', 244],
    ]) {
      assert.equal(Math.round((await page.locator(panel).boundingBox()).width), w);
    }
    const clipped = await page
      .locator('.panel-header h2,.annotation-tab,.inspector-row > span')
      .evaluateAll((nodes) =>
        nodes
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.innerText),
      );
    assert.deepEqual(clipped, []);
  }
  await page.setViewportSize({ width: 600, height: 760 });
  await page.locator('.workbench[data-compact=true]').waitFor();
  assert.equal(await mode.inputValue(), 'instant');
  for (const lang of ['en', 'ja']) {
    if (lang === 'ja') await setPreference(page, 'Editor language', 'ja');
    const header = page.locator('.workbench-header');
    const bounds = await header.boundingBox();
    for (const control of [
      btn(lang === 'ja' ? 'レイヤー' : 'Layers'),
      btn(lang === 'ja' ? 'プロパティ' : 'Properties'),
      btn(lang === 'ja' ? '設定' : 'Settings'),
      lang === 'ja' ? page.getByLabel('保存方法') : mode,
    ]) {
      const box = await control.boundingBox();
      assert.ok(
        box.x >= 0 &&
          box.x + box.width <= 600 &&
          box.y >= bounds.y &&
          box.y + box.height <= bounds.y + bounds.height,
        JSON.stringify(box),
      );
      await control.click({ trial: true });
    }
  }
  await setPreference(page, '表示言語', 'en');
  await page.setViewportSize({ width: 320, height: 760 });
  await setPreference(page, 'Editor language', 'ja');
  await btn('プロパティ').click();
  await page.getByRole('tab', { name: '注釈' }).click();
  await btn('インライン指定を探す…').click({ trial: true });
  await setPreference(page, '表示言語', 'en');
  await btn('Add pin').waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS language persistence, narrow panels, compact tabs and staged edits');
}

try {
  await runAcceptance();
} catch (error) {
  await diagnostics.finish(error);
  throw error;
} finally {
  await diagnostics.finish();
  await browser?.close();
  await editor?.stop();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
}
