import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';

const root = await mkdtemp(fileURLToPath(new URL('../.mixed-fixture-', import.meta.url)));
const source = `import React from 'react'
import {createRoot} from 'react-dom/client'
import stylex from '@stylexjs/stylex'
import moduleStyles from './Card.module.css'
import './app.css'
import './layout-controls.css'
const styles = stylex.create({ card: { width: 180 } })
createRoot(document.querySelector('#app')).render(<main>
  <div className="layout row">Layout sample</div>
  <div className="card w-12 hover:w-16">Utility</div>
  <div className="flow-mixed w-12">Mixed flow</div>
  <div className="staged-flow w-12">Reviewed flow</div>
  <div className="responsive w-12 hover:w-16">Responsive</div>
  <div className="early w-12">Earlier</div>
  <div className="staged-low staged-high">Staged destination</div>
  <div className="staged-portrait">Staged portrait</div>
  <section className="flow-host"><div className="flow-width flow-alias">Staged writing mode</div></section>
  <section className="direction-host"><div className="direction-left direction-alias">Staged direction</div></section>
  <section className="variable-host"><div className="variable-width variable-fallback">Staged variable flow</div></section>
  <div {...stylex.props(styles.card)} className={moduleStyles.card}>Module</div>
</main>)`;
const css =
  '.responsive { width: 120px; }\n@media (max-width: 480px) { .responsive { height: 25px; } }\n@media (max-width: 480px) { .early { height: 30px; } }\n.early { width: 120px; }\n.card { width: 120px; }\n@media (max-width: 480px) { .card { width: 96px; } }\n.layout { width: 180px; }\n.staged-high { width: 87px; height: 39px; }\n@media (min-width: calc(1em + 600px)) { main .staged-low { width: 82px; } .staged-high { width: 93px !important; height: 39px; } }\n.staged-portrait { width: 190px; }\n@media (max-width: 600px) and (orientation: portrait) and (max-height: 875px) { .staged-portrait { width: 90px; } }\n' +
  '.flow-width { width: 70px; }\n.flow-alias { block-size: 90px; }\n.direction-left { padding-left: 12px; }\n.direction-alias { padding-inline-end: 16px; }\n@media (min-width: 800px) { .flow-host { writing-mode: vertical-rl; } .direction-host { direction: rtl; } }\n' +
  '.variable-host { writing-mode: var(--review-mode, horizontal-tb); }\n.variable-width { width: 80px !important; }\n.variable-fallback { color: teal; }\n@media (min-width: 800px) { .variable-fallback { block-size: 78px; } }\n.flow-mixed { block-size: 90px !important; }\n.staged-flow { inline-size: 80px !important; block-size: 90px !important; }\n';
const moduleCss = '.card { width: 140px; }\n';
// Use fixed compiler output so the order can be reversed without installing a toolchain.
const generated =
  '.w-12 { width: 48px } .hover\\:w-16:hover { width: 64px } .x123 { width: 180px }';
// Generated with tailwindcss@4.1.18 compile() for w-12 and hover:w-16.
const utilities = String.raw`/*! tailwindcss v4.1.18 | MIT License | https://tailwindcss.com */
:root, :host {
  --spacing: 0.25rem;
}
@layer utilities {
  .w-12 {
    width: calc(var(--spacing) * 12);
  }
  .hover\:w-16 {
    &:hover {
      @media (hover: hover) {
        width: calc(var(--spacing) * 16);
      }
    }
  }
}
`;
const write = (name, contents) => writeFile(join(root, name), contents);
const read = (name) => readFile(join(root, name), 'utf8');
let vite, editor, browser;
try {
  await write(
    'index.html',
    `<!doctype html><style id="generated">${generated}</style><div id="app"></div><script type="module" src="/App.tsx"></script>`,
  );
  await write('package.json', '{"type":"module"}');
  await write('tailwind.config.js', 'export default {}');
  await write(
    'stylex.js',
    "export default {create: x=>x, props: () => ({ref: el => { el?.classList.add('x123') }})}",
  );
  await write('App.tsx', source);
  await write('Card.module.css', moduleCss);
  await write('app.css', css);
  await write(
    'layout-controls.css',
    '.row { display: flex; flex-direction: row; flex-wrap: nowrap; }',
  );
  vite = await createServer({
    root,
    configFile: false,
    resolve: { alias: { '@stylexjs/stylex': join(root, 'stylex.js') } },
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0 },
  });
  await vite.listen();
  editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(7000);
  await page.goto('http://127.0.0.1:' + editor.server.address().port);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const sample = frame.locator('.card');
  const details = page.locator('.property-details');
  const overview = page.locator('.property-overview');
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const select = (text) => page.locator('.layer-select').filter({ hasText: text }).last().click();
  async function saveTo(text) {
    const destination = details.locator('dt:text-is("Save to") + dd').filter({ hasText: text });
    // The inspector can remount after selection. Expand the details for the resolved destination.
    await destination.waitFor({ state: 'attached' });
    if (!(await details.evaluate((el) => el.open))) await details.locator('> summary').click();
    await destination.waitFor({ state: 'visible' });
  }
  async function choose(name, label) {
    await page.getByRole('combobox', { name, exact: true }).click();
    await page.getByRole('option', { name: label, exact: true }).click();
  }
  async function files(expected = css) {
    assert.equal(
      await pollPreview(
        () => read('app.css'),
        (v) => v === expected,
      ),
      expected,
    );
    assert.equal(await read('App.tsx'), source);
    assert.equal(await read('Card.module.css'), moduleCss);
  }
  async function rendered(n) {
    assert.equal(
      await pollPreview(
        () => sample.evaluate((el) => el.offsetWidth),
        (v) => v === n,
      ),
      n,
    );
  }
  try {
    await select('Mixed flow');
    await width.focus();
    await saveTo('Tailwind');
    await width.fill('53');
    const mixedFlow = frame.locator('.flow-mixed');
    await mixedFlow.evaluate((el) => {
      el.style.width = '64px';
    });
    await details.getByText('64px', { exact: true }).first().waitFor();
    assert.equal(await width.inputValue(), '53');
    await mixedFlow.evaluate((el) => {
      el.style.removeProperty('width');
      el.style.writingMode = 'vertical-rl';
    });
    await saveTo('.flow-mixed');
    const mixedWidth = (expected) =>
      pollPreview(
        () => mixedFlow.evaluate((el) => el.offsetWidth),
        (value) => value === expected,
      );
    assert.equal(await mixedWidth(90), 90);
    await width.fill('101');
    await width.press('Enter');
    await files(css.replace('block-size: 90px !important', 'block-size: 101px !important'));
    assert.equal(await mixedWidth(101), 101);
    await mixedFlow.evaluate((el) => el.ownerDocument.defaultView.location.reload());
    assert.equal(await mixedWidth(48), 48);
    await mixedFlow.evaluate((el) => {
      el.style.writingMode = 'vertical-rl';
    });
    assert.equal(await mixedWidth(101), 101);
    await button('Undo').click();
    await files();
    assert.equal(await mixedWidth(90), 90);
    await select('Layout sample');
    await saveTo('app.css');
    const display = page.getByRole('combobox', { name: 'Display', exact: true });
    await display.scrollIntoViewIfNeeded();
    const trigger = await display.boundingBox();
    await page.mouse.move(trigger.x + trigger.width / 2, trigger.y + trigger.height / 2);
    await page.mouse.down();
    assert.equal((await display.boundingBox()).y, trigger.y);
    await page.mouse.up();
    await page.getByRole('option', { name: 'Flex', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await saveTo('layout-controls.css');
    await width.focus();
    await saveTo('app.css');
    await display.focus();
    await saveTo('layout-controls.css');
    await display.press('Enter');
    await page.getByRole('option', { name: 'Flex', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await width.focus();
    await saveTo('app.css');
    const vertical = page
      .getByRole('group', { name: 'Direction' })
      .getByRole('button', { name: 'Vertical' });
    await vertical.focus();
    await saveTo('layout-controls.css');
    await vertical.press('Space');
    assert.match(
      await pollPreview(
        () => read('layout-controls.css'),
        (text) => text.includes('column'),
      ),
      /flex-direction: column/,
    );
    await files();
    await page.reload();
    await select('Utility');
    await saveTo('app.css');
    await overview.getByText(/app\.css:5$/).waitFor();
    await page.locator('.save-hint').filter({ hasText: 'to save' }).waitFor();
    await choose('Style state', 'hover');
    await saveTo('Tailwind');
    await choose('Style state', 'Default');
    await saveTo('app.css');
    const previousWidth = await frame.locator('.card').evaluate((element) => {
      for (const sheet of element.ownerDocument.styleSheets) {
        for (const rule of sheet.cssRules) {
          if (rule.selectorText === '.card' && rule.style.width === '120px') {
            return rule.style.removeProperty('width');
          }
        }
      }
      return '';
    });
    assert.equal(previousWidth, '120px');
    await rendered(48);
    await width.fill('116');
    await width.press('Enter');
    const confirm = page.getByRole('alertdialog');
    await confirm.getByText(/Current: .*Tailwind/).waitFor();
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await width.inputValue(), '116');
    await files();
    await width.fill('118');
    await width.press('Enter');
    await confirm.getByText(/Current: .*Tailwind/).waitFor();
    // CSSOM updates do not emit a file-change event while the dialog is open.
    await sample.evaluate((el) => {
      for (const sheet of el.ownerDocument.styleSheets) {
        for (const rule of sheet.cssRules) {
          if (rule.selectorText === '.card') rule.style.width = '120px';
        }
      }
    });
    await rendered(120);
    await confirm.getByRole('button', { name: 'Save to current destination' }).click();
    await page
      .getByText(/destination changed during review/)
      .first()
      .waitFor();
    assert.equal(await width.inputValue(), '118');
    await files();
    await page.reload();
    await select('Utility');
    await choose('Viewport', 'iPhone 14');
    await saveTo('max-width');
    await overview.getByText(/app\.css:6$/).waitFor();
    await rendered(96);
    await width.fill('110');
    await width.press('Enter');
    await files(css.replace('96px', '110px'));
    await rendered(110);
    await sample.evaluate((el) => el.ownerDocument.defaultView.location.reload());
    await rendered(110);
    await button('Undo').click();
    await files();
    await rendered(96);
    await select('Utility');
    await saveTo('max-width');
    await button('Resize from the right edge').press('Shift+ArrowRight');
    await files(css.replace('96px', '106px'));
    await rendered(106);
    await button('Undo').click();
    await files();
    await select('Earlier');
    await saveTo('app.css');
    await width.fill('110');
    await width.press('Enter');
    await files(css.replace('.early { width: 120px', '.early { width: 110px'));
    assert.equal(
      await pollPreview(
        () => frame.locator('.early').evaluate((el) => el.offsetWidth),
        (n) => n === 110,
      ),
      110,
    );
    await button('Undo').click();
    await files();
    await page.reload();
    await sample.waitFor();
    await frame.locator('#generated').evaluate((el, text) => {
      el.textContent = text;
    }, utilities);
    await select('Utility');
    await choose('Style state', 'hover');
    await saveTo('app.css');
    await details.locator('[data-status="Overridden"]').filter({ hasText: 'w-16' }).waitFor();
    await details.locator('[data-status="Applied"]').filter({ hasText: 'Editable' }).waitFor();
    await width.fill('115');
    await width.press('Enter');
    await files(css.replace('.card { width: 120px', '.card { width: 115px'));
    await rendered(115);
    // Translate the card center through the scaled canvas iframe.
    const box = await page.locator('iframe[title="App preview"]').boundingBox();
    const [x, y] = await sample.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return [
        (rect.left + rect.width / 2) / innerWidth,
        (rect.top + rect.height / 2) / innerHeight,
      ];
    });
    await page.mouse.move(box.x + x * box.width, box.y + y * box.height);
    assert.equal(await sample.evaluate((el) => el.matches('.card:hover')), true);
    await rendered(115);
    await button('Undo').click();
    await files();
    await select('Responsive');
    await choose('Viewport', 'iPhone 14');
    await saveTo('max-width');
    await choose('Style state', 'hover');
    await details.locator('[data-status="Overridden"]').filter({ hasText: 'w-16' }).waitFor();
    const responsiveWidth = async (expected) =>
      assert.equal(
        await pollPreview(
          () => frame.locator('.responsive').evaluate((el) => el.offsetWidth),
          (value) => value === expected,
        ),
        expected,
      );
    await width.fill('115');
    await width.press('Enter');
    await responsiveWidth(115);
    await choose('Viewport', 'Desktop');
    await responsiveWidth(120);
    await files(css.replace('height: 25px;', 'height: 25px; width: 115px;'));
    await button('Undo').click();
    await files();
    await page.reload();
    await select('Utility');
    await saveTo('app.css');
    // A CSSOM change between inspection and save doesn't trigger a DOM mutation.
    await frame
      .locator('#generated')
      .evaluate((el) => el.sheet.insertRule('main .card { width: 77px !important }', 0));
    await rendered(77);
    await button('Resize from the right edge').press('Shift+ArrowRight');
    await page
      .locator('[role="alert"]')
      .filter({ hasText: /Auto cannot verify/ })
      .first()
      .waitFor({ state: 'attached' });
    await files();
    await page.reload();
    await select('Module');
    await saveTo('Card.module.css');
    await overview.getByText(/Card\.module\.css:1$/).waitFor();
    await page.setViewportSize({ width: 320, height: 800 });
    await page.locator('.workbench[data-compact="true"]').waitFor();
    const properties = button('Properties');
    if ((await properties.getAttribute('aria-expanded')) !== 'true') await properties.click();
    await overview.getByText(/Card\.module\.css:1$/).waitFor();
    assert.ok(
      await overview.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
      ),
    );
    await page.setViewportSize({ width: 1500, height: 1000 });
    await page.locator('.workbench[data-compact="false"]').waitFor();
    const moduleWidth = async (n) =>
      assert.equal(
        await pollPreview(
          () => frame.getByText('Module', { exact: true }).evaluate((el) => el.offsetWidth),
          (v) => v === n,
        ),
        n,
      );
    await width.fill('154');
    await width.press('Enter');
    assert.equal(
      await pollPreview(
        () => read('Card.module.css'),
        (text) => text.includes('154px'),
      ),
      moduleCss.replace('140px', '154px'),
    );
    assert.equal(await read('App.tsx'), source);
    assert.equal(await read('app.css'), css);
    await moduleWidth(154);
    await button('Undo').click();
    assert.equal(
      await pollPreview(
        () => read('Card.module.css'),
        (text) => text === moduleCss,
      ),
      moduleCss,
    );
    await moduleWidth(140);
    await frame.locator('#generated').evaluate((el) => document.head.append(el));
    await select('Utility');
    await saveTo('Tailwind');
    await rendered(48);
    await select('Module');
    await overview.getByText('Unavailable', { exact: true }).waitFor();
    await button('Resize from the right edge').press('Shift+ArrowRight');
    await page
      .locator('[role="alert"]')
      .filter({ hasText: /Auto cannot verify/ })
      .first()
      .waitFor({ state: 'attached' });
    await files();
    // Inspect the explicit destination even when the new selection starts collapsed.
    if (await details.evaluate((el) => el.open)) await details.locator('> summary').click();
    await choose('Edit styles in', 'StyleX · styles.card');
    await saveTo('StyleX');
    await button('View dependencies').click();
    const watch = page.getByRole('complementary', { name: 'Watch AST' });
    const graph = watch.getByRole('region', { name: 'Dependencies' });
    await graph.getByRole('link', { name: 'App.tsx', exact: true }).waitFor();
    assert.equal(await graph.getByLabel('Direction').inputValue(), 'dependents');
    await watch.getByRole('button', { name: 'Close', exact: true }).click();
    await files();

    await select('Staged destination');
    await choose('Viewport', 'Desktop');
    await page.getByLabel('Writeback mode').selectOption('staged');
    await saveTo('min-width');
    await width.fill('104');
    await width.press('Enter');
    const height = page.getByRole('textbox', { name: 'Height', exact: true });
    await height.fill('49');
    await height.press('Enter');
    await choose('Viewport', 'iPhone 14');
    await button('Review changes').click();
    const review = page.getByRole('dialog', { name: 'Source changes' });
    const apply = review.getByRole('button', { name: 'Apply changes', exact: true });
    await apply.waitFor();
    await review.getByText('2 staged edits').waitFor();
    const stagedSample = frame.locator('.staged-low');
    const cssomWidth = (selector, value, priority = '') =>
      stagedSample.evaluate(
        (el, { selector, value, priority }) => {
          const rule = [...el.ownerDocument.styleSheets]
            .flatMap((sheet) => [...sheet.cssRules])
            .filter((rule) => rule instanceof CSSMediaRule)
            .flatMap((rule) => [...rule.cssRules])
            .find((rule) => rule.selectorText === selector);
          if (value) rule.style.setProperty('width', value, priority);
          else rule.style.removeProperty('width');
          return el.offsetWidth;
        },
        { selector, value, priority },
      );
    const priority = (value) => cssomWidth('main .staged-low', '82px', value);
    assert.equal(await priority('important'), 87);
    await apply.click();
    await confirm.getByText(/Reviewed: .*\.staged-high/).waitFor();
    await confirm.getByText(/Current: .*\.staged-low/).waitFor();
    assert.match(await confirm.locator('code').innerText(), /^width\n/);
    assert.doesNotMatch(await confirm.locator('code').innerText(), /\bheight\b/);
    await files();
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    await review.getByText('2 staged edits').waitFor();
    assert.match(await review.innerText(), /104px/);
    assert.match(await review.innerText(), /49px/);
    await files();

    await apply.click();
    await confirm.getByText(/Current: .*\.staged-low/).waitFor();
    assert.equal(await priority(''), 87);
    await confirm.getByRole('button', { name: 'Apply reviewed diff' }).click();
    await review
      .getByRole('alert')
      .filter({ hasText: /destination changed during review/ })
      .waitFor();
    await review.getByText('2 staged edits').waitFor();
    await files();

    await review.getByRole('button', { name: 'Review diff' }).click();
    await apply.waitFor();
    await cssomWidth('.staged-high', null);
    await apply.click();
    await confirm.getByText(/Current: .*\.staged-low/).waitFor();
    await files();
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    await review.getByText('2 staged edits').waitFor();
    assert.match(await review.innerText(), /104px/);
    assert.match(await review.innerText(), /49px/);
    await files();

    await cssomWidth('.staged-high', '93px', 'important');
    await priority('important');
    await apply.click();
    await confirm.getByText(/Current: .*\.staged-low/).waitFor();
    await confirm.getByRole('button', { name: 'Apply reviewed diff' }).click();
    await review.waitFor({ state: 'hidden' });
    await files(css.replace('93px !important; height: 39px;', '104px !important; height: 49px;'));
    await button('Undo').click();
    await files();

    await choose('Viewport', 'Desktop');
    await select('Reviewed flow');
    await width.focus();
    await saveTo('.staged-flow');
    const reviewedFlow = frame.locator('.staged-flow');
    const flowCss = css.replace('inline-size: 80px !important', 'inline-size: 101px !important');
    await width.fill('101');
    await width.press('Enter');
    await button('Review changes').click();
    await review.getByText('1 staged edit', { exact: true }).waitFor();
    await reviewedFlow.evaluate((el) => {
      el.style.writingMode = 'vertical-rl';
    });
    await apply.click();
    await confirm.getByText(/Reviewed: .*inline-size/).waitFor();
    await confirm.getByText(/Current: .*block-size/).waitFor();
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    await files();
    await apply.click();
    await confirm.getByRole('button', { name: 'Apply reviewed diff' }).click();
    await review.waitFor({ state: 'hidden' });
    await files(flowCss);
    assert.equal(await reviewedFlow.evaluate((el) => el.offsetWidth), 90);
    await button('Undo').click();
    await files();
    await reviewedFlow.evaluate((el) => {
      el.style.removeProperty('writing-mode');
    });
    await select('Reviewed flow');
    await width.focus();
    await saveTo('.staged-flow');
    await width.fill('101');
    await width.press('Enter');
    await button('Review changes').click();
    await review.getByText('1 staged edit', { exact: true }).waitFor();
    await apply.click();
    await review.waitFor({ state: 'hidden' });
    assert.equal(await confirm.isVisible(), false);
    await files(flowCss);
    await button('Undo').click();
    await files();
    await choose('Viewport', 'iPhone 14');

    await select('Staged portrait');
    await saveTo('orientation: portrait');
    const portrait = frame.locator('.staged-portrait');
    const portraitWidth = async (expected) => {
      const readWidth = () => portrait.evaluate((el) => el.offsetWidth);
      assert.equal(await pollPreview(readWidth, (value) => value === expected), expected);
    };
    await portraitWidth(90);
    await width.fill('109');
    await width.press('Enter');
    await choose('Viewport', 'Laptop');
    await portraitWidth(190);
    await button('Review changes').click();
    await review.getByText('1 staged edit', { exact: true }).waitFor();
    await apply.click();
    await review.waitFor({ state: 'hidden' });
    assert.equal(await confirm.isVisible(), false);
    await files(css.replace('.staged-portrait { width: 90px;', '.staged-portrait { width: 109px;'));
    await portraitWidth(190);
    await choose('Viewport', 'iPhone 14');
    await portraitWidth(109);
    await button('Undo').click();
    await files();
    await portraitWidth(90);

    const flow = frame.locator('.flow-width');
    const direction = frame.locator('.direction-left');
    await select('Staged writing mode');
    await saveTo('.flow-width');
    assert.equal(await flow.evaluate((el) => getComputedStyle(el).writingMode), 'horizontal-tb');
    await width.fill('73');
    await width.press('Enter');
    await select('Staged direction');
    const padding = page.getByRole('textbox', { name: 'Left padding', exact: true });
    await padding.focus();
    await saveTo('.direction-left');
    assert.equal(await direction.evaluate((el) => getComputedStyle(el).direction), 'ltr');
    await padding.fill('19');
    await padding.press('Enter');
    await choose('Viewport', 'Laptop');
    assert.equal(await flow.evaluate((el) => getComputedStyle(el).writingMode), 'vertical-rl');
    assert.equal(await direction.evaluate((el) => getComputedStyle(el).direction), 'rtl');
    await button('Review changes').click();
    await review.getByText('2 staged edits', { exact: true }).waitFor();
    await apply.click();
    await review.waitFor({ state: 'hidden' });
    await files(
      css
        .replace('width: 70px;', 'width: 73px;')
        .replace('padding-left: 12px;', 'padding-left: 19px;'),
    );
    await button('Undo').click();
    await files();

    await choose('Viewport', 'iPhone 14');
    await select('Staged writing mode');
    await saveTo('.flow-width');
    await width.fill('75');
    await width.press('Enter');
    await choose('Viewport', 'Laptop');
    const changePhoneFlow = (active) =>
      flow.evaluate((el, active) => {
        const sheet = [...el.ownerDocument.styleSheets].find((entry) =>
          entry.ownerNode?.getAttribute('data-vite-dev-id')?.endsWith('/app.css'),
        );
        if (active)
          sheet.insertRule(
            '@media (max-width: 600px) { .flow-host { writing-mode: vertical-rl; } }',
            sheet.cssRules.length,
          );
        else sheet.deleteRule(sheet.cssRules.length - 1);
      }, active);
    await changePhoneFlow(true);
    await button('Review changes').click();
    await apply.click();
    await confirm.getByText(/Current: .*\.flow-alias/).waitFor();
    await files();
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    await review.getByText('1 staged edit', { exact: true }).waitFor();
    await files();
    await changePhoneFlow(false);
    await apply.click();
    await review.waitFor({ state: 'hidden' });
    await files(css.replace('width: 70px;', 'width: 75px;'));
    await button('Undo').click();
    await files();

    const variable = frame.locator('.variable-width');
    await choose('Viewport', 'iPhone 14');
    await select('Staged variable flow');
    await saveTo('.variable-width');
    assert.equal(
      await variable.evaluate((el) => getComputedStyle(el).writingMode),
      'horizontal-tb',
    );
    await width.fill('85');
    await width.press('Enter');
    await choose('Viewport', 'Laptop');
    assert.equal(
      await variable.evaluate((el) => getComputedStyle(el).writingMode),
      'horizontal-tb',
    );
    await button('Review changes').click();
    await apply.click();
    await review.waitFor({ state: 'hidden' });
    await files(css.replace('width: 80px !important;', 'width: 85px !important;'));
    await button('Undo').click();
    await files();

    await choose('Viewport', 'iPhone 14');
    await select('Staged variable flow');
    await saveTo('.variable-width');
    await width.fill('89');
    await width.press('Enter');
    await choose('Viewport', 'Laptop');
    await button('Review changes').click();
    const changeVariableRule = (property, value, priority = 'important') =>
      variable.evaluate(
        (el, { property, value, priority }) => {
          const rule = [...el.ownerDocument.styleSheets]
            .flatMap((sheet) => [...sheet.cssRules])
            .find((rule) => rule.selectorText === '.variable-fallback');
          if (value) rule.style.setProperty(property, value, priority);
          else rule.style.removeProperty(property);
        },
        { property, value, priority },
      );
    async function cancelVariableChange(current) {
      await apply.click();
      await confirm.getByText(current).waitFor();
      await files();
      await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
      await review.getByText('1 staged edit', { exact: true }).waitFor();
      assert.match(await review.innerText(), /89px/);
      await files();
    }
    await changeVariableRule('width', '83px');
    await cancelVariableChange(/Current: .*\.variable-fallback/);
    await changeVariableRule('width', null);
    await changeVariableRule('block-size', '83px');
    await cancelVariableChange(/Current: Unavailable/);
    await changeVariableRule('block-size', '83px', '');
    await apply.click();
    await review.waitFor({ state: 'hidden' });
    await files(css.replace('width: 80px !important;', 'width: 89px !important;'));
    await button('Undo').click();
    await files();
    console.log(
      'PASS mixed Auto routing, viewport, state, numeric input, resize, Undo, rejection and staged destination review',
    );
  } catch (e) {
    console.error(await details.allInnerTexts(), await read('app.css'), await read('App.tsx'));
    throw e;
  }
} finally {
  await browser?.close();
  await editor?.stop();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
}
