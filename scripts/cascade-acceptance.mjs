import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { pollPreview } from './acceptance-poll.mjs';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';

const root = await mkdtemp(fileURLToPath(new URL('../.cascade-fixture-', import.meta.url)));
const source = `import React from 'react'
import {createRoot} from 'react-dom/client'
import './app.css'
const sheet = document.createElement('style')
sheet.textContent = '@import "empty.css" layer(first); @layer second, first; @layer first { .first { padding-right: 24px } } @layer second { .first { padding-right: 18px } }'
document.head.append(sheet)
createRoot(document.querySelector('#app')).render(<main><div className="first last">Sample</div><button className="control" disabled>Unavailable</button><button className="base">Baseline</button><button className="same">Equivalent</button><button className="offset">Offset</button><button className="variant">Variant</button>${'<div>'.repeat(14)}<button className="deep">Deep target</button>${'</div>'.repeat(14)}{["Twin one","Twin two"].map(label=><button key={label} className="twin">{label}</button>)}</main>)`;
const css = `.base,.same,.offset,.variant {color:#0f0; background-color:rgba(0,0,255,.5); font-size:16px; padding:8px}
.same {color:color(srgb 0 1 0);background-color:color(srgb 0 0 1 / .5);font-size:1rem}
.offset {padding-left:10px;color:oklch(from #0f0 l c h);background-color:oklch(from rgba(0,0,255,.5) l c h)}
.variant {font-size:20px;color:color(srgb 1 0 0);background-color:color(srgb 0 0 1 / .6)}
@media (min-width: 600px) { .offset {padding-left:14px} }
@layer defaults, emphasis;
@layer emphasis { .last { padding-left: 20px !important; } }
@layer defaults { .first.last { width: 80px; } .first { padding-left: 10px !important; } }
main {color:rgb(10,20,30);transition:color 200ms linear}
main.changed {color:rgb(110,120,130)}
.twin { width: 100px; } .first { width: 100px; }
.last { width: 120px; height: 60px; }
main .first.last { height: 90px; }
.first.last { opacity: 0.9; transition: opacity 200ms linear; }
.last:hover { width: 150px; opacity: 0.5; }
a:hover:not(.disabled) { width: 42px; }
@scope (.card) { :scope .first { width: 42px; } }
@media (max-width: 1px) { .unrelated:hover .descendant { width: 40px; } }
.other:hover .missing { width: 42px; }
main:hover .first { max-height: 180px; }
.first, .last { max-width: 190px; }
.control { width: 170px; }
.control:disabled { width: 130px; }
.first { margin-left: 16px; }
@scope (main) { :scope .first { margin-left: 15px; } }
@media (max-width: 480px) { .first { width: 140px !important; } }
@container (width > 1px) { .first { min-width: 30px; } }`;
let vite, editor, browser;
try {
  await writeFile(
    join(root, 'index.html'),
    '<div id="app"></div><script type="module" src="/App.tsx"></script>',
  );
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  await writeFile(join(root, 'App.tsx'), source);
  await writeFile(join(root, 'empty.css'), '/* registers a layer without matching rules */');
  await writeFile(join(root, 'app.css'), css);
  vite = await createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0 },
  });
  await vite.listen();
  editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://127.0.0.1:' + editor.server.address().port);
  const sample = page.frameLocator('iframe[title="App preview"]').locator('.first');
  await sample.waitFor();
  await page.locator('.layer-select').filter({ hasText: 'Sample' }).last().click();
  const overview = page.locator('.property-overview');
  const details = page.locator('.property-details');
  await details.locator('> summary').click();
  const trace = details.locator('.declaration-trace');
  const winner = trace.locator('[data-status="Applied"]');
  async function choose(name, label) {
    await page.getByRole('combobox', { name, exact: true }).click();
    await page.getByRole('option', { name: label, exact: true }).click();
  }
  async function check(name, value, reason) {
    await winner.filter({ hasText: value }).waitFor();
    assert.match(await winner.innerText(), new RegExp(reason));
    assert.equal(
      await sample.evaluate((el, key) => getComputedStyle(el).getPropertyValue(key), name),
      value,
    );
  }
  try {
    await check('width', '120px', 'Source order');
    assert.match(await winner.innerText(), /app.css/);
    assert.match(await winner.innerText(), /Editable/);
    assert.match(
      await trace.locator('[data-status="Overridden"]').filter({ hasText: '80px' }).innerText(),
      /Read-only[\s\S]*Layer order/,
    );
    await trace.locator('[data-status="Inactive"]').filter({ hasText: '140px' }).waitFor();
    const summary = details.locator('> summary');
    await summary.press('Enter');
    await sample.hover({ force: true });
    await page.keyboard.press('Enter');
    await check('width', '150px', 'Specificity');
    await page
      .frameLocator('iframe[title="App preview"]')
      .locator('.control')
      .hover({ force: true });
    await check('width', '120px', 'Source order');
    await choose('Inspect property', 'opacity');
    // Switching tools hides the rulers and changes the iframe scale.
    async function hoverInPreview(selector) {
      const frame = page.locator('iframe[title="App preview"]');
      const target = frame.contentFrame().locator(selector);
      // The frame can move while the tools change. Recalculate the hit point
      // until Chromium confirms the real pointer state, before checking CSS.
      const hovered = await pollPreview(
        async () => {
          const box = await frame.boundingBox();
          if (!box) return false;
          const point = await target.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return [
              (rect.left + rect.width / 2) / innerWidth,
              (rect.top + rect.height / 2) / innerHeight,
            ];
          });
          await page.mouse.move(box.x + box.width * point[0], box.y + box.height * point[1]);
          // In quirks mode a bare :hover can miss non-link elements.
          return target.evaluate((el, name) => el.matches(name + ':hover'), selector);
        },
        Boolean,
        { timeout: 6000 },
      );
      assert.equal(hovered, true, 'Expected pointer over ' + selector);
    }
    const preview = page
      .locator('.canvas-tools')
      .getByRole('button', { name: 'Preview', exact: true });
    async function checkOpacity(value, reason) {
      await sample.evaluate(async (el) => {
        await Promise.all(el.getAnimations().map((animation) => animation.finished));
      });
      await check('opacity', value, reason);
      await details.locator(`dt:text-is("Computed") + dd:text-is("${value}")`).waitFor();
    }
    for (const interact of [false, true]) {
      if (interact) await preview.click();
      assert.equal(await preview.getAttribute('aria-pressed'), String(interact));
      await hoverInPreview('.first');
      await checkOpacity('0.5', 'Source order');
      await hoverInPreview('.control');
      await checkOpacity('0.9', '');
    }
    await choose('Inspect property', 'color');
    await sample.evaluate((el) => el.parentElement.classList.add('changed'));
    await details.locator('dt:text-is("Computed") + dd:text-is("rgb(110, 120, 130)")').waitFor();
    await page
      .locator('.canvas-tools')
      .getByRole('button', { name: 'Select', exact: true })
      .click();
    await choose('Inspect property', 'width');
    await choose('Style state', 'hover');
    await winner.filter({ hasText: '150px' }).waitFor();
    await sample.hover({ force: true });
    await check('width', '150px', 'Specificity');
    await choose('Inspect property', 'max-height');
    await trace.locator('[data-status="Unknown"]').filter({ hasText: 'main:hover' }).waitFor();
    await choose('Style state', 'Default');
    await choose('Inspect property', 'max-width');
    await check('max-width', '190px', 'Editable');
    assert.equal(await trace.locator('li').count(), 1);
    assert.match(await winner.innerText(), /\.first, \.last/);
    await choose('Inspect property', 'margin-left');
    await trace.locator('[data-status="Unknown"]').filter({ hasText: ':scope .first' }).waitFor();
    assert.equal(await sample.evaluate((el) => getComputedStyle(el).marginLeft), '15px');
    assert.equal(await winner.count(), 0);
    await choose('Inspect property', 'padding-right');
    await check('padding-right', '18px', 'Layer order');
    await choose('Inspect property', 'width');
    await choose('Viewport', 'iPhone 14');
    await check('width', '140px', 'Importance');
    await choose('Inspect property', 'height');
    await check('height', '90px', 'Specificity');
    await choose('Inspect property', 'padding-left');
    await check('padding-left', '10px', 'Layer order');
    await choose('Inspect property', 'min-width');
    await trace.locator('[data-status="Unknown"]').filter({ hasText: '@container' }).waitFor();
    assert.equal(await winner.count(), 0);
    assert.match(await details.locator('dt:text-is("Source") + dd').innerText(), /unknown/);
    await choose('Inspect property', 'width');
    await page.locator('.layer-select').filter({ hasText: 'Unavailable' }).last().click();
    await page
      .locator('.layer-select[data-primary="true"]')
      .filter({ hasText: 'Unavailable' })
      .waitFor();
    await overview.locator('strong').filter({ hasText: '.control:disabled' }).first().waitFor();
    const state = async () => ({
      open: await details.evaluate((el) => el.open),
      source: await overview.textContent(),
      rows: await trace.locator('li').count(),
    });
    console.log('Disabled selected', await state());
    if (!(await state()).open) await details.locator('> summary').click();
    await page.locator('.property-details[open]').waitFor();
    console.log('Details opened', await state());
    await winner.filter({ hasText: '.control:disabled' }).waitFor();
    console.log('Declarations ready', await state());
    const button = page.frameLocator('iframe[title="App preview"]').locator('.control');
    assert.equal(await button.evaluate((el) => getComputedStyle(el).width), '130px');
    assert.match(await winner.innerText(), /130px/);
  } catch (e) {
    console.error(await overview.allInnerTexts(), await details.allInnerTexts(), errors);
    throw e;
  }
  const layer = (name) => page.locator('.layer-select').filter({ hasText: name }).last();
  await layer('Baseline').click();
  for (const name of ['Equivalent', 'Offset', 'Variant'])
    await layer(name).click({ modifiers: ['Shift'] });
  const compare = page.getByRole('button', { name: 'Compare styles', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Compare styles' });
  await compare.click();
  await dialog.getByText(/4 properties differ/).waitFor();
  const different = dialog.locator('td[data-different=true]');
  assert.equal(await different.count(), 4);
  for (const name of ['color', 'background-color']) {
    const row = dialog.getByRole('rowheader', { name, exact: true }).locator('..');
    assert.equal(await row.locator('td[data-different=true]').count(), 1);
    assert.equal(await row.locator('td').nth(1).getAttribute('data-different'), 'false');
    assert.match(await row.locator('td').nth(1).innerText(), /color\(srgb/);
    assert.match(await row.locator('td').nth(2).innerText(), /oklch/);
    assert.equal(await row.locator('td').last().getAttribute('data-different'), 'true');
  }
  assert.match(await different.filter({ hasText: '10px' }).innerText(), /\.offset.*app.css/);
  await dialog.locator('th').filter({ hasText: 'Variant' }).getByText('Exclude').click();
  assert.equal(await different.count(), 1);
  await dialog.getByRole('combobox').selectOption({ index: 2 });
  assert.equal(await different.count(), 2);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await choose('Viewport', 'Desktop');
  await compare.click();
  await dialog.locator('td').filter({ hasText: '14px' }).first().waitFor();
  await dialog.getByRole('button', { name: /Equivalent/ }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.locator('.selection-heading').filter({ hasText: 'Equivalent' }).waitFor();
  console.log(
    'PASS comparison: equivalent colors, one spacing change, excluded variant, new baseline, viewport and selection',
  );
  const legacyWhite = 'rgb(99.9999% 99.9999% 99.9999%)';
  const translucentWhite = 'rgb(99.9999% 99.9999% 99.9999% / .5)';
  const nearWhite = 'color(srgb .999995 .999995 .999995)';
  const third = 'color(srgb calc(1 / 3) calc(1 / 3) calc(1 / 3))';
  const roundedWhite = 'color(srgb .99999989 .99999989 .99999989)';
  for (const [left, right, count] of [
    [legacyWhite, `oklch(from ${legacyWhite} l c h)`, 0],
    [translucentWhite, `oklch(from ${translucentWhite} l c h / alpha)`, 0],
    [legacyWhite, 'oklch(from #fefefe l c h)', 2],
    [legacyWhite, `oklch(from ${legacyWhite} l 0.00008 none)`, 2],
    [third, `oklch(from ${third} l c h)`, 0],
    [roundedWhite, `oklch(from ${roundedWhite} l c h)`, 0],
    ['oklab(none 0.1 0)', 'oklch(none 0.1 0)', 0],
    [nearWhite, `oklch(from ${nearWhite} l c h)`, 0],
    [nearWhite, 'oklch(from color(srgb .999997 .999997 .999997) l c h)', 2],
    [nearWhite, 'oklch(from color(srgb .999999 .999999 .999999) l c h)', 2],
    [nearWhite, `oklch(from ${nearWhite} l 0.00008 none)`, 2],
    ['color(srgb 0 0 0)', 'oklch(0 0 0 / .999)', 2],
    ['#0f2', 'oklch(from #0f2 l c h)', 0],
    ['#0f2', '#0f3', 2],
    ['oklch(0.6 0.00004 none)', 'oklch(0.6 0.00004 180)', 2],
    ['color(srgb .5 .5 .5)', 'oklch(from color(srgb .5 .5 .5) l c h)', 0],
    ['color(srgb .5 .5 .5 / .4)', 'oklch(from color(srgb .5 .5 .5 / .4) l c h / alpha)', 0],
    ['color(srgb .5 .5 .5)', 'oklch(from color(srgb .51 .51 .51) l c h)', 2],
    ['#fff', 'oklch(from #fff l c h)', 0],
    ['#888', 'oklch(from #888 l c h)', 0],
    ['#888', 'oklch(from #898989 l c h)', 2],
  ]) {
    await sample.evaluate(
      (el, [a, b]) => {
        const doc = el.ownerDocument;
        const style = doc.createElement('style');
        style.id = 'extra-comparison';
        style.textContent =
          '.base{color:' +
          a +
          ';background-color:' +
          a +
          '}.same{color:' +
          b +
          ';background-color:' +
          b +
          '}';
        doc.head.append(style);
      },
      [left, right],
    );
    await layer('Baseline').click();
    await layer('Equivalent').click({ modifiers: ['Shift'] });
    await compare.click();
    await dialog.getByText(new RegExp(count + ' properties differ')).waitFor();
    for (const index of [0, 1]) {
      await dialog.getByRole('combobox').selectOption({ index });
      assert.equal(await different.count(), count);
      for (const name of ['color', 'background-color']) {
        const row = dialog.getByRole('rowheader', { name, exact: true }).locator('..');
        assert.equal(await row.locator('td[data-different=true]').count(), count / 2);
        if (right.startsWith('oklch')) assert.match(await row.innerText(), /oklch/);
      }
    }
    await dialog.getByRole('button', { name: 'Close' }).click();
    await sample.evaluate((el) => el.ownerDocument.getElementById('extra-comparison').remove());
  }
  await layer('Equivalent').click();
  assert.equal(await layer('Deep target').count(), 0);
  const deep = page.frameLocator('iframe[title="App preview"]').locator('.deep');
  const frameBox = await page.locator('iframe[title="App preview"]').boundingBox();
  const [x, y] = await deep.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [(r.left + r.width / 2) / innerWidth, (r.top + r.height / 2) / innerHeight];
  });
  await page.keyboard.down('Shift');
  await page.mouse.click(frameBox.x + x * frameBox.width, frameBox.y + y * frameBox.height);
  await page.keyboard.up('Shift');
  await compare.click();
  await dialog.getByRole('button', { name: /Deep target/ }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.locator('.selection-heading').filter({ hasText: 'Deep target' }).waitFor();
  assert.equal(await page.locator('.layer-current').count(), 0);
  const mode = page.getByLabel('Writeback mode');
  await mode.selectOption('staged');
  for (const label of ['Twin one', 'Twin two']) {
    await layer(label).click();
    await page.locator('.layer-current').filter({ hasText: label }).press('Enter');
    await layer(label).and(page.locator(':focus')).waitFor();
    await page.locator('.property-overview').filter({ hasText: 'Use Instant' }).waitFor();
    assert.ok(await page.getByRole('textbox', { name: 'Width', exact: true }).isDisabled());
  }
  await mode.selectOption('instant');
  await page
    .locator('.property-overview')
    .filter({ hasText: 'Use Instant' })
    .waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('button', { name: 'Review changes', exact: true }).count(), 0);
  console.log('PASS canvas-only element comparison and selection');
  await layer('Sample').click();
  const sizeRow = page.locator('.inspector-size-controls > .inspector-row');
  const heightField = page.getByRole('textbox', { name: 'Height', exact: true });
  const warning = sizeRow.nth(1).locator('.field-warning');
  const authored = () => readFile(join(root, 'app.css'), 'utf8');
  // `main .first.last` sets the height that wins.
  await choose('Edit styles in', '.last · Base · app.css');
  await warning.filter({ hasText: 'A higher-priority rule overrides this edit.' }).waitFor();
  assert.equal(await sizeRow.nth(0).locator('.field-warning').count(), 0);
  await heightField.fill('61');
  await heightField.press('Enter');
  const edited = css.replace('height: 60px;', 'height: 61px;');
  assert.equal(await pollPreview(authored, (text) => text === edited), edited);
  assert.equal(await sample.evaluate((el) => getComputedStyle(el).height), '90px');
  await warning.waitFor();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(await pollPreview(authored, (text) => text === css), css);
  await layer('Sample').click();
  await choose('Edit styles in', 'New class in app.css');
  await warning.waitFor();
  await choose('Edit styles in', 'main .first.last · Base · app.css');
  await warning.waitFor({ state: 'hidden' });
  await page.getByRole('combobox', { name: 'Edit styles in', exact: true }).click();
  await page.getByRole('option', { name: /^Auto/ }).click();
  await warning.waitFor({ state: 'hidden' });
  console.log('PASS overridden rule warns beside the field and still saves');
  assert.equal(await readFile(join(root, 'app.css'), 'utf8'), css);
  assert.equal(await readFile(join(root, 'App.tsx'), 'utf8'), source);
  assert.deepEqual(errors, []);
  console.log(
    'PASS declaration priority, viewport, state, unknown conditions and unchanged source',
  );
} finally {
  await browser?.close();
  await editor?.stop();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
}
