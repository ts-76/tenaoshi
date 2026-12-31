import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import { expect } from 'playwright/test';

export function componentStylesFixture({ name, target, src }) {
  const read = (file) => readFileSync(file, 'utf8');
  const css = join(src, 'style.css');
  writeFileSync(
    css,
    read(css) + '\n.sample { width: 110px; }\n#overview .other { width: 173px; }\n',
  );
  const block = name === 'vue' ? '<style scoped>' : '<style>';
  const host = join(src, name === 'astro' ? 'pages/index.astro' : 'App.' + name);
  writeFileSync(
    host,
    read(host).replace('<Overview />', '<Overview /><div class="sample">Outside</div>') +
      '\n' +
      block +
      '.sample { color: blue; }</style>\n',
  );
  const prior = name === 'svelte' ? '' : block + '.workspace { color: green; }</style>\n';
  writeFileSync(
    target,
    read(target).replace(
      '<h1>',
      '<h2 class="other">External</h2><p class="sample">Inside</p><h1 class="sample">',
    ) +
      '\n' +
      prior +
      block +
      '\n/* Keep this rule */\n.sample { width: 153px; }\n.other { width: 120px; }\n</style>\n',
  );
}

export async function checkComponentStyles({ app, src, target, name }, page, url, editor) {
  const key = relative(app, target);
  const css = join(src, 'style.css');
  const read = () => [target, css].map((file) => readFileSync(file, 'utf8'));
  const original = read();
  const frame = page.frameLocator('iframe[title="App preview"]');
  const h1 = frame.locator('header h1');
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await expect(h1).toHaveCSS('width', '153px');
  await h1.click();
  await page.getByLabel('Writeback mode').selectOption('staged');
  const dialog = page.getByRole('dialog', { name: 'Source changes' });
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  const details = page.locator('.property-details > summary');
  await expect(page.locator('.property-overview')).toContainText(
    '.sample · Base · ' + basename(target),
  );
  await details.click();
  await expect(page.locator('.declaration-trace [data-status="Applied"]')).toContainText(
    'Editable',
  );
  await expect(frame.locator('.sample')).toHaveCount(3);
  const local = page.locator('.property-details .shared-impact');
  await local.locator('summary').click();
  await expect(local).toContainText('2 class matches');
  await expect(local).not.toContainText('Source candidates');
  await details.click();
  const other = frame.locator('header h2.other');
  await expect(other).toHaveCSS('width', '173px');
  await other.click();
  await expect(page.locator('.property-overview')).toContainText(
    '#overview .other · Base · style.css',
  );
  await width.fill('211');
  await width.press('Enter');
  await button('Review changes').click();
  await expect(dialog.locator('pre')).toHaveCount(1);
  await expect(dialog.getByLabel('Diff for ' + relative(app, css), { exact: true })).toContainText(
    'width: 211px;',
  );
  assert.deepEqual(read(), original);
  await button('Apply changes').click();
  await expect(other).toHaveCSS('width', '211px');
  assert.deepEqual(read(), [original[0], original[1].replace('173px', '211px')]);
  await button('Undo').click();
  await expect(other).toHaveCSS('width', '173px');
  assert.deepEqual(read(), original);
  await h1.click();
  async function review(value) {
    const destination = page.getByRole('combobox', { name: 'Edit styles in', exact: true });
    await destination.click();
    await page
      .getByRole('option', { name: '.sample · Base · ' + basename(target), exact: true })
      .click({ timeout: 6500 });
    await width.fill(String(value));
    await width.press('Enter');
    await button('Review changes').click();
    await expect(dialog.locator('pre')).toHaveCount(1);
    const impact = dialog.locator('.shared-impact');
    await impact.locator('summary').click();
    await expect(impact).toContainText('2 class matches');
    await expect(impact).toContainText('Other pages are unverified.');
    await expect(impact).not.toContainText('Source candidates');
    await expect(dialog.getByLabel('Diff for ' + key, { exact: true })).toContainText(
      'width: ' + value + 'px;',
    );
    assert.deepEqual(read(), original);
  }
  await review(245);
  await button('Apply changes').click();
  await expect(h1).toHaveCSS('width', '245px', { timeout: 15000 });
  await expect.poll(read).toEqual([original[0].replace('153px', '245px'), original[1]]);
  await button('Undo').click();
  await expect(h1).toHaveCSS('width', '153px', { timeout: 15000 });
  assert.deepEqual(read(), original);
  await expect(button('Undo')).toBeDisabled();
  await h1.click();
  await review(280);
  const external = original[0].replace('153px', '174px');
  writeFileSync(target, external);
  await expect(dialog.getByText('Source changed during review.', { exact: false })).toBeVisible();
  await expect(button('Apply changes')).toHaveCount(0);
  await button('Discard changes').click();
  await expect(button('Undo')).toBeDisabled();
  assert.deepEqual(read(), [external, original[1]]);
  console.log(name, 'PASS: component CSS, competing external selector, review, Undo and conflict');
}
