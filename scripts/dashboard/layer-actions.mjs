import assert from 'node:assert/strict';
import { expect } from 'playwright/test';

export async function moveInside(page, from, to, allowed = true) {
  const grip = from.locator('.layer-grip');
  await grip.scrollIntoViewIfNeeded();
  await to.scrollIntoViewIfNeeded();
  const start = await grip.boundingBox();
  const end = await to.boundingBox();
  assert.ok(start && end);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  try {
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 5 });
    if (allowed) await expect(to).toHaveAttribute('data-drop', 'inside');
    else await expect(to).not.toHaveAttribute('data-drop', /.+/);
  } finally {
    await page.mouse.up();
  }
}

export async function expectLayerSelection(page, target) {
  await expect(target).toHaveAttribute('data-tenaoshi-selected');
  const source = await target.getAttribute('data-source');
  assert.ok(source);
  await expect
    .poll(() => page.locator('.selection-title .selection-source').getAttribute('title'))
    .toContain(source);
}
