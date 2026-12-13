import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { pollPreview } from './acceptance-poll.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-astro-')));
const file = path.join(root, 'src/pages/index.astro');
const original =
  '<main><section id="edit-target" style="padding: 32px"><p>Keep</p></section><aside><p>Second</p></aside></main>';
const read = () => fs.readFileSync(file, 'utf8');
let server, browser;
try {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, original);
  fs.writeFileSync(path.join(root, 'package.json'), '{"private":true,"type":"module"}');
  execFileSync('pnpm', ['add', '-D', 'astro@7.5.1'], {
    cwd: root,
    stdio: 'inherit',
    timeout: 180000,
  });
  const plugin = new URL('../dist/vite-plugin.js', import.meta.url).href;
  fs.writeFileSync(
    path.join(root, 'astro.config.mjs'),
    `import {tenaoshiSourceStamping} from '${plugin}';
export default {vite:{plugins:[tenaoshiSourceStamping()]}};`,
  );
  const entry = path.join(root, 'start.mjs');
  fs.writeFileSync(
    entry,
    `import {dev} from "astro";
export default await dev({root: new URL(".", import.meta.url),server:{host:"127.0.0.1",port:4321}});`,
  );
  process.env.ASTRO_TELEMETRY_DISABLED = '1';
  server = (await import(pathToFileURL(entry).href)).default;
  browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 900 } });
  page.setDefaultTimeout(10000);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + server.address.port + '/__tenaoshi/');
  await page.locator('.connection-label[data-state="ready"]').waitFor();
  const parent = frame.locator('main > section#edit-target');
  await parent.click({ position: { x: 10, y: 10 } });
  await parent.and(frame.locator('[data-tenaoshi-selected]')).waitFor();
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByRole('button', { name: 'Insert <span> inside <section>' }).click();
  const inserted = original.replace('</section>', '<span>New text</span></section>');
  const child = parent.getByText('New text', { exact: true });
  await child.waitFor();
  assert.equal(read(), inserted);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  assert.equal(await pollPreview(read, (s) => s === original), original);
  await child.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('PASS: standalone Astro page selection, insertion and Undo');
} finally {
  await browser?.close();
  await server?.stop();
  fs.rmSync(root, { recursive: true, force: true });
}
