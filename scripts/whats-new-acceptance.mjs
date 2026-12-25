import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import manifest from '../package.json' with { type: 'json' };
import releaseNotes from '../packages/overlay/src/react-editor/release-notes.json' with { type: 'json' };

const root = await mkdtemp(join(tmpdir(), 'tenaoshi-whats-new-'));
process.env.TENAOSHI_ANNOTATION_STATE_DIR = join(root, 'annotation-state');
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
  assert.match(await version.locator('option:checked').textContent(), /Installed$/);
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
  assert.equal(await dialog.locator('time').getAttribute('datetime'), '2026-12-24');
  await dialog.getByRole('button', { name: 'Open Annotations' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: 'Annotations', selected: true }).waitFor();

  await trigger.click();
  await version.selectOption('0.1.1');
  await dialog.getByText(/Initial Tenaoshi release, based on Glide 2.0.4/).waitFor();
  assert.equal(await dialog.locator('time').getAttribute('datetime'), '2026-12-14');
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
} finally {
  await browser?.close();
  await editor?.stop();
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
