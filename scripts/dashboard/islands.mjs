import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { moveInside } from './layer-actions.mjs';
import { expect } from 'playwright/test';

export function islandFixture({ src, island }) {
  mkdirSync(join(src, 'pages'), { recursive: true });
  for (const name of ['Loaded', 'Later']) {
    const child = '<button id="' + name + '">Same title</button>';
    const code =
      island === 'vue'
        ? '<template>' + child + '</template>'
        : island === 'jsx'
          ? 'export default function ' + name + '(){return ' + child + '}'
          : child;
    writeFileSync(join(src, name + '.' + island), code);
  }
  writeFileSync(
    join(src, 'pages/index.astro'),
    `---
import Loaded from '../Loaded.${island}';
import Later from '../Later.${island}';
---
<html><head><title>Islands</title></head><body>
<header><h1>Same title</h1></header>
<Loaded client:load />
<div style="height:300vh"></div>
<Later client:visible />
</body></html>`,
  );
}

export async function checkIslands({ name, app, src, island }, page, url, editor) {
  const files = ['pages/index.astro', 'Loaded.' + island, 'Later.' + island];
  const read = () => files.map((f) => readFileSync(join(src, f), 'utf8'));
  const original = read();
  const frame = page.frameLocator('iframe[title="App preview"]');
  const field = page.getByRole('textbox', { name: 'Text content', exact: true });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await expect(frame.locator('astro-island[ssr] #Later')).toHaveCount(1);
  await expect(frame.locator('astro-island:not([ssr]) #Loaded')).toHaveCount(1);
  await expect(page.locator('.layer-select[title="Same title"]')).toHaveCount(2);
  await moveInside(
    page,
    page.locator('.layer-select[title="Same title"]').nth(1).locator('..'),
    page.locator('.layer-select[title="header"]').locator('..'),
    false,
  );
  assert.deepEqual(read(), original);
  await expect(undo).toBeDisabled();
  for (const [index, selector] of ['h1', '#Loaded', '#Later'].entries()) {
    const el = frame.locator(selector);
    if (index === 2) await el.scrollIntoViewIfNeeded();
    if (index) await expect(frame.locator('astro-island:not([ssr]) ' + selector)).toHaveCount(1);
    await el.click();
    await expect(field).toHaveValue('Same title');
    const stamp = await el.getAttribute('data-source');
    const [, path, line, col] = stamp.match(/^(.+?):(\d+):(\d+)(?::[a-f0-9]+)?$/);
    assert.equal(resolve(app, path), join(src, files[index]));
    assert.ok(
      original[index]
        .split('\n')
        [line - 1].slice(col - 1)
        .startsWith(index ? '<button' : '<h1>'),
    );
    await expect(field).toBeEditable();
    await field.click();
    await field.fill('Changed');
    await page.getByRole('button', { name: 'Apply text', exact: true }).click();
    await expect(el).toHaveText('Changed', { timeout: 15000 });
    assert.deepEqual(
      read(),
      original.map((s, i) => (i === index ? s.replace('Same title', 'Changed') : s)),
    );
    await el.click();
    await expect(field).toHaveValue('Changed');
    await undo.click();
    await expect(el).toHaveText('Same title', { timeout: 15000 });
    assert.deepEqual(read(), original);
    console.log(name, 'PASS: stamp, text, reselect and Undo', files[index]);
  }
}
