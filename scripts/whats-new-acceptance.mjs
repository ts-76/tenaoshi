import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import manifest from '../package.json' with { type: 'json' };
import releaseNotes from '../packages/overlay/src/react-editor/release-notes.json' with { type: 'json' };

const root = await mkdtemp(join(tmpdir(), 'tenaoshi-whats-new-'));
const cache = await mkdtemp(join(tmpdir(), 'tenaoshi-whats-new-cache-'));
process.env.TENAOSHI_ANNOTATION_STATE_DIR = join(root, 'annotation-state');
process.env.XDG_CACHE_HOME = cache;
const liveFetch = globalThis.fetch;
const latest = 'https://registry.npmjs.org/tenaoshi/latest';
const next = 'https://registry.npmjs.org/tenaoshi/next';
const repo = 'https://api.github.com/repos/ts-76/tenaoshi';
const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const outbound = [];
let rateLimited = false;
globalThis.fetch = async (url, options) => {
  if (typeof url !== 'string' || !url.startsWith('https://')) return liveFetch(url, options);
  outbound.push(url);
  assert.equal(options.redirect, 'error');
  assert.deepEqual(options.headers, { Accept: 'application/json' });
  if (rateLimited) return new Response(null, { status: 429 });
  if (url === latest || url === next) {
    return Response.json({
      name: 'tenaoshi',
      version: url === latest ? manifest.version : '0.3.0-beta.1',
      repository: { url: 'git+https://github.com/ts-76/tenaoshi.git' },
      gitHead: base,
    });
  }
  if (url === repo + '/git/ref/heads/main') return Response.json({ object: { sha: head } });
  assert.equal(url, repo + '/compare/' + base + '...' + head + '?per_page=1');
  return Response.json({ status: 'ahead', ahead_by: 3, behind_by: 0 });
};
let app, editor, browser;
try {
  await writeFile(join(root, 'index.html'), '<!doctype html><p>Release notes fixture</p>');
  app = await createServer({
    root,
    configFile: false,
    server: { host: '127.0.0.1', port: 0 },
  });
  await app.listen();
  editor = new TenaoshiServer(0, app.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch({ channel: 'chromium' });
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1500, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const origin = 'http://127.0.0.1:' + editor.server.address().port;
  const updatesPath = '/__tenaoshi/api/updates';
  assert.equal(
    (await fetch(origin + updatesPath + '?mode=manual', { method: 'POST' })).status,
    403,
  );
  assert.deepEqual(outbound, [], 'A request without the editor session cannot trigger a lookup');
  const trigger = page.getByRole('button', { name: /^What's New/ });
  const dialog = page.getByRole('dialog', { name: "What's New", exact: true });
  const version = dialog.getByRole('combobox', { name: 'Release', exact: true });

  await page.goto(origin);
  await page
    .getByRole('button', {
      name: `What's New · Unread ${releaseNotes.releases.length}`,
      exact: true,
    })
    .click();
  assert.equal(await version.inputValue(), manifest.version);
  assert.equal(await version.locator('option').first().getAttribute('value'), manifest.version);
  assert.match(await version.locator('option:checked').textContent(), /Running$/);
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  assert.equal(await close.evaluate((element) => document.activeElement === element), true);
  const zoomShortcutAllowed = await close.evaluate((element) =>
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key: '=', ctrlKey: true, bubbles: true, cancelable: true }),
    ),
  );
  assert.equal(zoomShortcutAllowed, true, 'The modal leaves the browser zoom shortcut available');

  await version.selectOption('0.2.0');
  await dialog.getByRole('heading', { name: 'Breaking changes' }).waitFor();
  assert.equal(
    await dialog.locator('.whats-new-version time').getAttribute('datetime'),
    '2026-12-24',
  );
  await dialog.getByRole('button', { name: 'Open Annotations' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: 'Annotations', selected: true }).waitFor();

  await trigger.click();
  await version.selectOption('0.1.1');
  await dialog.getByText(/Initial Tenaoshi release, based on Glide 2.0.4/).waitFor();
  assert.equal(
    await dialog.locator('.whats-new-version time').getAttribute('datetime'),
    '2026-12-14',
  );
  assert.equal(await dialog.getByRole('button', { name: 'Open Annotations' }).count(), 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await trigger.evaluate((element) => document.activeElement === element), true);

  await page.reload();
  await trigger.click();
  for (const read of new Set([manifest.version, '0.2.0', '0.1.1'])) {
    assert.doesNotMatch(await version.locator(`option[value="${read}"]`).textContent(), /Unread/);
  }
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('combobox', { name: 'Editor language' }).selectOption('ja');

  await context.setOffline(true);
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  await page.setViewportSize({ width: 320, height: 720 });
  assert.ok(
    await page
      .locator('.workbench-header')
      .evaluate(
        (header) =>
          header.scrollWidth <= header.clientWidth && header.scrollHeight <= header.clientHeight,
      ),
    'Editor controls fit in the 320 px header',
  );
  await page.getByRole('button', { name: /^リリース履歴/ }).click();
  const japanese = page.getByRole('dialog', { name: 'リリース履歴', exact: true });
  const japaneseVersion = japanese.getByRole('combobox', { name: 'リリース', exact: true });
  await japaneseVersion.selectOption('0.2.0');
  await japanese.getByRole('heading', { name: '破壊的変更' }).waitFor();
  await japanese.getByText(/最近の MCP の操作/).waitFor();
  await japanese.getByText('#216', { exact: true }).waitFor();
  await japaneseVersion.selectOption('0.1.1');
  await japanese.getByText(/Tenaoshi の初回リリース/).waitFor();

  await context.setOffline(false);
  await page.route(origin + '/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /(<script id="editor-config" type="application\/json">)(.*?)(<\/script>)/,
      (_, start, json, end) => {
        const { annotationsUrl, ...config } = JSON.parse(json);
        assert.ok(annotationsUrl, 'The fixture initially supports the Annotations shortcut');
        return start + JSON.stringify(config).replaceAll('<', '\\u003c') + end;
      },
    );
    await route.fulfill({ response, body });
  });
  await page.reload();
  await page.getByRole('button', { name: /^リリース履歴/ }).click();
  await japaneseVersion.selectOption('0.2.0');
  const plainNote = japanese.getByRole('listitem').filter({ hasText: '最近の MCP の操作' });
  await plainNote.waitFor();
  assert.equal(await plainNote.getByRole('button').count(), 0);
  assert.equal(await plainNote.getByRole('link').count(), 0);

  console.log(
    'PASS: bundled English and Japanese release notes, offline reading, read persistence, and shortcuts.',
  );

  await japanese.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('combobox', { name: '表示言語' }).selectOption('en');
  const installed = join(root, 'node_modules', 'tenaoshi');
  await mkdir(installed, { recursive: true });
  await writeFile(
    join(installed, 'package.json'),
    JSON.stringify({ name: 'tenaoshi', version: '0.1.0' }),
  );
  await trigger.click();
  await dialog.locator('.update-notice summary').click();
  const updatePanel = dialog.locator('.update-notice');
  await updatePanel.locator('dl').getByText('Restart required', { exact: true }).waitFor();
  await updatePanel.getByText('Update available', { exact: true }).waitFor();
  await updatePanel.getByText('Unpublished changes', { exact: true }).waitFor();
  const build = JSON.parse(
    await readFile(new URL('../dist/build-info.json', import.meta.url), 'utf8'),
  );
  if (build.sha) await updatePanel.getByText(build.sha, { exact: true }).waitFor();
  assert.equal(
    outbound.filter((url) => url === latest).length,
    1,
    'Automatic checks use the cache',
  );
  assert.equal(outbound.includes(next), false, 'Preview is opt-in');

  const other = await context.newPage();
  const otherInitialCheck = other.waitForResponse((response) =>
    response.url().includes(updatesPath + '?mode=auto&preview=0'),
  );
  await other.goto(origin);
  assert.equal((await otherInitialCheck).status(), 200);
  await other.getByRole('button', { name: /^What's New/ }).click();
  const otherPanel = other
    .getByRole('dialog', { name: "What's New", exact: true })
    .locator('.update-notice');
  await otherPanel.locator('summary').click();
  assert.equal(
    await otherPanel.getByRole('checkbox', { name: 'Check automatically' }).isChecked(),
    true,
  );

  const automatic = updatePanel.getByRole('checkbox', { name: 'Check automatically' });
  const otherLocal = other.waitForResponse((response) =>
    response.url().includes(updatesPath + '?mode=local&preview=0'),
  );
  await automatic.uncheck();
  assert.equal((await otherLocal).status(), 200);
  await otherPanel.getByRole('checkbox', { name: 'Check automatically', checked: false }).waitFor();
  const otherPreview = other.waitForResponse((response) =>
    response.url().includes(updatesPath + '?mode=local&preview=1'),
  );
  await updatePanel.getByRole('checkbox', { name: 'Use preview channel (next)' }).check();
  assert.equal((await otherPreview).status(), 200);
  await otherPanel
    .getByRole('checkbox', { name: 'Use preview channel (next)', checked: true })
    .waitFor();
  assert.equal(outbound.filter((url) => url === latest).length, 1);
  assert.equal(
    outbound.includes(next),
    false,
    'Syncing the preview choice leaves automatic checks disabled',
  );
  await other.close();

  const checkNow = updatePanel.getByRole('button', { name: 'Check now' });
  const manual = page.waitForResponse((response) =>
    response.url().includes(updatesPath + '?mode=manual&preview=1'),
  );
  await checkNow.click();
  const manualResult = await manual;
  assert.equal(manualResult.status(), 200);
  assert.equal((await manualResult.json()).next.value.version, '0.3.0-beta.1');
  const previewVersion = updatePanel.locator('dt:text-is("npm next") + dd');
  await previewVersion.filter({ hasText: /^v0\.3\.0-beta\.1(?!\d)/ }).waitFor();
  assert.equal(outbound.filter((url) => url === next).length, 1);
  assert.equal(
    outbound.filter((url) => url === latest).length,
    2,
    'Manual checks bypass the cache',
  );

  rateLimited = true;
  await checkNow.click();
  await updatePanel
    .getByText(/^Previous result /)
    .first()
    .waitFor();
  assert.equal(await updatePanel.getByText(/^Previous result /).count(), 3);
  assert.match(await previewVersion.textContent(), /^v0\.3\.0-beta\.1(?!\d)/);
  const previousCount = outbound.length;
  const local = page.waitForResponse((response) =>
    response.url().includes(updatesPath + '?mode=local'),
  );
  await page.reload();
  assert.equal((await local).status(), 200);
  await trigger.click();
  await dialog.locator('.update-notice summary').click();
  assert.equal(await automatic.isChecked(), false);
  assert.equal(
    await updatePanel.getByRole('checkbox', { name: 'Use preview channel (next)' }).isChecked(),
    true,
  );
  assert.equal(outbound.length, previousCount, 'Disabled automatic checks survive reload');
  console.log(
    'PASS: running and installed updates, opt-in preview, cross-tab preferences, cache, manual refresh and stale results in Chromium.',
  );
} finally {
  globalThis.fetch = liveFetch;
  await browser?.close();
  await editor?.stop();
  await app?.close();
  await rm(root, { recursive: true, force: true });
  await rm(cache, { recursive: true, force: true });
}
