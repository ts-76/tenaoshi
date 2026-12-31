import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { expect } from 'playwright/test';
import { expectLayerSelection, moveInside } from './layer-actions.mjs';

const read = (file) => readFileSync(file, 'utf8');

export function structureFixture({ target }) {
  writeFileSync(
    target,
    read(target).replace(
      /<p class="workspace">.*?<\/p>/,
      '<div class="route-group"><p>Studio</p></div>',
    ),
  );
}

export async function checkStructure({ name, target }, page, url, editor) {
  const before = read(target);
  const group = '<div class="route-group"><p>Studio</p></div>';
  const title = '<h1>プロジェクト概要</h1>';
  const frame = page.frameLocator('iframe[title="App preview"]');
  const box = frame.locator('#overview .route-group');
  const head = frame.locator('#overview h1');
  const layer = page.locator('.layer-select[title="route-group"]');
  const selected = page.locator('.layer-row[data-selected="true"]');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const undo = button('Undo');
  const select = async () => {
    await head.click();
    await expectLayerSelection(page, head);
  };
  const check = async (expected) => {
    await expect(box).toHaveAttribute(
      'data-source-revision',
      createHash('sha256').update(read(target)).digest('hex'),
      { timeout: 15000 },
    );
    assert.equal(read(target).replace(/>\s+</g, '><'), expected.replace(/>\s+</g, '><'));
  };
  const restore = async () => {
    await undo.click();
    await expect.poll(() => read(target)).toBe(before);
    await check(before);
    await expect(frame.locator('#overview .route-group + h1')).toHaveCount(1);
    await expect(undo).toBeDisabled();
  };
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await select();
  await moveInside(
    page,
    selected,
    page.locator('.layer-select[title="stats"]').locator('..'),
    false,
  );
  await expect(undo).toBeDisabled();
  assert.equal(read(target), before);
  await layer.click();
  await expectLayerSelection(page, box);
  await button('Frame').click();
  await button('Insert <div> inside <div>').click();
  await expect(box.locator('div')).toHaveCount(1);
  const added = name === 'solid' ? '<div class="overview-div"></div>' : '<div></div>';
  await check(before.replace(group, group.replace('</div>', added + '</div>')));
  await restore();

  await select();
  await layer.click();
  await expectLayerSelection(page, box);
  await layer.press('Alt+ArrowDown');
  await expect(frame.locator('#overview h1 + .route-group')).toHaveCount(1);
  await check(before.replace(title, '').replace(group, title + group));
  await restore();

  await select();
  await moveInside(page, selected, layer.locator('..'));
  await expect(box.locator('h1')).toHaveCount(1);
  await check(before.replace(title, '').replace(group, group.replace('</div>', title + '</div>')));
  await restore();

  await select();
  await selected.locator('.layer-select').press('Delete');
  await expect(head).toHaveCount(0);
  await check(before.replace(title, ''));
  await restore();
  console.log(
    'PASS: static insert, reorder, reparent, Delete and Undo with a foreign destination blocked',
  );
}
