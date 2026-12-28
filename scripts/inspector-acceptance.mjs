import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer as createPortReservation } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { setPreference } from './acceptance-menus.mjs';

const root = await realpath(await mkdtemp(join(tmpdir(), 'tenaoshi-inspector-')));
const filename = join(root, 'App.tsx');
const stylesheet = join(root, 'fixture.css');
const original = `import './fixture.css';
function h(tag, attrs, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs || {})) {
    if (name === 'style') Object.assign(element.style, value);
    else element.setAttribute(name === 'className' ? 'class' : name, value);
  }
  element.append(...children);
  return element;
}

document.body.append(<h1 style={{ display: 'flex', flexDirection: 'row', width: '160px', height: '80px', justifyContent: 'start', alignItems: 'start' }}>Fixture</h1>);
`;
let vite;
let tenaoshi;
let browser;

async function reservePort() {
  const reservation = createPortReservation();
  await new Promise((resolve, reject) =>
    reservation.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  return port;
}

try {
  await writeFile(
    join(root, 'index.html'),
    '<!doctype html><html><head></head><body><script type="module" src="/App.tsx"></script></body></html>',
  );
  await writeFile(filename, original);
  await writeFile(stylesheet, '/* Acceptance fixture */\n');
  vite = await createViteServer({
    root,
    configFile: false,
    esbuild: { jsxFactory: 'h' },
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } },
  });
  await vite.listen();
  const port = await reservePort();
  tenaoshi = new TenaoshiServer(port, vite.httpServer.address().port, undefined, root);
  await tenaoshi.start();

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1400, height: 950 } });
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}`);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const heading = frame.getByRole('heading', { name: 'Fixture', exact: true });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const lock = page.getByRole('button', { name: 'Constrain proportions', exact: true });

  await heading.click();
  await lock.click();
  assert.equal(await lock.getAttribute('aria-pressed'), 'true');
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  const originalCss = await readFile(stylesheet, 'utf8');
  await setPreference(page, 'Editor language', 'ja');
  const jaWidth = page.getByRole('textbox', { name: '幅', exact: true });
  await jaWidth.fill('50%');
  await jaWidth.press('Enter');
  await page
    .getByRole('alert')
    .filter({ hasText: '縦横比を固定するには、0以上のピクセル値を入力してください。' })
    .waitFor();
  assert.equal(await readFile(filename, 'utf8'), original);
  assert.equal(await readFile(stylesheet, 'utf8'), originalCss);
  const panel = page.locator('#properties-panel');
  const panelStyle = await panel.getAttribute('style');
  await panel.evaluate((element) => {
    element.style.minInlineSize = '240px';
    element.style.maxInlineSize = '240px';
  });
  assert.equal(Math.round((await panel.boundingBox()).width), 240);
  const destination = page.locator('.inspector-destination');
  const scroll = page.locator('.inspector-scroll');
  for (const locale of ['ja', 'en']) {
    if (locale === 'en') {
      await setPreference(page, '表示言語', 'en');
    }
    const editIn = destination.getByRole('combobox', {
      name: locale === 'ja' ? 'スタイルの編集先' : 'Edit styles in',
      exact: true,
    });
    await editIn.waitFor();
    const before = await destination.boundingBox();
    assert.ok(before);
    await scroll.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    assert.ok(await scroll.evaluate((element) => element.scrollTop > 0));
    assert.deepEqual(await destination.boundingBox(), before);
    assert.ok(await destination.evaluate((element) => element.scrollWidth <= element.clientWidth));
    await editIn.focus();
    await editIn.press('Enter');
    await destination.getByRole('listbox').waitFor();
    await editIn.press('Escape');
    assert.ok(await page.locator('.inspector-destination :focus').count());
  }
  await panel.evaluate((element, style) => {
    if (style === null) element.removeAttribute('style');
    else element.setAttribute('style', style);
  }, panelStyle);
  await width.fill('240');
  await width.press('Enter');
  await heading
    .and(frame.locator('h1[class]:not([style*="width"]):not([style*="height"])'))
    .waitFor();
  assert.deepEqual(
    await heading.evaluate((el) => [getComputedStyle(el).width, getComputedStyle(el).height]),
    ['240px', '120px'],
  );
  const resized = await readFile(stylesheet, 'utf8');
  assert.match(resized, /width:\s*240px/);
  assert.match(resized, /height:\s*120px/);
  await undo.click();
  await frame.locator('h1[style*="width: 160px"][style*="height: 80px"]').waitFor();
  assert.equal(await readFile(filename, 'utf8'), original);

  await heading.click();
  const direction = page.getByRole('group', { name: 'Direction', exact: true });
  await direction.getByRole('button', { name: 'Horizontal', pressed: true }).waitFor();
  const alignment = page.getByRole('group', { name: 'Alignment', exact: true });
  const topLeft = alignment.getByRole('button', { name: 'Top left', exact: true });
  await topLeft.focus();
  await topLeft.press('ArrowRight');
  const topCenter = alignment.getByRole('button', { name: 'Top center', exact: true });
  assert.equal(await topCenter.evaluate((button) => button === document.activeElement), true);
  await topCenter.press('ArrowDown');
  const middleCenter = alignment.getByRole('button', { name: 'Middle center', exact: true });
  assert.equal(await middleCenter.evaluate((button) => button === document.activeElement), true);
  await middleCenter.press('Enter');
  await heading
    .and(frame.locator('h1[class]:not([style*="justify-content"]):not([style*="align-items"])'))
    .waitFor();
  assert.deepEqual(
    await heading.evaluate((el) => [
      getComputedStyle(el).justifyContent,
      getComputedStyle(el).alignItems,
    ]),
    ['center', 'center'],
  );
  const aligned = await readFile(stylesheet, 'utf8');
  assert.match(aligned, /justify-content:\s*center/);
  assert.match(aligned, /align-items:\s*center/);
  await undo.click();
  await frame.locator('h1[style*="justify-content: start"][style*="align-items: start"]').waitFor();
  assert.equal(await readFile(filename, 'utf8'), original);
  await heading.click();
  const fill = page.getByRole('textbox', { name: 'Fill', exact: true });
  const fillField = page.locator('.metric-field').filter({ has: fill });
  const swatch = fillField.locator('.inspector-color-preview > span');
  const picker = page.getByLabel('Fill picker', { exact: true });
  const alpha = page.getByRole('slider', { name: 'Fill alpha', exact: true });
  await fill.fill('#12345680');
  assert.equal(await picker.inputValue(), '#123456');
  assert.equal(await alpha.inputValue(), '50');
  await fill.fill('hsl(-240 100% 50% / 40%)');
  assert.equal(await picker.inputValue(), '#00ff00');
  assert.equal(await alpha.inputValue(), '40');
  for (const value of ['color-mix(in srgb, currentColor, white)', 'var(--app-only-color)']) {
    await fill.fill(value);
    assert.equal(await picker.count(), 0);
    assert.equal(await alpha.count(), 0);
    assert.equal(await swatch.evaluate((element) => element.style.backgroundColor), '');
  }
  const supportedColors = [
    'lab(60% 80 70 / 0.377)',
    'lch(60% 110 40 / 0.377)',
    'oklab(0.7 0.3 0.2 / 0.377)',
    'oklch(0.7 0.3 40 / 0.377)',
    'color(display-p3 1 0.3 0 / 0.377)',
    'color(srgb-linear 1 0.3 0 / 0.377)',
  ];
  for (const color of supportedColors) {
    await fill.fill(color);
    assert.equal(await picker.count(), 0);
    assert.equal(await alpha.count(), 0);
    assert.ok(
      await swatch.evaluate((element, value) => {
        const expected = document.createElement('span');
        expected.style.backgroundColor = value;
        return (
          !!expected.style.backgroundColor &&
          expected.style.backgroundColor === element.style.backgroundColor
        );
      }, color),
    );
    assert.equal(await fill.inputValue(), color);
  }
  await fill.fill('oklch(invalid)');
  assert.equal(await picker.count(), 0);
  assert.equal(await alpha.count(), 0);
  assert.equal(await swatch.evaluate((element) => element.style.backgroundColor), '');
  await fill.press('Escape');
  assert.equal(await readFile(filename, 'utf8'), original);

  const wideGamut = 'color(display-p3 1 0.3 0 / 0.377)';
  await fill.fill(wideGamut);
  await fill.press('Enter');
  await heading.and(frame.locator('h1[class]')).waitFor();
  assert.match(await readFile(stylesheet, 'utf8'), /color\(display-p3 1 0\.3 0 \/ 0\.377\)/);
  await undo.click();
  await heading.and(frame.locator('h1:not([class])')).waitFor();
  assert.deepEqual(pageErrors, []);
  console.log('PASS: inspector destination, layout edits, and CSS Color 4 previews and writeback');
} finally {
  await browser?.close();
  await tenaoshi?.stop();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
}
