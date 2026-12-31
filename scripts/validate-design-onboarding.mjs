import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, firefox, webkit } from 'playwright';
import { expect } from 'playwright/test';
import { createServer } from 'vite';

const { tenaoshiSourceStamping } = await import(
  process.env.TENAOSHI_DESIGN_PLUGIN_URL ?? '../dist/vite-plugin.js'
);

const previousStateDir = process.env.TENAOSHI_ANNOTATION_STATE_DIR;
const engine = process.env.TENAOSHI_BROWSER ?? 'chromium';
const touch = process.argv.includes('--touch');
const browserType = new Map([chromium, firefox, webkit].map((type) => [type.name(), type])).get(
  engine,
);
if (!browserType) throw new Error('Expected chromium, firefox or webkit');
const browser = await browserType.launch();
console.log(engine, browser.version(), touch ? 'touch' : 'mouse');
const regular =
  '.card { padding: 16px; color: #2255aa; border-radius: 8px; }\n.banner { padding: 16px; color: #2255aa; border-radius: 8px; }\n';
const sparse = '.card { padding: 11px; }';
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
      hasTouch: touch,
      isMobile: touch && engine !== 'firefox',
      viewport: { width, height: 800 },
    });
    page.setDefaultTimeout(12000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://127.0.0.1:' + vite.httpServer.address().port + '/__tenaoshi/');
    if (touch) {
      // WebKit can report zero maxTouchPoints even when it delivers trusted touch events.
      await page.evaluate(() => {
        window.firstTouch = new Promise((resolve) => {
          document.addEventListener('touchstart', (event) => resolve(event.isTrusted), {
            once: true,
            capture: true,
          });
          setTimeout(() => resolve(false), 10000);
        });
      });
      assert.equal(await page.evaluate(() => window.innerWidth), width);
    }
    const btn = (name, scope = page) =>
      scope.getByRole('button', { name, exact: typeof name === 'string' });
    const click = async (name, scope = page) => {
      if (touch) await btn(name, scope).tap();
      else await btn(name, scope).click();
      console.log(width, name);
    };
    await click('ツール');
    if (touch) assert.equal(await page.evaluate(() => window.firstTouch), true);
    await click('デザインシステム');
    const dialog = page.getByRole('dialog', { name: 'デザイントークン' });
    const inspect = async (stage) => {
      const metrics = await dialog.evaluate((el) => ({
        width: el.clientWidth,
        scroll: el.scrollWidth,
        height: el.clientHeight,
        offscreen: [...el.querySelectorAll('button')].filter(
          (b) => b.offsetWidth && b.getBoundingClientRect().top >= innerHeight,
        ).length,
      }));
      assert.ok(metrics.scroll <= metrics.width + 1, stage + ' exceeds dialog');
      console.log(width, stage, metrics);
    };
    const visibleAction = async (name) => {
      const action = btn(name, dialog);
      await expect(action).toBeInViewport({ ratio: 0.98 });
      assert.ok(
        await action.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
          );
        }),
        String(name) + ' is obscured',
      );
    };
    await dialog.getByText('デザインシステムを作成', { exact: true }).waitFor();
    await visibleAction('初期設定');
    await inspect('dashboard');
    await click('初期設定', dialog);
    await visibleAction('トークンを提案');
    await click('トークンを提案', dialog);
    if (css === sparse) {
      await dialog.getByText('この使用回数で追加できる候補はありません。').waitFor();
      await click('既存のトークンを読み込む', dialog);
      await expect(dialog.getByRole('combobox', { name: /読み込み形式/ })).toBeFocused();
      await click('初期設定', dialog);
      await click('トークンを提案', dialog);
      await click('ブランドカラーから作成', dialog);
      await dialog.getByLabel('ブランドカラー').first().waitFor();
      await click('初期設定', dialog);
      await click('トークンを提案', dialog);
      await click('1回だけ使った値も含める', dialog);
    }
    await btn(/^下書きに追加/, dialog).waitFor();
    await inspect('suggestions');
    await visibleAction(/^下書きに追加/);
    const last = dialog.locator('.setup-choice input').last();
    if (touch) {
      await last.tap();
      await expect(last).not.toBeChecked();
      await last.tap();
      await expect(last).toBeChecked();
    } else {
      await last.uncheck();
      await last.check();
    }
    await click(/^下書きに追加/, dialog);
    await click('下書きを保存', dialog);
    await click('書き出し', dialog);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      click('ファイルをダウンロード', dialog),
    ]);
    assert.equal(download.suggestedFilename(), 'tokens.css');
    const output = await readFile(await download.path(), 'utf8');
    assert.ok(output.includes(css === regular ? '16px' : '11px'));
    const declarations = output.split('}')[0].match(/^\s*--[\w-]+:/gm);
    assert.equal(declarations?.length, css === regular ? 6 : 2);
    console.log('Downloaded CSS', declarations.length);
    await inspect('export');
    assert.equal(await readFile(file, 'utf8'), css);
    await click('閉じる', dialog);
    await dialog.waitFor({ state: 'hidden' });
    await page.reload();
    await click('ツール');
    await click('デザインシステム');
    await dialog.getByText(/登録済みトークンの参照 .*うち 0 箇所/).waitFor();
    await click('作業画面 · 監査', dialog);
    const help = dialog.getByText(/スコアの見方と改善方法/);
    if (touch) await help.tap();
    else await help.click();
    await dialog.getByText(/CI は項目ごとの下限/).waitFor();
    await click('作業画面 · ダッシュボード', dialog);
    await click(/^置換候補を確認/, dialog);
    const choice = dialog
      .getByRole('combobox')
      .filter({ has: page.getByRole('option', { name: '変更しない' }) })
      .first();
    await choice.waitFor();
    await inspect('migrate');
    const apply = btn('変更を適用', dialog);
    const replacement = 'var(--space-inset-default, ' + (css === regular ? '16px' : '11px') + ')';
    await visibleAction('変更を適用');
    await expect(apply).toBeDisabled();
    await choice.selectOption({ label: '--space-inset-default' });
    await expect(dialog.locator('.source-diff-file pre')).toContainText(replacement);
    await expect(apply).toBeEnabled();
    await visibleAction('変更を適用');
    assert.equal(await readFile(file, 'utf8'), css);
    await click('変更を適用', dialog);
    await dialog.waitFor({ state: 'hidden' });
    await expect.poll(() => readFile(file, 'utf8')).toContain(replacement);
    await click('ツール');
    await click('デザインシステム');
    await dialog.getByText(/登録済みトークンの参照 .*うち 1 箇所/).waitFor();
    await click('閉じる', dialog);
    await click('元に戻す');
    await expect.poll(() => readFile(file, 'utf8')).toBe(css);
    assert.deepEqual(errors, []);
    console.log('PASS', width, css === regular ? 'regular' : 'sparse');
  } catch (e) {
    console.log(errors);
    if (page)
      console.log(
        (
          await page
            .getByRole('dialog')
            .first()
            .ariaSnapshot({ timeout: 1000 })
            .catch(() => '')
        ).slice(0, 1200),
      );
    throw e;
  } finally {
    await page?.close();
    await vite?.close();
    await rm(root, { recursive: true, force: true });
  }
}
try {
  for (const [width, css] of [
    [touch ? 320 : 1280, regular],
    [600, sparse],
    [390, regular],
  ]) {
    try {
      await trial(width, css);
    } catch (e) {
      console.error(width, e.stack.slice(0, 850));
      process.exitCode = 1;
    }
  }
} finally {
  if (previousStateDir === undefined) delete process.env.TENAOSHI_ANNOTATION_STATE_DIR;
  else process.env.TENAOSHI_ANNOTATION_STATE_DIR = previousStateDir;
  await browser.close();
}
