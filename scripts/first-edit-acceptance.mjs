import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { acceptanceDiagnostics } from './acceptance-diagnostics.mjs';
import { pollPreview } from './acceptance-poll.mjs';
import { captureAcceptance, visualAcceptance } from './acceptance-screenshot.mjs';
import { checkFirstEditGuide } from './first-edit-guide-acceptance.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-first-edit-')));
const app = path.join(temp, 'app');
const read = (file) => fs.readFileSync(path.join(app, file), 'utf8');
const diagnostics = acceptanceDiagnostics();
let browser, server;
async function runAcceptance() {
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
  // The server must distinguish this descendant from the editable top-level class.
  fs.appendFileSync(
    path.join(app, 'card.css'),
    '\n.other { .card { animation: authored 2s infinite } }\n',
  );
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
  assert.equal(manifest.dependencies?.['postcss-scss'], undefined);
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
  for (const file of files) {
    assert.ok(!file.includes('/evals/'), file);
    assert.ok(!file.startsWith('skills/'), file);
  }
  const skills = path.join(repo, 'skills');
  for (const file of fs.readdirSync(skills, { recursive: true })) {
    const name = file.split(path.sep).join('/');
    if (name.includes('/evals/') || !fs.statSync(path.join(skills, file)).isFile()) continue;
    const packedPath = 'dist/skills/' + name;
    assert.ok(files.has(packedPath), packedPath);
    assert.deepEqual(
      fs.readFileSync(path.join(installed, packedPath)),
      fs.readFileSync(path.join(skills, file)),
      packedPath,
    );
  }
  console.log(
    `PASS: ${manifest.name}@${manifest.version} public package, ${files.size} files, ${packed.integrity}`,
  );
  const resolve = createRequire(path.join(app, 'package.json')).resolve;
  for (const name of ['tenaoshi/vite-plugin', 'vite', 'react', 'react-dom/client']) {
    assert.ok(resolve(name).startsWith(app + path.sep), name);
  }
  const config = 'vite.config.js';
  const initial = read(config)
    .replace("import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';\n", '')
    .replace('tenaoshiSourceStamping()', '/* keep */');
  fs.writeFileSync(path.join(app, config), initial);
  const setup = (...args) =>
    execFileSync('pnpm', ['exec', 'tenaoshi', 'setup', ...args], {
      cwd: app,
      encoding: 'utf8',
      timeout: 15000,
    });
  const diff = setup();
  assert.equal(read(config), initial);
  assert.match(diff, /\+import .*tenaoshiSourceStamping/);
  const hash = diff.match(/--apply ([a-f0-9]{64})/)[1];
  setup('--apply', hash);
  const configured = read(config);
  assert.ok(configured.includes('tenaoshiSourceStamping()/* keep */'));
  assert.match(setup(), /found the plugin/);
  assert.equal(read(config), configured);
  console.log('PASS: packed setup previews, applies once and preserves existing comments');
  const beforeDoctor = fs.readdirSync(app);
  const diagnostic = execFileSync('pnpm', ['exec', 'tenaoshi', 'doctor'], {
    cwd: app,
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.match(diagnostic, /configured: vite\.config\.js/);
  assert.deepEqual(fs.readdirSync(app), beforeDoctor);
  console.log('PASS: packed doctor recognizes the sample without starting an editor');
  const git = (...args) => execFileSync('git', args, { cwd: app, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.com');
  git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(app, '.gitignore'), 'node_modules/\ntenaoshi-components.json\n');
  git('add', '.');
  git('commit', '-qm', 'Initial sample');
  const { createServer } = await import(pathToFileURL(resolve('vite')));
  server = await createServer({ root: app, server: { port: 0 } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/__tenaoshi/`;
  browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = page
    .frameLocator('iframe[title="App preview"]')
    .getByRole('button', { name: 'First edit' });
  const width = () => button.evaluate((el) => getComputedStyle(el).width);
  const source = read('App.jsx');
  const css = read('card.css');
  if (!visualAcceptance) await checkFirstEditGuide(browser, url, app, false);
  diagnostics.step('editor connection');
  await diagnostics.observe(page);
  await page.goto(url);
  await page.locator('.connection-label[data-state="ready"]').waitFor();
  diagnostics.step('initial preview and selection');
  await button.click();
  assert.equal(await width(), '180px');
  diagnostics.step('motion inspection and save');
  const motion = page.getByRole('dialog', { name: 'CSS animation' });
  const openMotion = page.getByRole('button', { name: 'Animation', exact: true });
  const mode = (name) => page.getByRole('button', { name, exact: true });
  const currentMotion = () => button.evaluate((el) => getComputedStyle(el).animationName);
  async function checkMotion(name) {
    assert.equal(await pollPreview(currentMotion, (v) => v === name), name);
  }
  // Load native imports in the browser, without Vite flattening them.
  await page.route('**/motion-import.css', (route) =>
    route.fulfill({ contentType: 'text/css', body: '@import "./motion-child.css";' }),
  );
  await page.route('**/motion-child.css', (route) =>
    route.fulfill({
      contentType: 'text/css',
      body: '.card { animation: authored 2s infinite } @keyframes authored {to{opacity:.8}}',
    }),
  );
  await page.route('**/motion-name.css', (route) =>
    route.fulfill({ contentType: 'text/css', body: '@keyframes tenaoshi-pulse {to{opacity:.7}}' }),
  );
  const implicitRule = '@scope { > :where(.card) { animation: authored 2s } }';
  await page.route('**/motion-scope.css', (route) =>
    route.fulfill({ contentType: 'text/css', body: implicitRule }),
  );
  async function inspectMotion(cssText, container = 'head') {
    await button.evaluate(
      async (_, { css, container }) => {
        const sheet = document.createElement('style');
        sheet.id = 'motion-probe';
        sheet.textContent = css;
        const loaded = css.startsWith('@import')
          ? new Promise((resolve, reject) => {
              sheet.onload = resolve;
              sheet.onerror = () => reject(Error('Failed motion import'));
            })
          : null;
        document.querySelector(container).append(sheet);
        await loaded;
      },
      { css: cssText, container },
    );
    await openMotion.click({ timeout: 6000 });
    await motion.locator('select,[role="alert"]').first().waitFor({ timeout: 6000 });
    const blocked = await motion.getByRole('button', { name: 'Save animation' }).isDisabled();
    const hasPulse = await motion.locator('option[value="tenaoshi-pulse"]').count();
    await motion.getByRole('button', { name: 'Cancel' }).click();
    await button.evaluate(() => document.querySelector('#motion-probe').remove());
    return { blocked, hasPulse };
  }
  await button.evaluate((el) => {
    el.id = 'hero\u00a0';
  });
  const checks = {
    compoundLimit: (
      await inspectMotion(
        '@scope (body) to (html #root) { :where(.card) { animation: authored 2s } }',
      )
    ).blocked,
    outsideStart: (
      await inspectMotion(
        '@scope (body) { @scope (html #root) { .card { animation: authored 2s } } }',
      )
    ).blocked,
    insideStart: (
      await inspectMotion('@scope (body) { @scope (#root) { .card { animation: authored 2s } } }')
    ).blocked,
    identifier: (
      await inspectMotion('@scope (body) { .card#hero\u00a0 { animation: authored 2s } }')
    ).blocked,
    differentIdentifier: (
      await inspectMotion('@scope (body) { .card#hero { animation: authored 2s } }')
    ).blocked,
    nestedImplicit: (await inspectMotion('@scope (body) { ' + implicitRule + ' }', '#root'))
      .blocked,
    importedImplicit: (await inspectMotion('@import "/motion-scope.css";', '#root')).blocked,
    excludedImplicit: (await inspectMotion('@scope (.other) { ' + implicitRule + ' }', '#root'))
      .blocked,
    nestedStyleImplicit: (await inspectMotion('body { ' + implicitRule + ' }', '#root')).blocked,
    mixedRoot: (
      await inspectMotion('@scope (.card) { .card, :scope > .other { animation: authored 2s } }')
    ).blocked,
    outsideAncestor: (
      await inspectMotion('@scope (#root) { body .card { animation: authored 2s } }')
    ).blocked,
    relative: (await inspectMotion('@scope (#root) { > :where(.card) { animation: authored 2s } }'))
      .blocked,
    relativeList: (
      await inspectMotion('@scope (#root) { .other, > .card { animation: authored 2s } }')
    ).blocked,
    implicit: (await inspectMotion('@scope { :scope > .card { animation: authored 2s } }', '#root'))
      .blocked,
    outsideImplicit: (await inspectMotion('@scope { .card { animation: authored 2s } }', 'head'))
      .blocked,
    outerLimit: (
      await inspectMotion(
        '@scope (html) to (#root) { @scope (body) { .card { animation: authored 2s } } }',
      )
    ).blocked,
    scoped: (
      await inspectMotion('body { @scope (& .card) { & { animation: authored 2s infinite } } }')
    ).blocked,
    unrelatedScope: (
      await inspectMotion('body { @scope (& .other) { & { animation: authored 2s infinite } } }')
    ).blocked,
    scopeRoot: (
      await inspectMotion('@scope (.card) { :scope { animation: authored 2s infinite } }')
    ).blocked,
    groupedScope: (
      await inspectMotion(
        '@scope (.card) { @media screen { .card { animation: authored 2s infinite } } }',
      )
    ).blocked,
    outsideScope: (
      await inspectMotion('@scope (.other) { .card { animation: authored 2s infinite } }')
    ).blocked,
    limited: (
      await inspectMotion('@scope (body) to (.card) { .card { animation: authored 2s infinite } }')
    ).blocked,
    imported: (await inspectMotion('@import "/motion-import.css";')).blocked,
    keyframe: await inspectMotion('@import "/motion-name.css";'),
    unrelated: (await inspectMotion('.other { & { animation: authored 2s infinite } }')).blocked,
    nested: (await inspectMotion('.card { & { animation: authored 2s infinite } }')).blocked,
    descendant: (
      await inspectMotion(
        'body { @media (min-width:1px) { .card { animation: authored 2s infinite } } }',
      )
    ).blocked,
    nestedDeclaration: (
      await inspectMotion('.card { @media (min-width:1px) { animation: authored 2s infinite } }')
    ).blocked,
    list: (
      await inspectMotion('.other, .card { &[class="card"] { animation: authored 2s infinite } }')
    ).blocked,
    otherParent: (await inspectMotion('.other { .card { animation: authored 2s infinite } }'))
      .blocked,
  };
  await button.evaluate((el) => el.removeAttribute('id'));
  assert.deepEqual(checks, {
    compoundLimit: true,
    outsideStart: false,
    insideStart: true,
    identifier: true,
    differentIdentifier: false,
    nestedImplicit: true,
    importedImplicit: true,
    excludedImplicit: false,
    nestedStyleImplicit: true,
    mixedRoot: false,
    outsideAncestor: false,
    relative: true,
    relativeList: true,
    implicit: true,
    outsideImplicit: false,
    outerLimit: false,
    scoped: true,
    unrelatedScope: false,
    scopeRoot: true,
    groupedScope: false,
    outsideScope: false,
    limited: false,
    imported: true,
    keyframe: { blocked: false, hasPulse: 0 },
    unrelated: false,
    nested: true,
    descendant: true,
    nestedDeclaration: true,
    list: true,
    otherParent: false,
  });
  console.log('PASS: native CSS imports, keyframe collisions and scoped nested animations');
  // A script on another matching element must not be replaced by a class-wide CSS edit.
  await button.evaluate((el) => {
    const sibling = document.createElement('div');
    sibling.className = 'card';
    sibling.id = 'motion-sibling';
    el.after(sibling);
    sibling.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 1000, iterations: Infinity });
  });
  await openMotion.click({ timeout: 6000 });
  await motion.getByText(/JavaScript controls/).waitFor({ timeout: 6000 });
  assert.ok(await motion.getByRole('button', { name: 'Save animation' }).isDisabled());
  await motion.getByRole('button', { name: 'Cancel' }).click();
  await button.evaluate((el) =>
    el.nextElementSibling.getAnimations().forEach((animation) => animation.cancel()),
  );
  // Loading the same stylesheet twice must not duplicate a writable animation target.
  await button.evaluate(() => {
    const sheet = document.querySelector('style[data-vite-dev-id$="card.css"]');
    const duplicate = sheet.cloneNode(true);
    duplicate.id = 'duplicate-motion-source';
    sheet.after(duplicate);
  });
  await openMotion.click({ timeout: 6000 });
  await motion.getByText(/2 matching elements/).waitFor({ timeout: 6000 });
  assert.deepEqual(await motion.getByLabel('Apply to').locator('option').allTextContents(), [
    '.card · card.css',
  ]);
  await button.evaluate(() => document.querySelector('#duplicate-motion-source').remove());
  await motion.getByLabel('Keyframes').selectOption('tenaoshi-pulse', { timeout: 6000 });
  await motion.getByLabel('Loop').check();
  await motion.getByLabel('Duration (ms)').fill('850');
  await motion.getByRole('button', { name: 'Save animation' }).click();
  await motion.waitFor({ state: 'hidden', timeout: 6000 });
  assert.match(read('card.css'), /animation-duration: 850ms/);
  await checkMotion('none');
  await mode('Preview').click();
  await checkMotion('tenaoshi-pulse');
  assert.ok(
    await button.evaluate((el) =>
      el
        .getAnimations()
        .some((a) => a.playState === 'running' && a.effect.getTiming().iterations === Infinity),
    ),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await checkMotion('none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await checkMotion('tenaoshi-pulse');
  await mode('Select').click();
  await checkMotion('none');
  await button.click();
  await openMotion.click();
  await motion.getByLabel('Keyframes').waitFor({ timeout: 6000 });
  assert.equal(await motion.getByLabel('Duration (ms)').inputValue(), '850');
  await motion.getByRole('button', { name: 'Cancel' }).click();
  await mode('Undo').click();
  assert.equal(
    await pollPreview(
      () => read('card.css'),
      (v) => v === css,
    ),
    css,
  );
  await button.evaluate(() => document.getElementById('motion-sibling')?.remove());
  await button.click();
  console.log('PASS: motion class save, editing pause, preview, reduced motion, reopen and Undo');
  diagnostics.step('edit width and save CSS');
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
  diagnostics.step('reload saved width');
  await page.reload();
  assert.equal(await pollPreview(width, (value) => value === '240px'), '240px');
  if (visualAcceptance) {
    assert.equal(read('card.css'), expected);
    assert.deepEqual(errors, []);
    await button.click();
    await field.waitFor();
    await captureAcceptance(page, 'first-edit-en-light');
    return;
  }
  diagnostics.step('review and commit saved CSS');
  fs.writeFileSync(path.join(app, 'other.txt'), 'leave staged');
  git('add', 'other.txt');
  await page.getByRole('button', { name: 'Git changes' }).click();
  const dialog = page.getByRole('dialog', { name: 'Git changes' });
  await dialog.getByLabel('New branch name').fill('feature/width');
  await dialog.getByRole('button', { name: 'Create branch' }).click();
  await dialog.getByText(/^feature\/width ·/).waitFor();
  assert.ok(await dialog.getByRole('checkbox', { name: /other.txt/ }).isDisabled());
  await dialog.getByRole('checkbox', { name: /card.css/ }).check();
  await dialog.getByRole('button', { name: /Review diff/ }).click();
  const patch = await dialog.locator('pre').innerText();
  assert.ok(patch.includes('240px') && !patch.includes('other.txt'));
  await dialog.getByLabel('Commit message').fill('Resize button');
  await dialog.getByRole('button', { name: 'Commit selected' }).click();
  await dialog
    .getByRole('checkbox', { name: /card.css/ })
    .waitFor({ state: 'detached', timeout: 5000 });
  assert.ok(await dialog.getByRole('button', { name: 'Push branch' }).isEnabled());
  assert.equal(git('diff', '--name-only', 'HEAD^', 'HEAD'), 'card.css');
  assert.equal(git('diff', '--cached', '--name-only'), 'other.txt');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole('button', { name: 'Layers', exact: true }).click();
  await page
    .getByRole('complementary', { name: 'Layers panel' })
    .getByRole('button', { name: 'Git changes' })
    .click();
  await dialog.getByText(/^feature\/width ·/).waitFor({ timeout: 5000 });
  assert.ok(await dialog.getByRole('button', { name: 'Push branch' }).isEnabled());
  console.log('PASS: Git dialog commits only the reviewed CSS and preserves staged changes');
  assert.deepEqual(errors, []);
  console.log('PASS: isolated pnpm sample saves only the CSS width and reloads at 240px');
}

try {
  await runAcceptance();
} catch (error) {
  await diagnostics.finish(error);
  throw error;
} finally {
  await diagnostics.finish();
  await browser?.close();
  await server?.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
