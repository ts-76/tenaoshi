import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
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

export function islandStylesFixture(project) {
  const { name, src, lifecycle } = project;
  if (name === 'astro-react') {
    project.island = 'jsx';
    islandFixture(project);
  }
  const attribute = name === 'astro-react' ? 'className' : 'class';
  for (const child of ['Loaded', 'Later']) {
    const file = join(src, child + '.' + project.island);
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('<button ', '<button ' + attribute + '="shared" '),
    );
  }
  const parent = join(src, 'pages/index.astro');
  writeFileSync(
    parent,
    readFileSync(parent, 'utf8')
      .replace('---', "---\nimport '../islands.css';\nimport '../theme.css';")
      .replace('<h1>', '<h1 class="shared">')
      .replace(
        '<Later client:visible />',
        lifecycle === 'only'
          ? '<Later client:only="' +
              name.slice(6) +
              '"><button id="fallback" slot="fallback">Fallback</button></Later>'
          : lifecycle === 'media'
            ? '<Later client:media="(prefers-color-scheme: dark)" />'
            : lifecycle === 'idle'
              ? '<Later client:idle />'
              : '<Later client:visible />',
      ),
  );
  writeFileSync(
    join(src, 'islands.css'),
    '.shared { box-sizing: border-box; display: block; }\n@media print { body { color: black; } }\n',
  );
  writeFileSync(
    join(src, 'theme.css'),
    '.shared { color: navy; }\n.shared { font-weight: 500; }\n',
  );
}

export async function checkIslandStyles({ name, app, src, island, lifecycle }, page, url, editor) {
  const files = [
    'pages/index.astro',
    'Loaded.' + island,
    'Later.' + island,
    'islands.css',
    'theme.css',
  ];
  const read = () => files.map((file) => readFileSync(join(src, file), 'utf8'));
  const original = read();
  const frame = page.frameLocator('iframe[title="App preview"]');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const undo = button('Undo');
  const dest = page.getByRole('combobox', { name: 'Edit styles in', exact: true });
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Source changes' });
  const diff = (i) =>
    dialog.getByLabel('Diff for ' + relative(app, join(src, files[i])), { exact: true });
  const gate = Promise.withResolvers();
  if (lifecycle === 'media') await page.emulateMedia({ colorScheme: 'light' });
  if (lifecycle === 'idle' || lifecycle === 'only')
    await page.route(/\/Later\.(vue|jsx|svelte)(?:\?|$)/, async (route) => {
      await gate.promise;
      await route.continue();
    });
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  const pending = frame.locator(
    'astro-island[ssr] ' + (lifecycle === 'only' ? '#fallback' : '#Later'),
  );
  await expect(pending).toHaveCount(1);
  await expect(frame.locator('astro-island:not([ssr]) #Loaded')).toHaveCount(1);
  const layers = page.locator('.layer-select[title="Same title"]');
  await expect(layers).toHaveCount(2);
  if (lifecycle) {
    await pending.click();
    await expect(pending).not.toHaveAttribute('data-tenaoshi-selected');
    await expect(page.locator('.layer-select[title="Fallback"]')).toHaveCount(0);
    assert.deepEqual(read(), original);
    await expect(undo).toBeDisabled();
    gate.resolve();
    if (lifecycle === 'media') await page.emulateMedia({ colorScheme: 'dark' });
    await expect(frame.locator('astro-island:not([ssr]) #Later')).toHaveCount(1);
    await expect(layers).toHaveCount(3);
    await frame.locator('h1').scrollIntoViewIfNeeded();
  }
  const nodes = ['h1', '#Loaded', '#Later'].map((selector) => frame.locator(selector));
  const widths = await Promise.all(
    nodes.map((n) => n.evaluate((el) => getComputedStyle(el).width)),
  );
  await moveInside(
    page,
    layers.nth(1).locator('..'),
    page.locator('.layer-select[title="header"]').locator('..'),
    false,
  );
  assert.deepEqual(read(), original);
  await expect(undo).toBeDisabled();
  for (const i of lifecycle ? [2] : [1, 2]) {
    const el = nodes[i];
    const ready = frame.locator('astro-island:not([ssr]) #' + (i === 1 ? 'Loaded' : 'Later'));
    const others = async () => {
      for (const [j, node] of nodes.entries())
        if (j !== i) {
          await expect(node).toHaveClass('shared');
          await expect(node).toHaveCSS('width', widths[j]);
        }
    };
    async function select() {
      await el.evaluate((node) => node.scrollIntoView());
      await expect(ready).toHaveAttribute(
        'data-source-revision',
        createHash('sha256').update(read()[i]).digest('hex'),
        { timeout: 15000 },
      );
      await el.click();
      await expect(el).toHaveAttribute('data-tenaoshi-selected');
      const stamp = await el.getAttribute('data-source');
      assert.equal(
        resolve(app, stamp.replace(/:\d+:\d+(?::[a-f0-9]+)?$/, '')),
        join(src, files[i]),
      );
    }
    async function review(px, count, expected) {
      await width.fill(String(px));
      await width.press('Enter');
      await button('Review changes').click();
      await expect(dialog.locator('pre')).toHaveCount(count);
      await expect(diff(3)).toContainText('width: ' + px + 'px;');
      assert.deepEqual(read(), expected);
      await others();
    }
    await select();
    if (i === 2 && (lifecycle || name === 'astro-react')) {
      const text = page.getByRole('textbox', { name: 'Text content', exact: true });
      await page.getByLabel('Writeback mode').selectOption('staged');
      await text.click();
      await text.fill('Later title');
      await button('Apply text').click();
      await button('Review changes').click();
      await expect(dialog.locator('pre')).toHaveCount(1);
      await expect(diff(i)).toContainText('Later title');
      assert.deepEqual(read(), original);
      await button('Apply changes').click();
      await expect(button('Review changes')).toHaveCount(0);
      await expect(el).toHaveText('Later title', { timeout: 15000 });
      assert.deepEqual(
        read(),
        original.map((s, j) => (i === j ? s.replace('Same title', 'Later title') : s)),
      );
      await select();
      await expect(text).toHaveValue('Later title');
      await undo.click();
      await expect(el).toHaveText('Same title', { timeout: 15000 });
      assert.deepEqual(read(), original);
      await select();
      console.log(name, 'PASS: pending boundary, text and Undo', lifecycle ?? 'visible');
    }
    await page.getByLabel('Writeback mode').selectOption('staged');
    await dest.click();
    for (const file of ['theme.css', 'islands.css'])
      await expect(
        page.getByRole('option', { name: 'New class in ' + file, exact: true }),
      ).toBeVisible();
    await expect(
      page.getByRole('option', { name: /^\.shared · Base · theme\.css/ }),
    ).toBeDisabled();
    await page.getByRole('option', { name: 'New class in islands.css', exact: true }).click();
    await review(240, 2, original);
    const change = await diff(i).innerText();
    const added = change.match(/class(?:Name)?="shared ([a-z][\w-]*)"/)?.[1];
    assert.ok(added && added !== 'shared', change);
    const next = [...original];
    next[i] = next[i].replace('"shared"', '"shared ' + added + '"');
    next[3] = next[3].replace('@media', '.' + added + ' { width: 240px; }\n@media');
    await button('Apply changes').click();
    await expect(button('Review changes')).toHaveCount(0);
    await expect(el).toContainClass(added, { timeout: 15000 });
    await expect(el).toHaveCSS('width', '240px');
    assert.deepEqual(read(), next);
    await others();
    await select();
    await dest.click();
    await page
      .getByRole('option', { name: '.' + added + ' · Base · islands.css', exact: true })
      .click();
    await review(315, 1, next);
    await button('Apply changes').click();
    await expect(button('Review changes')).toHaveCount(0);
    await expect(el).toHaveCSS('width', '315px');
    assert.deepEqual(
      read(),
      next.map((s, j) => (j === 3 ? s.replace('240px', '315px') : s)),
    );
    await others();
    await undo.click();
    await expect(el).toHaveCSS('width', '240px');
    assert.deepEqual(read(), next);
    await undo.click();
    await expect(el).toHaveClass('shared');
    await expect(el).toHaveCSS('width', widths[i]);
    await expect(ready).toHaveAttribute(
      'data-source-revision',
      createHash('sha256').update(original[i]).digest('hex'),
      { timeout: 15000 },
    );
    await others();
    await expect(undo).toBeDisabled();
    assert.deepEqual(read(), original);
    console.log(name, 'PASS: isolated class and CSS, reselect and Undo', files[i]);
  }
}
