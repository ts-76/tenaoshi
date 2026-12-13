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
  // Inspect what pnpm actually installed, including publish-time manifest rewrites.
  const installed = path.join(app, 'node_modules/tenaoshi');
  const manifest = JSON.parse(read('node_modules/tenaoshi/package.json'));
  const sourceManifest = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
  assert.equal(manifest.name, 'tenaoshi');
  assert.equal(manifest.version, sourceManifest.version);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.ok(!manifest.private);
  assert.equal(manifest.publishConfig.access, 'public');
  assert.equal(manifest.publishConfig.registry, 'https://registry.npmjs.org/');
  assert.equal(manifest.license, 'Apache-2.0');
  assert.equal(manifest.bin.tenaoshi, 'dist/cli.js');
  const files = new Set(packed.files.map(({ path }) => path));
  for (const file of ['LICENSE', 'NOTICE', 'README.md', 'README.ja.md']) {
    assert.deepEqual(
      fs.readFileSync(path.join(installed, file)),
      fs.readFileSync(path.join(repo, file)),
      file,
    );
  }
  for (const file of [
    manifest.bin.tenaoshi,
    'dist/react-editor.js',
    'dist/react-editor.css',
    ...Object.values(manifest.exports).flatMap((entry) =>
      typeof entry === 'string' ? [entry] : Object.values(entry),
    ),
  ]) {
    assert.ok(files.has(file.replace(/^\.\//, '')), file);
  }
  for (const file of files) assert.ok(!file.includes('/evals/'), file);
  const skills = path.join(repo, 'skills');
  for (const file of fs.readdirSync(skills, { recursive: true })) {
    const name = file.split(path.sep).join('/');
    if (name.includes('/evals/') || !fs.statSync(path.join(skills, file)).isFile()) continue;
    for (const prefix of ['skills/', 'dist/skills/']) {
      assert.ok(files.has(prefix + name), prefix + name);
      assert.deepEqual(
        fs.readFileSync(path.join(installed, prefix, file)),
        fs.readFileSync(path.join(skills, file)),
        prefix + name,
      );
    }
  }
  console.log(
    `PASS: ${manifest.name}@${manifest.version} public package, ${files.size} files, ${packed.integrity}`,
  );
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
