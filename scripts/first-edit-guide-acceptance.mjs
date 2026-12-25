import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'playwright/test';
import { pollPreview } from './acceptance-poll.mjs';

export async function checkFirstEditGuide(browser, url, root, playground) {
  const css = join(root, 'card.css');
  const jsx = join(root, 'App.jsx');
  const initial = readFileSync(css, 'utf8');
  const source = readFileSync(jsx, 'utf8');
  const fixture = source.replace(
    '<button className="card">First edit</button>',
    '<><button className="card">First edit</button><p>Another layer</p></>',
  );
  assert.notEqual(fixture, source);
  writeFileSync(jsx, fixture);

  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const frame = (view) => view.frameLocator('iframe[title="App preview"]');
  const sample = (view) => frame(view).getByRole('button', { name: 'First edit' });
  const guide = page.locator('.first-edit-guide');
  const button = (view, name) => view.getByRole('button', { name, exact: true });
  const hasWidth = async (width) => {
    const expected = initial.replace('180px', width + 'px');
    assert.equal(
      await pollPreview(
        () => readFileSync(css, 'utf8'),
        (value) => value === expected,
      ),
      expected,
    );
    assert.equal(readFileSync(jsx, 'utf8'), fixture);
  };
  const ready = (view) => view.locator('.connection-label[data-state="ready"]').waitFor();
  const change = async (view, value, label = 'Width') => {
    await sample(view).click();
    const field = view.getByRole('textbox', { name: label, exact: true });
    await field.fill(String(value));
    await field.press('Enter');
  };
  const help = async (ja = false) => {
    await page.getByRole('button', { name: ja ? /^リリース履歴/ : /^What's New/ }).click();
    await button(page, ja ? 'ヘルプ' : 'Help').click();
    return page.getByRole('dialog', { name: ja ? 'ヘルプ' : 'Help', exact: true });
  };
  const review = async (from, to, ja = false) => {
    await button(guide, ja ? '保存先を確認' : 'Check save destination').click();
    await expect(guide.locator('code')).toHaveText('card.css');
    await hasWidth(from);
    await button(guide, ja ? 'ガイドの差分を確認' : 'Review guided diff').click();
    const dialog = page.getByRole('dialog', { name: ja ? 'ソースの変更' : 'Source changes' });
    await expect(dialog.locator('[data-kind="remove"]')).toContainText(from + 'px');
    await expect(dialog.locator('[data-kind="add"]')).toContainText(to + 'px');
    await hasWidth(from);
    return dialog;
  };

  try {
    await page.goto(url);
    await ready(page);
    await frame(page).getByText('Another layer', { exact: true }).waitFor();
    await change(page, 200);
    await hasWidth(200);

    const writeback = page.getByRole('combobox', { name: 'Writeback mode' });
    await writeback.selectOption('staged');
    await change(page, 210);
    await expect(button(await help(), 'Start first edit guide')).toBeDisabled();
    await button(page.getByRole('dialog', { name: 'Help' }), 'Close').click();
    await button(page, 'Review changes').click();
    await button(page.getByRole('dialog', { name: 'Source changes' }), 'Discard changes').click();
    await hasWidth(200);
    await writeback.selectOption('instant');

    if (playground) await button(guide, 'Start first edit guide').click();
    else await button(await help(), 'Start first edit guide').click();
    await expect(guide).toContainText(playground ? 'Playground sample' : 'Project files');
    await expect(button(page, 'Undo')).toBeDisabled();

    for (const delayed of [false, true]) {
      if (delayed) {
        await page.evaluate(() => {
          function hold(event) {
            if (event.data?.type !== 'tenaoshi:inline-text-edit') return;
            window.removeEventListener('message', hold, true);
            event.stopImmediatePropagation();
            document.documentElement.dataset.heldInlineEdit = 'true';
            document.addEventListener('release-inline-edit', () => window.dispatchEvent(event), {
              once: true,
            });
          }
          window.addEventListener('message', hold, true);
        });
      }
      await sample(page).dblclick();
      const editable = frame(page).locator('button[contenteditable="plaintext-only"]');
      await editable.fill('Skipped inline edit');
      await editable.press('Enter');
      if (delayed)
        await expect(page.locator('html')).toHaveAttribute('data-held-inline-edit', 'true');
      await button(guide, delayed ? 'Skip guide' : 'Skip and discard guide draft').click();
      await expect(writeback).toHaveValue('instant');
      if (delayed)
        await page.evaluate(() => document.dispatchEvent(new Event('release-inline-edit')));
      await expect(sample(page)).toBeVisible();
      await hasWidth(200);
      await button(await help(), 'Resume first edit guide').click();
    }

    await change(page, 220);
    const firstReview = await review(200, 220);
    await button(firstReview, 'Close').click();
    await frame(page).getByText('Another layer', { exact: true }).click();
    await expect(guide).toContainText('Change a value in Properties');
    await expect(button(guide, 'Review guided diff')).toHaveCount(0);
    await change(page, 230);
    await button(guide, 'Skip and discard guide draft').click();
    await hasWidth(200);
    await page.reload();
    await ready(page);
    await expect(guide).toHaveCount(0);

    await page.getByRole('combobox', { name: 'Editor language' }).selectOption('ja');
    await button(await help(true), '初回編集ガイドを再開').click();
    await change(page, 240, '幅');
    await expect(button(guide, '保存先を確認')).toBeVisible();
    await page.reload();
    await ready(page);
    await expect(guide).toContainText('レイヤーを選んでください');
    await hasWidth(200);
    await change(page, 241, '幅');
    const reviewed = await review(200, 241, true);
    await button(
      reviewed,
      playground ? 'サンプルのファイルに適用' : 'プロジェクトのファイルに適用',
    ).click();
    await expect(button(guide, 'ガイドで保存した編集を取り消す')).toBeEnabled();
    await hasWidth(241);
    await page.reload();
    await ready(page);
    await button(guide, 'ガイドで保存した編集を取り消す').click();
    await expect(guide).toContainText('ガイドで保存した編集を取り消しました。');
    await hasWidth(200);

    await page.getByRole('combobox', { name: '表示言語' }).selectOption('en');
    await button(await help(), 'Run first edit guide again').click();
    await change(page, 245);
    await button(
      await review(200, 245),
      playground ? 'Apply to sample files' : 'Apply to project files',
    ).click();
    await hasWidth(245);
    const other = await browser.newPage({ locale: 'en-US' });
    try {
      await other.goto(url);
      await ready(other);
      await change(other, 260);
      await hasWidth(260);
      await expect(guide).toContainText('The history changed after this save');
      await expect(button(guide, 'Undo guided edit')).toHaveCount(0);
      await expect(button(page, 'Undo')).toBeDisabled();
      await hasWidth(260);
      for (const width of [245, 200, 180]) {
        await button(other, 'Undo').click();
        await hasWidth(width);
      }
    } finally {
      await other.close();
    }
    assert.deepEqual(errors, []);
    console.log(
      `PASS: ${playground ? 'Playground' : 'project'} first edit guide in English and Japanese, with draft isolation, reload, target change and guarded Undo`,
    );
  } finally {
    await page.close();
    writeFileSync(jsx, source);
  }
}
