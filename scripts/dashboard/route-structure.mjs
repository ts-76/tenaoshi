import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { expect } from 'playwright/test';
import { expectLayerSelection, moveInside } from './layer-actions.mjs';

export async function verifyRouteStructure({ page, parent, undo, original, key, readSources }) {
  const source = original[key];
  const [, group, gap, title] = source.match(
    /(<div class="route-group"><span>Studio<\/span><\/div>)(\s*)(<h[12][^>]*>[^<]+<\/h[12]>)/,
  );
  const tag = title.slice(1, 3);
  const heading = parent.locator(tag);
  const box = parent.locator(':scope > .route-group');
  const layer = page.locator('.layer-select[title="route-group"]');
  const check = async (code) => {
    await expect(box).toHaveAttribute(
      'data-source-revision',
      createHash('sha256').update(code).digest('hex'),
      { timeout: 15000 },
    );
    assert.deepEqual(readSources(), { ...original, [key]: code });
  };
  const reordered = source.replace(group + gap + title, title + gap + group);
  const moved = reordered
    .replace(title, '')
    .replace(group, group.replace('</div>', title + '</div>'));
  const deleted = moved.replace(title, '');

  await layer.click();
  await expectLayerSelection(page, box);
  await layer.press('Alt+ArrowDown');
  await expect(parent.locator(':scope > ' + tag + ' + .route-group')).toHaveCount(1);
  await check(reordered);
  await expectLayerSelection(page, box);

  // The SvelteKit layout and page deliberately use the same heading text.
  await heading.click();
  await expectLayerSelection(page, heading);
  await moveInside(page, page.locator('.layer-row[data-selected="true"]'), layer.locator('..'));
  await expect(box.locator('span + ' + tag)).toHaveCount(1);
  await check(moved);
  await expectLayerSelection(page, heading);

  await page.keyboard.press('Delete');
  await expect(heading).toHaveCount(0);
  await expect(box.locator('span')).toHaveText('Studio');
  await check(deleted);

  await undo.click();
  await expect(box.locator('span + ' + tag)).toHaveCount(1);
  await check(moved);
  await undo.click();
  await expect(parent.locator(':scope > ' + tag + ' + .route-group')).toHaveCount(1);
  await check(reordered);
  await undo.click();
  await expect(parent.locator(':scope > .route-group + ' + tag)).toHaveCount(1);
  await check(source);
  await expect(undo).toBeDisabled();
  console.log('PASS: route reorder, reparent, delete and per-step Undo in', key);
}
