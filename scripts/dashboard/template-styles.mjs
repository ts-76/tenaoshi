import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { expect } from 'playwright/test';

export async function verifyTemplateStyles({
  page,
  button,
  h1,
  header,
  original,
  key,
  css,
  readSources,
  project,
  beforeConflict,
}) {
  const mode = page.getByLabel('Writeback mode');
  const destination = page.getByRole('combobox', { name: 'Edit styles in', exact: true });
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  const review = button('Review changes');
  const dialog = page.getByRole('dialog', { name: 'Source changes' });
  const apply = dialog.getByRole('button', { name: 'Apply changes', exact: true });
  const undo = button('Undo');
  const before = await h1.evaluate((el) => getComputedStyle(el).width);
  const stamp = await h1.getAttribute('data-source');
  assert.ok(stamp);
  assert.equal(resolve(project.app, stamp.replace(/:\d+:\d+$/, '')), join(project.app, key));
  await h1.click();
  await expect(h1).toHaveAttribute('data-tenaoshi-selected');
  await mode.selectOption('staged');
  await destination.click();
  await page.getByRole('option', { name: 'New class in ' + basename(css), exact: true }).click();

  async function stage(value, expected) {
    await width.fill(String(value));
    await width.press('Enter');
    await review.click();
    await expect(apply).toBeEnabled();
    const diff = dialog.getByLabel('Diff for ' + css, { exact: true });
    await expect(diff).toContainText('width: ' + value + 'px;');
    assert.deepEqual(readSources(), expected);
  }
  async function save(value) {
    await apply.click();
    await expect(review).toHaveCount(0);
    await expect(h1).toHaveCSS('width', value + 'px', { timeout: 15000 });
    await expect(h1).toHaveAttribute('data-source', stamp);
    await expect(h1).toHaveAttribute('data-tenaoshi-selected');
    if (project.mixed) await expect(header).toHaveCSS('isolation', 'isolate');
  }

  // Check the authored name in the approved diff. Svelte also adds a scoped class to the DOM.
  await stage(240, original);
  await expect(dialog.locator('pre')).toHaveCount(2);
  const change = await dialog.getByLabel('Diff for ' + key, { exact: true }).innerText();
  const className = change.match(/<h1 class="([a-z][a-z0-9-]*)">/)?.[1];
  assert.ok(className, change);
  await expect(dialog.getByLabel('Diff for ' + css, { exact: true })).toContainText(
    '.' + className + ' {',
  );
  await save(240);
  await expect(h1).toContainClass(className);
  const added = {
    ...original,
    [key]: original[key].replace('<h1>', '<h1 class="' + className + '">'),
    [css]: original[css].replace('@media', '.' + className + ' {\n  width: 240px;\n}\n@media'),
  };
  assert.deepEqual(readSources(), added);
  if (key.endsWith('.astro')) {
    // The staged preview can show the new width before Astro reloads the page.
    await expect(h1).toHaveAttribute(
      'data-source-revision',
      createHash('sha256').update(added[key]).digest('hex'),
      { timeout: 15000 },
    );
    await expect(h1).toHaveAttribute('data-tenaoshi-selected');
  }
  await h1.click();
  await destination.click();
  await page
    .getByRole('option', { name: '.' + className + ' · Base · ' + basename(css), exact: true })
    .click();
  await stage(315, added);
  await expect(dialog.locator('pre')).toHaveCount(1);
  await save(315);
  assert.deepEqual(readSources(), {
    ...added,
    [css]: added[css].replace('width: 240px;', 'width: 315px;'),
  });
  await undo.click();
  await expect(h1).toHaveCSS('width', '240px');
  assert.deepEqual(readSources(), added);
  await undo.click();
  await expect(h1).toHaveCSS('width', before);
  await expect(h1).not.toContainClass(className);
  assert.deepEqual(readSources(), original);
  await expect(undo).toBeDisabled();
  console.log(project.name, 'PASS: reviewed class, CSS width and both Undo steps');

  if (project.mixed || beforeConflict) {
    await h1.click();
    await destination.click();
    await page.getByRole('option', { name: 'New class in ' + basename(css), exact: true }).click();
    await stage(280, original);
    if (beforeConflict) {
      await beforeConflict();
      // Back must not retarget the open review to the new page's heading.
      await expect(dialog.locator('pre')).toHaveCount(2);
      await expect(dialog.getByLabel('Diff for ' + key, { exact: true })).toContainText(
        '<h1 class=',
      );
      await expect(dialog.getByLabel('Diff for ' + css, { exact: true })).toContainText(
        'width: 280px;',
      );
      assert.deepEqual(readSources(), original);
    }
    const external = original[css] + '\n/* external */\n';
    const path = join(project.app, css);
    try {
      writeFileSync(path, external);
      await expect(
        dialog.getByText('Source changed during review.', { exact: false }),
      ).toBeVisible();
      await expect(apply).toHaveCount(0);
      await dialog.getByRole('button', { name: 'Discard changes', exact: true }).click();
      await expect(review).toHaveCount(0);
      await expect(undo).toBeDisabled();
      assert.deepEqual(readSources(), { ...original, [css]: external });
    } finally {
      writeFileSync(path, original[css]);
    }
    console.log(project.name, 'PASS: external stylesheet change blocked approval');
  }
  await mode.selectOption('instant');
}
