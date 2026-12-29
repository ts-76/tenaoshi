import assert from 'node:assert/strict';
import { expect } from 'playwright/test';

async function moveInside(page, from, to) {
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
    await expect(to).toHaveAttribute('data-drop', 'inside');
  } finally {
    await page.mouse.up();
  }
}

export async function verifySolidStructure({
  page,
  frame,
  button,
  original,
  readSources,
  key,
  css,
  details,
}) {
  const tag = details ? 'main' : 'header';
  const component = details ? 'details' : 'overview';
  const parent = frame.locator(tag);
  const heading = parent.locator('h1');
  const title = await heading.innerText();
  const box = parent.locator(':scope > div');
  const child = box.locator('span');
  const layer = (name) => page.locator('.layer-select[title="' + name + '"]');
  const boxLayer = layer(component + '-div');
  const undo = button('Undo');
  const selected = async (target) => {
    await expect(target).toHaveAttribute('data-tenaoshi-selected');
    const source = await target.getAttribute('data-source');
    assert.ok(source);
    await expect
      .poll(() => page.locator('.selection-title .selection-source').getAttribute('title'))
      .toContain(source);
  };
  const h1 = '<h1>' + title + '</h1>';
  const div = '<div class="' + component + '-div">';
  const span = '<span class="' + component + '-span">New text</span>';
  const filled = div + span + '</div>';
  const boxCss = original[css].replace(
    '@media',
    '.' +
      component +
      '-div {\n  width: 100px;\n  height: 100px;\n  background-color: transparent;\n}\n@media',
  );
  const childCss = boxCss.replace(
    '@media',
    '.' +
      component +
      '-span {\n  width: 120px;\n  height: 32px;\n  display: inline-block;\n}\n@media',
  );
  const snapshot = (markup, stylesheet) => {
    const expected = {
      ...original,
      [key]: original[key].replace(h1 + '\n    </' + tag + '>', markup + '</' + tag + '>'),
      [css]: stylesheet,
    };
    assert.deepEqual(readSources(), expected);
    return expected;
  };

  await layer(tag).click();
  await selected(parent);
  await button('Frame').click();
  await button('Insert <div> inside <' + tag + '>').click();
  await selected(box);
  await expect(box).toHaveCSS('width', '100px');
  const empty = snapshot(h1 + '\n      ' + div + '</div>', boxCss);

  await button('Text').click();
  await button('Insert <span> inside <div>').click();
  await selected(child);
  await expect(child).toHaveCSS('width', '120px');
  const nested = snapshot(h1 + '\n      ' + filled, childCss);
  if (details) {
    const width = page.getByRole('textbox', { name: 'Width', exact: true });
    await width.fill('157');
    await width.press('Enter');
    const resized = childCss.replace('width: 120px;', 'width: 157px;');
    await expect.poll(() => readSources()[css]).toBe(resized);
    await expect(child).toHaveCSS('width', '157px');
    await selected(child);
    assert.deepEqual(readSources(), { ...nested, [css]: resized });
    await undo.click();
    await expect(child).toHaveCSS('width', '120px');
    assert.deepEqual(readSources(), nested);
  }

  await boxLayer.click();
  await selected(box);
  await boxLayer.press('Alt+ArrowUp');
  await expect(parent.locator(':scope > div + h1')).toHaveText(title);
  await selected(box);
  const reordered = snapshot(filled + '\n      ' + h1, childCss);

  await moveInside(page, layer(title).locator('..'), boxLayer.locator('..'));
  await expect(box.locator('span + h1')).toHaveText(title);
  await selected(heading);
  const moved = snapshot(div + span + h1 + '</div>\n    ', childCss);

  await page.keyboard.press('Delete');
  await expect(heading).toHaveCount(0);
  await expect(child).toHaveText('New text');
  snapshot(filled + '\n    ', childCss);

  await undo.click();
  await expect(box.locator('span + h1')).toHaveText(title);
  assert.deepEqual(readSources(), moved);
  await undo.click();
  await expect(parent.locator(':scope > div + h1')).toHaveText(title);
  assert.deepEqual(readSources(), reordered);
  await undo.click();
  await expect(parent.locator(':scope > h1 + div > span')).toHaveText('New text');
  assert.deepEqual(readSources(), nested);
  await undo.click();
  await expect(child).toHaveCount(0);
  assert.deepEqual(readSources(), empty);
  await undo.click();
  await expect(box).toHaveCount(0);
  await expect(heading).toHaveText(title);
  assert.deepEqual(readSources(), original);
  console.log('PASS: Solid frame, child, reorder, reparent, delete and Undo in', key);
}
