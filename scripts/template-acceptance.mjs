import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-template-')));
const file = path.join(root, 'index.html');
const original = '<main><section style="padding: 32px"><p>Keep</p></section></main>';
const read = () => fs.readFileSync(file, 'utf8');
let vite, browser;
try {
  fs.writeFileSync(file, original);
  fs.writeFileSync(path.join(root, 'package.json'), '{"private":true}');
  vite = await createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping()],
    server: { port: 0, host: '127.0.0.1' },
  });
  await vite.listen();
  browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 900 } });
  page.setDefaultTimeout(10000);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + vite.httpServer.address().port + '/__tenaoshi/');
  await page.locator('.connection-label[data-state="ready"]').waitFor();
  const parent = frame.locator('section');
  await parent.click({ position: { x: 10, y: 10 } });
  await parent.and(frame.locator('[data-tenaoshi-selected]')).waitFor();
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByRole('button', { name: 'Insert <span> inside <section>' }).click();
  const inserted = original.replace('</section>', '<span>New text</span></section>');
  const child = frame.getByText('New text', { exact: true });
  await child.waitFor();
  assert.equal(read(), inserted);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const row = page
    .getByRole('complementary', { name: 'Layers panel' })
    .getByRole('button', { name: 'New text', exact: true });
  await row.press('Alt+ArrowUp');
  await frame.locator('section > span + p').waitFor();
  assert.equal(read(), original.replace('<p>', '<span>New text</span><p>'));
  await undo.click();
  await frame.locator('section > p + span').waitFor();
  assert.equal(read(), inserted);
  await child.click();
  await child.and(frame.locator('[data-tenaoshi-selected]')).waitFor();
  await page.getByRole('textbox', { name: 'Text content', exact: true }).waitFor();
  await page.keyboard.press('Delete');
  assert.equal(await pollPreview(read, (s) => s === original), original);
  await child.waitFor({ state: 'detached' });
  await undo.click();
  await child.waitFor();
  assert.equal(read(), inserted);
  await undo.click();
  assert.equal(await pollPreview(read, (s) => s === original), original);
  await child.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('PASS: static HTML insertion, reorder, deletion and three Undo steps');
} finally {
  await browser?.close();
  await vite?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
