import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createServer } from 'vite';
const { tenaoshiSourceStamping } = await import(
  process.env.TENAOSHI_DESIGN_PLUGIN_URL ?? '../dist/vite-plugin.js'
);

const previousStateDir = process.env.TENAOSHI_ANNOTATION_STATE_DIR;
const browser = await chromium.launch();
const regular =
  '.card { padding: 16px; color: #2255aa; border-radius: 8px; }\n.banner { padding: 16px; color: #2255aa; border-radius: 8px; }\n';
async function trial(width, css) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'first-design-')));
  const file = join(root, 'app.css');
  process.env.TENAOSHI_ANNOTATION_STATE_DIR = join(root, '.state');
  let vite, page;
  const errors = [];
  try {
    await writeFile(file, css);
    await writeFile(
      join(root, 'index.html'),
      '<link rel="stylesheet" href="/app.css"><main class="card">Card</main><aside class="banner">Banner</aside>',
    );
    vite = await createServer({
      root,
      configFile: false,
      envFile: false,
      plugins: [tenaoshiSourceStamping()],
      server: { host: '127.0.0.1', port: 0 },
      logLevel: 'error',
    });
    await vite.listen();
    page = await browser.newPage({
      locale: 'ja-JP',
      viewport: { width, height: 800 },
    });
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://127.0.0.1:' + vite.httpServer.address().port + '/__tenaoshi/');
    const dialog = page.getByRole('dialog', { name: 'デザイントークン' });
    const button = (name) => page.getByRole('button', { name, exact: true });
    let total = 0;
    async function reach(name, limit) {
      const control =
        name === '書き出し' ? dialog.getByRole('button', { name, exact: true }) : button(name);
      await control.waitFor();
      let tabs = 0;
      while (tabs < limit && !(await control.evaluate((el) => el === document.activeElement))) {
        await page.keyboard.press('Tab');
        tabs++;
      }
      await expect(control).toBeFocused();
      await expect(control).toBeInViewport({ ratio: 0.98 });
      total += tabs;
      console.log(width, name, tabs);
    }
    for (const name of ['ツール', 'デザインシステム', '初期設定']) {
      await reach(name, 12);
      await page.keyboard.press('Enter');
    }
    await expect(dialog.getByRole('combobox', { name: /最小使用回数/ })).toBeFocused();
    await reach('トークンを提案', 1);
    await page.keyboard.press('Enter');
    await expect(dialog.locator('.setup-choice input').first()).toBeFocused();
    await reach(/^下書きに追加/, 10);
    await page.keyboard.press('Enter');
    await reach('下書きを保存', 0);
    await expect(dialog.getByRole('textbox', { name: 'トークン名', exact: true })).toBeEditable();
    await expect(dialog.getByRole('button', { name: '書き出し', exact: true })).toBeDisabled();
    await page.keyboard.press('Enter');
    await reach('書き出し', 0);
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('combobox', { name: '形式', exact: true })).toBeFocused();
    await reach('ファイルをダウンロード', 4);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.keyboard.press('Enter'),
    ]);
    assert.equal(download.suggestedFilename(), 'tokens.css');
    const content = await readFile(await download.path(), 'utf8');
    assert.equal(content.split('}')[0].match(/^\s*--[\w-]+:/gm)?.length, 6);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button('ツール')).toBeFocused();
    assert.deepEqual(errors, []);
    console.log('PASS', width, total, 'Tabs');
  } finally {
    await page?.close();
    await vite?.close();
    await rm(root, { recursive: true, force: true });
  }
}
try {
  for (const width of [1280, 390]) await trial(width, regular);
} finally {
  if (previousStateDir === undefined) delete process.env.TENAOSHI_ANNOTATION_STATE_DIR;
  else process.env.TENAOSHI_ANNOTATION_STATE_DIR = previousStateDir;
  await browser.close();
}
