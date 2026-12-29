import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { expect } from 'playwright/test';

export function batchFixture({ name, target }) {
  const header = '<header><h1 class="first">First</h1><p class="second">Second</p></header>';
  writeFileSync(
    target,
    (name === 'vue' ? '<template>' + header + '</template>' : header) +
      '\n' +
      (name === 'vue' ? '<style scoped>' : '<style>') +
      '.first { width: 150px; } .second { width: 160px; }</style>\n',
  );
}

export async function checkBatch({ name, target }, page, url, editor) {
  const read = () => readFileSync(target, 'utf8');
  const before = read();
  const frame = page.frameLocator('iframe[title="App preview"]');
  const first = frame.locator('header .first');
  const second = frame.locator('header .second');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog', { name: 'Source changes' });
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await page.getByLabel('Writeback mode').selectOption('staged');
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  async function stage(node, label, value) {
    await node.click();
    await expect(page.locator('.property-overview')).toContainText(
      '.' + label + ' · Base · ' + basename(target),
    );
    await width.fill(value);
    await width.press('Enter');
    await expect(button('Review changes')).toBeVisible();
  }
  for (const kind of ['text', 'width', 'conflict']) {
    await expect(first).toHaveCSS('width', '150px');
    await stage(first, 'first', '215');
    if (kind === 'width') await stage(second, 'second', '225');
    else {
      const text = page.getByRole('textbox', { name: 'Text content', exact: true });
      await text.click();
      await text.fill('A much longer title');
      await button('Apply text').click();
    }
    await button('Review changes').click();
    const diff = dialog.locator('pre');
    await expect(diff).toHaveCount(1);
    await expect(diff).toContainText('215px');
    await expect(diff).toContainText(kind === 'width' ? '225px' : 'A much longer title');
    assert.equal(read(), before);
    if (kind === 'conflict') {
      writeFileSync(target, before + '\n');
      await expect(
        dialog.getByText('Source changed during review.', { exact: false }),
      ).toBeVisible();
      await expect(button('Apply changes')).toHaveCount(0);
      await button('Discard changes').click();
      assert.equal(read(), before + '\n');
    } else {
      await button('Apply changes').click();
      await expect(first).toHaveCSS('width', '215px', { timeout: 15000 });
      if (kind === 'width') await expect(second).toHaveCSS('width', '225px');
      else await expect(first).toHaveText('A much longer title');
      assert.equal(
        read(),
        before
          .replace('150px', '215px')
          .replace(...(kind === 'width' ? ['160px', '225px'] : ['First', 'A much longer title'])),
      );
      await button('Undo').click();
      await expect(first).toHaveCSS('width', '150px', { timeout: 15000 });
      await expect(first).toHaveText('First');
      await expect(second).toHaveCSS('width', '160px');
      assert.equal(read(), before);
    }
    await expect(button('Undo')).toBeDisabled();
  }
  console.log(name, 'PASS: one component diff, one Undo and no partial write on conflict');
}
