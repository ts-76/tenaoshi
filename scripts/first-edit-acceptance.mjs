import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { pollPreview } from './acceptance-poll.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-first-edit-')));
const app = path.join(temp, 'app');
const read = (file) => fs.readFileSync(path.join(app, file), 'utf8');
let browser, server;
try {
  const packed = JSON.parse(
    execFileSync(
      'vp',
      ['pm', 'pack', '--json', '--pack-destination', temp, '--', '--ignore-scripts'],
      { cwd: repo, encoding: 'utf8' },
    ),
  );
  fs.mkdirSync(app);
  for (const file of [
    'pnpm-workspace.yaml',
    'package.json',
    'index.html',
    'App.jsx',
    'card.css',
    'vite.config.js',
  ]) {
    fs.copyFileSync(path.join(repo, 'examples/first-edit', file), path.join(app, file));
  }
  const tarball = path.resolve(temp, packed.filename);
  execFileSync('pnpm', ['add', '-D', tarball], { cwd: app, stdio: 'inherit', timeout: 180000 });
  assert.ok(fs.existsSync(path.join(app, 'pnpm-lock.yaml')));
  assert.ok(JSON.parse(read('package.json')).devDependencies.tenaoshi.startsWith('file:'));
  const resolve = createRequire(path.join(app, 'package.json')).resolve;
  for (const name of ['tenaoshi/vite-plugin', 'vite', 'react', 'react-dom/client']) {
    assert.ok(resolve(name).startsWith(app + path.sep), name);
  }
  const { createServer } = await import(pathToFileURL(resolve('vite')));
  server = await createServer({ root: app, server: { port: 0 } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/__tenaoshi/`;
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = page
    .frameLocator('iframe[title="App preview"]')
    .getByRole('button', { name: 'First edit' });
  const width = () => button.evaluate((el) => getComputedStyle(el).width);
  const source = read('App.jsx');
  const css = read('card.css');
  await page.goto(url);
  await page.locator('.connection-label[data-state="ready"]').waitFor();
  await button.click();
  assert.equal(await width(), '180px');
  const field = page.getByRole('textbox', { name: 'Width', exact: true });
  await field.fill('240');
  await field.press('Enter');
  const expected = css.replace('180px', '240px');
  assert.equal(
    await pollPreview(
      () => read('card.css'),
      (value) => value === expected,
    ),
    expected,
  );
  assert.equal(read('App.jsx'), source);
  await page.reload();
  assert.equal(await pollPreview(width, (value) => value === '240px'), '240px');
  assert.deepEqual(errors, []);
  console.log('PASS: isolated pnpm sample saves only the CSS width and reloads at 240px');
} finally {
  await browser?.close();
  await server?.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
