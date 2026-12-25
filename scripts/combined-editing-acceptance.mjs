// Run against a fresh React sample, or a disposable checkout of the guide used in #73.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const cwd = process.cwd();
const guide = process.argv[2] && resolve(process.argv[2]);
const root = fs.mkdtempSync(join(repo, '.combined-fixture-'));
const sheet = 'pages/style.css';
const component = 'pages/index.tsx';
const image = guide ? 'cloud-workshop-blue.webp' : 'mark.png';
const read = (file) => fs.readFileSync(join(root, file), 'utf8');
const write = (file, value) => fs.writeFileSync(join(root, file), value);
function sample() {
  fs.mkdirSync(join(root, 'public'));
  fs.mkdirSync(join(root, 'pages'));
  write('package.json', '{"private":true,"type":"module"}');
  write(
    'index.html',
    '<!doctype html><div id="app"></div><script type="module" src="/pages/index.tsx"></script>',
  );
  write(
    component,
    `import React from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

function App() {
  return (
    <main>
      <header><span className="brand-mark"><span /></span></header>
      <footer><span className="brand-mark"><span /></span></footer>
    </main>
  );
}
createRoot(document.getElementById('app')).render(<App />);
`,
  );
  write(
    sheet,
    `header, footer { display: flex; }
.brand-mark { display: grid; background: teal; width: 37px; height: 37px; }
@media (max-width: 600px) {
  .brand-mark {
    width: 32px;
    height: 32px;
  }
}
`,
  );
  write(
    'public/' + image,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  );
  return createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0 },
  });
}

async function copyGuide() {
  const git = (...args) => execFileSync('git', ['-C', guide, ...args], { encoding: 'utf8' }).trim();
  const revision = git('rev-parse', 'HEAD');
  console.log('Guide revision', revision);
  assert.equal(JSON.parse(git('show', revision + ':package.json')).name, 'cloudflare-guide');
  assert.doesNotMatch(git('ls-tree', '-r', revision), /^120000 /m);
  const archive = join(root, 'guide.tar');
  git('archive', '--output', archive, revision);
  execFileSync('tar', ['-xf', archive, '-C', root]);
  fs.unlinkSync(archive);
  fs.cpSync(join(guide, 'node_modules'), join(root, 'node_modules'), {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => !['.vite', '.vite-temp'].includes(basename(source)),
  });
  write(
    'vite.config.ts',
    read('vite.config.ts')
      .replace('@srivarsank/glide/vite-plugin', join(repo, 'dist/vite-plugin.js'))
      .replaceAll('glideSourceStamping', 'tenaoshiSourceStamping'),
  );
  process.chdir(root);
  const vite = await import(
    pathToFileURL(createRequire(join(root, 'package.json')).resolve('vite'))
  );
  return vite.createServer({ root, server: { host: '127.0.0.1', port: 0 } });
}

let app, editor, browser;
try {
  app = await (guide ? copyGuide() : sample());
  await app.listen();
  editor = new TenaoshiServer(0, app.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(12000);
  await page.goto('http://127.0.0.1:' + editor.server.address().port);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const marks = frame.locator('.brand-mark');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const css = read(sheet);
  const jsx = read(component);
  // Fixing the main axis of a flex child also pins its flex sizing.
  const resized = css.replace(
    '    width: 32px;\n    height: 32px;',
    '    width: 42px;\n    height: 32px;\n    flex-grow: 0;\n    flex-basis: auto;\n    flex-shrink: 0;',
  );
  assert.notEqual(resized, css);
  const files = async (expectedCss, expectedJsx = jsx) => {
    await pollPreview(
      () => read(sheet) === expectedCss && read(component) === expectedJsx,
      Boolean,
      { timeout: 5000 },
    );
    assert.deepEqual(read(sheet).split('\n'), expectedCss.split('\n'));
    assert.equal(read(component), expectedJsx);
  };
  const widths = async (px) => {
    const values = await pollPreview(
      () => marks.evaluateAll((nodes) => nodes.map((el) => getComputedStyle(el).width).join(',')),
      (v) => v === px + 'px,' + px + 'px',
    );
    assert.equal(values, px + 'px,' + px + 'px');
  };
  const viewport = async (label) => {
    await page.getByRole('combobox', { name: 'Viewport', exact: true }).click();
    await page.getByRole('option', { name: label, exact: true }).click();
  };
  const mark = page.locator('.layer-select').filter({ hasText: 'brand-mark' }).first();
  const select = async () => {
    await mark.click();
    await mark.and(page.locator('[data-primary=true]')).waitFor();
  };
  const undo = () => button('Undo').and(page.locator(':enabled')).click();
  const resize = () =>
    button('Resize from the right edge').and(page.locator(':enabled')).press('Shift+ArrowRight');
  await widths(37);
  await select();
  await viewport('Mobile');
  await widths(32);
  assert.equal(await mark.getAttribute('data-primary'), 'true');
  await page.locator('.property-overview').filter({ hasText: '(max-width: 600px)' }).waitFor();
  const details = page.locator('.property-details');
  await details.locator('> summary').click();
  await details.locator('.shared-impact summary').click();
  await details.getByText(/390px · 2 class matches/).waitFor();
  await details.locator('> summary').click();
  await files(css);
  console.log('PASS two shared mobile matches without source writes');
  await resize();
  await files(resized);
  await widths(42);
  await viewport('Desktop');
  await widths(37);
  assert.equal(await mark.getAttribute('data-primary'), 'true');
  await page.locator('.property-overview').filter({ hasText: '.brand-mark · Base' }).waitFor();
  await files(resized);
  console.log('PASS only the mobile rule changed');
  await button('Image assets').click();
  const picker = page.getByRole('dialog', { name: 'Image assets' });
  await picker.getByRole('button', { name: image }).click();
  await picker.getByLabel('Alternative text').fill('Inserted mark');
  await picker.getByRole('button', { name: 'Insert image' }).click();
  const inserted = frame.locator('header .brand-mark').getByAltText('Inserted mark');
  await inserted.evaluate((img) => img.decode());
  const withImage = read(component);
  // Only one image may be inserted. Ignore whitespace added around that tag.
  const added = '<img src="/' + image + '" alt={"Inserted mark"} />';
  assert.ok(withImage.includes(added));
  assert.equal(withImage.replace(added, '').replace(/>\s+</g, '><'), jsx.replace(/>\s+</g, '><'));
  await files(resized, withImage);
  assert.equal(await frame.locator('footer .brand-mark img').count(), 0);
  await page.reload();
  await inserted.evaluate((img) => img.decode());
  await viewport('Mobile');
  await widths(42);
  await files(resized, withImage);
  await undo();
  await files(resized);
  await inserted.waitFor({ state: 'detached' });
  await undo();
  await files(css);
  await widths(32);
  console.log('PASS inserted image and resize survive reload and undo separately');
  await select();
  const mode = page.getByLabel('Writeback mode');
  const review = button('Review changes');
  await mode.selectOption('staged');
  for (const action of ['Discard changes', 'Apply changes']) {
    await resize();
    await review.click();
    const dialog = page.getByRole('dialog', { name: 'Source changes' });
    await dialog.locator('pre').filter({ hasText: '42px' }).waitFor();
    await files(css);
    await dialog.getByRole('button', { name: action, exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    // Closing the dialog alone leaves a shared CSS draft invisible in both the file and preview.
    await review.waitFor({ state: 'detached' });
    await mode.and(page.locator(':enabled')).waitFor();
    const applied = action === 'Apply changes';
    await files(applied ? resized : css);
    await widths(applied ? 42 : 32);
  }
  console.log('PASS staged discard and apply');
  const external = resized + '\n/* outside editor */\n';
  write(sheet, external);
  await undo();
  await page.getByRole('alert').filter({ hasText: 'style.css changed outside Tenaoshi' }).waitFor();
  await files(external);
  await widths(42);
  console.log('PASS external change protected');
  if (!guide) {
    await select();
    const width = page.getByRole('textbox', { name: 'Width', exact: true });
    await width.fill('52');
    await width.press('Enter');
    await review.click();
    const dialog = page.getByRole('dialog', { name: 'Source changes' });
    await dialog
      .getByRole('button', { name: 'Apply changes', exact: true })
      .and(page.locator(':enabled'))
      .waitFor();
    const activeFrame = await (await frame.owner().elementHandle()).contentFrame();
    await activeFrame.evaluate(() => history.pushState(null, '', 'details?x=1#more'));
    const activeUrl = activeFrame.url();
    const originalLoad = await activeFrame.evaluate(() => performance.timeOrigin);
    const externalHeight = external.replace('    height: 32px;', '    height: 39px;');
    write(sheet, externalHeight);
    await dialog.getByText('Source changed during review.', { exact: false }).waitFor();
    const navigation = page.waitForEvent('framenavigated', (target) => target === activeFrame);
    await dialog.getByRole('button', { name: 'Reload preview and compare', exact: true }).click();
    assert.equal((await navigation).url(), activeUrl);
    await activeFrame.waitForLoadState('domcontentloaded');
    assert.notEqual(await activeFrame.evaluate(() => performance.timeOrigin), originalLoad);
    await dialog.getByRole('heading', { name: 'Original → draft' }).waitFor();
    await dialog.getByRole('heading', { name: 'Original → current source' }).waitFor();
    await dialog.getByRole('heading', { name: 'Current source → proposed result' }).waitFor();
    await dialog.locator('pre').filter({ hasText: '52px' }).first().waitFor();
    await dialog.getByRole('button', { name: 'Keep draft', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await files(externalHeight);
    await review.click();
    await dialog.getByRole('button', { name: 'Apply to current source', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' }).catch(async (error) => {
      throw new Error(await dialog.innerText(), { cause: error });
    });
    await files(externalHeight.replace('    width: 42px;', '    width: 52px;'));
    await widths(52);
    await undo();
    await files(externalHeight);
    console.log(
      'PASS staged CSS conflict review, keep draft, reapply and undo preserve the external declaration',
    );
  }
} finally {
  await browser?.close();
  await editor?.stop();
  await app?.close();
  process.chdir(cwd);
  fs.rmSync(root, { recursive: true, force: true });
}
