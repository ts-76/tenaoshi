import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'playwright/test';
import { expectLayerSelection } from './layer-actions.mjs';

export function callerFixture({ name, src }) {
  const vue = name === 'vue';
  const markup = '<main>\n<Card><p>Same</p></Card>\n<Card><p>Same</p></Card>\n</main>';
  const parent =
    '<script' +
    (vue ? ' setup' : '') +
    '>import Card from "./Card.' +
    name +
    '";</script>\n' +
    (vue ? '<template>' + markup + '</template>' : markup);
  const child = vue
    ? '<template><article><slot /></article></template>'
    : '<script>let { children } = $props();</script><article>{@render children()}</article>';
  writeFileSync(join(src, 'App.' + name), parent);
  writeFileSync(join(src, 'Card.' + name), child);
}
export async function checkCaller({ name, src }, page, url, editor) {
  const file = 'App.' + name;
  const read = () => [file, 'Card.' + name].map((f) => readFileSync(join(src, f), 'utf8'));
  const before = read();
  const frame = page.frameLocator('iframe[title="App preview"]');
  const nodes = frame.locator('article p');
  const button = (label) => page.getByRole('button', { name: label, exact: true });
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await page.getByLabel('Writeback mode').selectOption('staged');
  await expect(nodes).toHaveText(['Same', 'Same']);
  const path = 'src/' + file;
  for (const index of [0, 1])
    await expect(nodes.nth(index)).toHaveAttribute('data-source', path + ':' + (index + 3) + ':7');
  const node = nodes.last();
  async function select() {
    await expect(node).toHaveAttribute(
      'data-source-revision',
      createHash('sha256').update(read()[0]).digest('hex'),
      { timeout: 15000 },
    );
    await node.click();
    await expectLayerSelection(page, node);
    await expect(page.locator('.inspector-scroll')).toContainText('Only the caller');
  }
  await select();
  const field = page.getByRole('textbox', { name: 'Text content', exact: true });
  await field.click();
  await field.fill('New');
  await button('Apply text').click();
  await button('Review changes').click();
  const dialog = page.getByRole('dialog', { name: 'Source changes' });
  await expect(dialog.locator('pre')).toHaveCount(1);
  await expect(dialog.getByLabel('Diff for ' + path, { exact: true })).toContainText('New');
  assert.deepEqual(read(), before);
  await button('Apply changes').click();
  await expect(button('Review changes')).toHaveCount(0);
  await expect(nodes).toHaveText(['Same', 'New']);
  assert.deepEqual(read(), [
    before[0].replace('Same</p></Card>\n</main>', 'New</p></Card>\n</main>'),
    before[1],
  ]);
  await select();
  await expect(field).toHaveValue('New');
  await button('Undo').click();
  await expect(nodes).toHaveText(['Same', 'Same']);
  await expect(button('Undo')).toBeDisabled();
  assert.deepEqual(read(), before);
  console.log(name, 'PASS: caller positions, staged text, separate instances, Undo');
}
