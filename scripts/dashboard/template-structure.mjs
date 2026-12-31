import assert from 'node:assert/strict';
import { expect } from 'playwright/test';
import { expectLayerSelection, moveInside } from './layer-actions.mjs';

export async function verifyTemplateStructure({
  page,
  header,
  button,
  project,
  key,
  original,
  readSources,
}) {
  const heading = header.locator('h1');
  const title = await heading.innerText();
  const layer = (label) => page.locator('.layer-select[title="' + label + '"]');
  const root = layer(project.mixed ? 'overview' : 'header');
  const row = layer(title);
  const box = header.locator(':scope > div');
  const undo = button('Undo');
  const check = (source) => assert.deepEqual(readSources(), { ...original, [key]: source });
  const source = original[key];
  const h1 = '<h1>' + title + '</h1>';

  await root.click();
  await expectLayerSelection(page, header);
  const restrictions = page.locator('.inspector-scroll details').filter({
    has: page.getByText('Unavailable edits', { exact: true }),
  });
  await expect(restrictions).toContainText('Delete');
  await page.keyboard.press('Delete');
  await expect(header).toHaveCount(1);
  await expect(undo).toBeDisabled();
  check(source);

  await row.click();
  await expectLayerSelection(page, heading);
  if (project.mixed || ['html', 'astro-react'].includes(project.name)) {
    await moveInside(page, row.locator('..'), layer('stats').locator('..'));
    await expect(page.locator('.canvas-error')).toContainText(
      'Choose explicitly closed static elements',
    );
    await expect(undo).toBeDisabled();
    await expectLayerSelection(page, heading);
    check(source);
  }
  await row.press('Alt+ArrowUp');
  await expect(header.locator(':scope > h1 + p')).toContainClass('workspace');
  await expectLayerSelection(page, heading);
  const reordered = source.replace(
    /(<p class="workspace">[^<]+<\/p>)(\s*)(<h1>[^<]+<\/h1>)/,
    '$3$2$1',
  );
  check(reordered);

  await root.click();
  await expectLayerSelection(page, header);
  await button('Frame').click();
  await button('Insert <div> inside <header>').click();
  await expectLayerSelection(page, box);
  const inserted = reordered.replace('</header>', '<div></div></header>');
  check(inserted);

  const selectedRow = page.locator('.layer-row[data-selected="true"]');
  await moveInside(page, row.locator('..'), selectedRow);
  await expect(box.locator(':scope > h1')).toHaveText(title);
  await expectLayerSelection(page, heading);
  const moved = inserted
    .replace(h1, '')
    .replace('<div></div></header>', '<div>' + h1 + '</div></header>');
  check(moved);

  await page.keyboard.press('Delete');
  await expect(heading).toHaveCount(0);
  await expectLayerSelection(page, box);
  check(moved.replace(h1, ''));

  await undo.click();
  await expect(box.locator(':scope > h1')).toHaveText(title);
  check(moved);
  await undo.click();
  await expect(header.locator(':scope > h1 + p + div')).toHaveCount(1);
  check(inserted);
  await undo.click();
  await expect(box).toHaveCount(0);
  await expect(header.locator(':scope > h1 + p')).toContainClass('workspace');
  check(reordered);
  await undo.click();
  await expect(header.locator(':scope > p + h1')).toHaveText(title);
  await expect(undo).toBeDisabled();
  check(source);
  console.log(
    project.name,
    'PASS: template boundary, reorder, insert, reparent, delete and Undo in',
    key,
  );
}
