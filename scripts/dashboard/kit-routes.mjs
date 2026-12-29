import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { expect } from 'playwright/test';
import { expectLayerSelection } from './layer-actions.mjs';
import { verifyRouteStructure } from './route-structure.mjs';

export async function verifyKitRoutes({ page, frame, button, field, original, readSources }) {
  const undo = button('Undo');
  const heading = (id) => frame.locator('#' + id + ' h2');
  const origin = await heading('home').evaluate(() => performance.timeOrigin);
  const title = 'Same label';
  const shared = 'src/routes/+layout.svelte';
  const css = 'src/routes/route.css';

  async function verifyTitle(id, file) {
    const h2 = heading(id);
    const contents = original[file];
    const prefix = contents.slice(0, contents.indexOf('<h2')).split('\n');
    const stamp = file + ':' + prefix.length + ':' + (prefix.at(-1).length + 1);
    await expect(h2).toHaveAttribute('data-source', stamp);
    const checkRevision = async (code) =>
      expect(h2).toHaveAttribute(
        'data-source-revision',
        createHash('sha256').update(code).digest('hex'),
        { timeout: 15000 },
      );
    await checkRevision(contents);
    await h2.click();
    await expectLayerSelection(page, h2);
    await expect(field).toHaveValue(title);
    await expect(field).toBeEditable();
    await field.click();
    await field.fill('Edited ' + id);
    await expect(field).toHaveValue('Edited ' + id);
    await button('Apply text').click();
    const after = contents.replace(title, 'Edited ' + id);
    await expect(h2).toHaveText('Edited ' + id, { timeout: 15000 });
    await checkRevision(after);
    assert.deepEqual(readSources(), { ...original, [file]: after });
    await undo.click();
    await expect(h2).toHaveText(title, { timeout: 15000 });
    await checkRevision(contents);
    assert.deepEqual(readSources(), original);
    console.log('sveltekit PASS: title and Undo in', file);
  }

  async function verifyPage(id, file) {
    const h2 = heading(id);
    await expect(h2).toHaveText(title);
    assert.equal(await h2.evaluate(() => performance.timeOrigin), origin);
    assert.equal(
      await frame
        .locator('script')
        .evaluateAll(
          (scripts) =>
            scripts.filter((s) => s.textContent.includes('__tenaoshi_initialized__')).length,
        ),
      1,
    );
    await verifyTitle('shared', shared);
    await verifyTitle(id, file);

    await h2.click();
    await expect(h2).toHaveCSS('width', '120px');
    const width = page.getByRole('textbox', { name: 'Width', exact: true });
    await width.fill('157');
    await width.press('Enter');
    await expect(h2).toHaveCSS('width', '157px', { timeout: 15000 });
    const resized = original[css].replace('120px', '157px');
    await expect.poll(() => readSources()[css]).toBe(resized);
    assert.deepEqual(readSources(), { ...original, [css]: resized });
    await undo.click();
    await expect(h2).toHaveCSS('width', '120px');
    assert.deepEqual(readSources(), original);
    console.log('sveltekit PASS: CSS and Undo on', id);

    const section = frame.locator('#' + id);
    // Select the section beside the fixed-width heading, below the route group.
    const y = await h2.evaluate(
      (node) =>
        node.getBoundingClientRect().top - node.parentElement.getBoundingClientRect().top + 8,
    );
    await section.click({ position: { x: 240, y } });
    await expect(section).toHaveAttribute('data-tenaoshi-selected');
    await button('Text').click();
    await button('Insert <span> inside <section>').click();
    const inserted = section.locator(':scope > span');
    await expect(inserted).toHaveText('New text', { timeout: 15000 });
    assert.deepEqual(readSources(), {
      ...original,
      [file]: original[file].replace('</section>', '<span>New text</span></section>'),
    });
    await undo.click();
    await expect(inserted).toHaveCount(0, { timeout: 15000 });
    assert.deepEqual(readSources(), original);
    console.log('sveltekit PASS: structure and Undo on', id);
    await verifyRouteStructure({ page, parent: section, undo, original, key: file, readSources });
    assert.equal(await h2.evaluate(() => performance.timeOrigin), origin);
  }

  await verifyPage('home', 'src/routes/+page.svelte');
  await heading('home').click();
  await expect(field).toHaveValue(title);
  await button('Preview').click();
  await frame.getByRole('link', { name: 'Details', exact: true }).click();
  await expect(heading('details')).toBeVisible();
  await button('Select').click();
  await expect(frame.locator('[data-tenaoshi-selected]')).toHaveCount(0);
  await expect(field).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(undo).toBeDisabled();
  assert.deepEqual(readSources(), original);
  await verifyPage('details', 'src/routes/details/+page.svelte');

  // Unlike a page heading, the layout survives the navigation. DOM removal
  // alone cannot invalidate this selection.
  await heading('shared').click();
  await expect(field).toHaveValue(title);
  await heading('shared').evaluate(() => history.back());
  await expect(heading('home')).toBeVisible();
  assert.equal(await heading('home').evaluate(() => performance.timeOrigin), origin);
  await expect(frame.locator('[data-tenaoshi-selected]')).toHaveCount(0);
  await expect(field).toHaveCount(0);
  assert.deepEqual(readSources(), original);
  console.log('sveltekit PASS: route and persistent layout selections cleared');
}
