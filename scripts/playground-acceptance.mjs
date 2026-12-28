import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { pollPreview } from './acceptance-poll.mjs';
import { checkFirstEditGuide } from './first-edit-guide-acceptance.mjs';
import { chooseMenuItem } from './acceptance-menus.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-playground-test-')));
const origin = path.join(temp, 'real-project');
const scratch = path.join(temp, 'sessions');
const sampleFiles = ['App.jsx', 'card.css', 'index.html', 'package.json', 'vite.config.js'];
const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');
const write = (root, file, value) => fs.writeFileSync(path.join(root, file), value);
const snapshot = (root, files) => Object.fromEntries(files.map((file) => [file, read(root, file)]));
const posix = process.platform !== 'win32';
let browser, unrelated, cli, cliExit;
let output = '';

function startCli(command, args, settings = {}) {
  output = '';
  cli = spawn(command, args, {
    cwd: origin,
    env: {
      ...process.env,
      TMPDIR: scratch,
      TMP: scratch,
      TEMP: scratch,
      TENAOSHI_ANNOTATION_STATE_DIR: path.join(origin, 'unexpected-state'),
      ...settings,
    },
    detached: posix,
    shell: !posix && command === 'pnpm',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  cliExit = once(cli, 'close');
  cliExit.catch(() => {});
  cli.stdin.on('error', () => {});
  for (const stream of [cli.stdout, cli.stderr]) stream.on('data', (chunk) => (output += chunk));
}

async function closeCli() {
  if (cli?.pid && cli.exitCode === null && cli.signalCode === null) {
    if (posix) {
      process.kill(-cli.pid, 'SIGINT');
    } else {
      // The test launches a shell on Windows. Kill its tree only to tear down the fixture.
      execFileSync('taskkill.exe', ['/pid', String(cli.pid), '/t', '/f'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    }
  }
  await cliExit?.catch(() => {});
}

try {
  const packed = JSON.parse(
    execFileSync(
      'vp',
      ['pm', 'pack', '--json', '--pack-destination', temp, '--', '--ignore-scripts'],
      { cwd: repo, encoding: 'utf8' },
    ),
  );
  const tarball = path.resolve(temp, packed.filename);
  const packagedFiles = new Set(packed.files.map(({ path }) => path));
  for (const file of sampleFiles) assert.ok(packagedFiles.has(`examples/first-edit/${file}`), file);

  fs.mkdirSync(scratch);
  fs.mkdirSync(origin);
  write(origin, 'index.html', '<h1>Existing development server</h1>');
  write(origin, 'package.json', '{"private":true,"name":"existing-project","type":"module"}\n');
  write(
    origin,
    'vite.config.js',
    'throw new Error("Do not load the existing Vite configuration");\n',
  );
  write(origin, 'tenaoshi.config.json', '{"remoteAccess":true}\n');
  write(origin, 'pnpm-workspace.yaml', 'packages: []\n');
  write(origin, 'pnpm-lock.yaml', 'lockfileVersion: "9.0"\n');
  write(origin, 'untracked.txt', 'Leave this local file in place.\n');
  write(scratch, 'keep.txt', 'Leave this neighboring file in place.\n');
  const git = (...args) => execFileSync('git', args, { cwd: origin, encoding: 'utf8' });
  git('init', '-q');
  git(
    'add',
    'index.html',
    'package.json',
    'vite.config.js',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml',
  );
  const realFiles = fs.readdirSync(origin).filter((file) => file !== '.git');
  const realProject = snapshot(origin, realFiles);
  const gitStatus = git('status', '--porcelain=v1');
  const assertOriginUnchanged = () => {
    assert.deepEqual(
      fs.readdirSync(origin).filter((file) => file !== '.git'),
      realFiles,
    );
    assert.deepEqual(snapshot(origin, realFiles), realProject);
    assert.equal(git('status', '--porcelain=v1'), gitStatus);
    assert.equal(read(scratch, 'keep.txt'), 'Leave this neighboring file in place.\n');
  };

  unrelated = await createServer({
    root: origin,
    cacheDir: path.join(temp, 'existing-vite-cache'),
    configFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { host: '127.0.0.1' },
  });
  await unrelated.listen();
  const realUrl = `http://127.0.0.1:${unrelated.httpServer.address().port}/`;
  const assertUnrelatedServing = async () =>
    assert.match(await (await fetch(realUrl)).text(), /Existing development server/);
  await assertUnrelatedServing();

  startCli('pnpm', ['--package', tarball, 'dlx', 'tenaoshi', 'playground']);
  const waitForEditor = async (offset = 0) => {
    const url = await pollPreview(
      () => {
        assert.equal(cli.exitCode, null, 'Playground exited before printing an editor URL');
        assert.equal(cli.signalCode, null, 'Playground was stopped before printing an editor URL');
        return output
          .slice(offset)
          .match(/\[Tenaoshi\] Editor: (http:\/\/127\.0\.0\.1:\d+\/__tenaoshi\/)/)?.[1];
      },
      Boolean,
      { timeout: 120000 },
    );
    assert.ok(url, 'The packaged CLI must print a loopback editor URL');
    return url;
  };
  const url = await waitForEditor();
  assert.notEqual(new URL(url).origin + '/', realUrl);
  const app = output.match(/\[Tenaoshi\] Playground files: (.+)\r?\n/)[1].trimEnd();
  const session = path.dirname(app);
  assert.equal(path.dirname(session), scratch);
  assert.match(path.basename(session), /^tenaoshi-playground-/);
  const initial = snapshot(app, sampleFiles);
  assertOriginUnchanged();

  browser = await chromium.launch();
  await checkFirstEditGuide(browser, url, app, true);
  assertOriginUnchanged();
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1600, height: 1000 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = page
    .frameLocator('iframe[title="App preview"]')
    .getByRole('button', { name: 'First edit' });
  const buttonStyle = (property) =>
    button.evaluate((el, key) => getComputedStyle(el)[key], property);
  const expectStyle = async (property, value) =>
    assert.equal(
      await pollPreview(
        () => buttonStyle(property),
        (actual) => actual === value,
      ),
      value,
    );
  const open = async (url) => {
    await page.goto(url);
    await page.locator('.connection-label[data-state="ready"]').waitFor();
    await button.waitFor();
  };
  await open(url);
  await expectStyle('width', '180px');
  await button.click();
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  await width.fill('240');
  await width.press('Enter');
  await expectStyle('width', '240px');
  assert.deepEqual(snapshot(app, sampleFiles), {
    ...initial,
    'card.css': initial['card.css'].replace('180px', '240px'),
  });
  await open(url);
  await expectStyle('width', '240px');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expectStyle('width', '180px');
  assert.deepEqual(snapshot(app, sampleFiles), initial);
  console.log('PASS: packaged dlx editor saves only the button width in card.css and undoes it');

  await expectStyle('marginTop', '48px');
  await page.getByRole('combobox', { name: 'Viewport', exact: true }).click();
  await page.getByRole('option', { name: 'Mobile', exact: true }).click();
  await expectStyle('marginTop', '16px');
  await chooseMenuItem(page, 'Design tokens');
  const tokens = page.getByRole('dialog', { name: 'Design tokens' });
  await tokens.getByRole('button', { name: /--button-accent/ }).click();
  await tokens.getByLabel('New value').fill('#008855');
  await tokens.getByRole('button', { name: 'Review change' }).click();
  await page.getByRole('button', { name: 'Apply change', exact: true }).click();
  await tokens.waitFor({ state: 'hidden' });
  await expectStyle('backgroundColor', 'rgb(0, 136, 85)');
  await button.click();
  await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
  await page.getByRole('button', { name: 'Annotate layer', exact: true }).click();
  await page.getByRole('textbox', { name: /^Annotation/ }).fill('Local playground draft');
  await page.getByRole('button', { name: 'Add annotation', exact: true }).click();
  await page.getByRole('button', { name: 'Annotation 1, Draft', exact: true }).waitFor();
  await open(url);
  await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
  await page.getByRole('button', { name: 'Annotation 1, Draft', exact: true }).waitFor();
  console.log('PASS: mobile media query, local token save and local annotation draft');

  const extra = 'created-in-playground.txt';
  write(app, extra, 'This belongs to the generated sample.');
  assertOriginUnchanged();
  const offset = output.length;
  cli.stdin.write('reset\n');
  const resetUrl = await waitForEditor(offset);
  if (resetUrl !== url) await assert.rejects(fetch(url));
  await open(resetUrl);
  await expectStyle('width', '180px');
  await expectStyle('backgroundColor', 'rgb(67, 56, 202)');
  await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
  assert.equal(
    await page.getByRole('button', { name: 'Annotation 1, Draft', exact: true }).count(),
    0,
  );
  assert.deepEqual(snapshot(app, sampleFiles), initial);
  assert.ok(!fs.existsSync(path.join(app, extra)));
  assertOriginUnchanged();
  await assertUnrelatedServing();
  assert.deepEqual(errors, []);
  console.log('PASS: reset removes only generated edits and keeps the existing development server');

  await closeCli();
  if (posix) {
    assert.equal(
      await pollPreview(
        () => fs.existsSync(session),
        (exists) => !exists,
      ),
      false,
    );
    await assert.rejects(fetch(resetUrl));
    console.log('PASS: Ctrl+C removes temporary files and closes the playground port');
  } else {
    console.log('SKIP: Ctrl+C cleanup requires a Windows console interrupt harness');
  }
  assertOriginUnchanged();
  await assertUnrelatedServing();

  // Pass these settings to the CLI itself, after pnpm dlx would have installed the package.
  startCli(process.execPath, [path.join(repo, 'dist', 'cli.js'), 'playground'], {
    pnpm_config_lockfile_dir: origin,
    pnpm_config_modules_dir: path.join(origin, 'node_modules'),
    pnpm_config_virtual_store_dir: path.join(origin, 'virtual-store'),
  });
  await waitForEditor();
  assertOriginUnchanged();
  await closeCli();
  assertOriginUnchanged();
  await assertUnrelatedServing();
  console.log('PASS: inherited pnpm paths leave the calling project unchanged');
} catch (error) {
  console.error(output);
  throw error;
} finally {
  try {
    await closeCli();
  } finally {
    await browser?.close();
    await unrelated?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
