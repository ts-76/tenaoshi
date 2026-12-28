import tailwind from 'tailwind-v3';
import { compile } from 'tailwind-v4';
import postcss from 'postcss';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';
import { chooseMenuItem } from './acceptance-menus.mjs';

const source = `import React from 'react'
import {createRoot} from 'react-dom/client'
import './app.css'
createRoot(document.querySelector('#app')).render(<main><div className="card">Example</div><div className={"second"}>Second</div></main>)`;

for (const version of [3, 4]) {
  const root = await mkdtemp(fileURLToPath(new URL('../.motion-fixture-', import.meta.url)));
  const config =
    'module.exports = {content:[' + JSON.stringify(join(root, 'App.tsx')) + '], theme:{extend:{}}}';
  const read = (file) => readFile(join(root, file), 'utf8');
  const css =
    version === 3
      ? '@tailwind utilities;'
      : '@import "tailwindcss";\n@theme { --color-brand: red; --spacing: .25rem; --breakpoint-md: 48rem }';
  const file = version === 3 ? 'tailwind.config.js' : 'app.css';
  let vite, editor, browser;
  try {
    for (const [name, code] of Object.entries({
      'index.html': '<div id="app"></div><script type="module" src="/App.tsx"></script>',
      'App.tsx': source,
      'app.css': css,
      ...(version === 3 ? { [file]: config } : {}),
    }))
      await writeFile(join(root, name), code);
    vite = await createServer({
      root,
      cacheDir: '.vite',
      configFile: false,
      plugins: [
        tenaoshiSourceStamping({ editor: false }),
        {
          name: 'motion-output',
          enforce: 'pre',
          async transform(code, id) {
            if (id !== join(root, 'app.css')) return;
            this.addWatchFile(join(root, 'App.tsx'));
            if (version === 3) {
              this.addWatchFile(join(root, file));
              return (await postcss([tailwind(join(root, file))]).process(code, { from: id })).css;
            }
            const compiler = await compile(
              code.replace('@import "tailwindcss";', '@tailwind utilities;'),
            );
            const classes = Array.from(
              (await read('App.tsx')).matchAll(/className=\{?"([^"]+)"/g),
              (m) => m[1],
            );
            return compiler.build(classes.flatMap((value) => value.split(' ')));
          },
        },
      ],
      server: { host: '127.0.0.1', port: 0 },
    });
    await vite.listen();
    editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
    await editor.start();
    browser = await chromium.launch();
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 950 } });
    page.setDefaultTimeout(6000);
    const btn = (name) => page.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog', { name: 'CSS animation' });
    const target = page.frameLocator('iframe[title="App preview"]').locator('.card');
    await page.goto('http://127.0.0.1:' + editor.server.address().port);
    await page.locator('.layer-select').filter({ hasText: 'Example' }).click();
    const initial = await read(file);
    await target.evaluate((el) =>
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, iterations: Infinity }),
    );
    await btn('Animation').click();
    await dialog.getByRole('alert').waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Review changes' }).count(), 0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await target.evaluate((el) => el.getAnimations().forEach((a) => a.cancel()));

    for (const action of ['Cancel', 'Save animation']) {
      await btn('Animation').click();
      await dialog
        .getByText('Tailwind v' + version, { exact: false })
        .first()
        .waitFor({ state: 'attached' });
      await dialog.getByRole('button', { name: 'Review changes' }).click();
      await dialog.locator('pre').nth(1).waitFor();
      assert.ok((await dialog.innerText()).includes('motion-safe:animate-tenaoshi-fade-in'));
      assert.equal(await read(file), initial);
      assert.equal(await read('App.tsx'), source);
      if (action === 'Cancel') {
        await dialog.getByLabel('Duration (ms)').fill('950');
        await dialog.getByRole('button', { name: 'Review changes' }).waitFor();
        assert.equal(await dialog.locator('pre').count(), 0);
      }
      await dialog.getByRole('button', { name: action }).click();
      await dialog.waitFor({ state: 'hidden' });
    }
    const updated = await read(file);
    assert.match(updated, /tenaoshi-fade-in 600ms ease-out/);
    assert.match(await read('App.tsx'), /motion-safe:animate-tenaoshi-fade-in/);
    vite.moduleGraph.invalidateAll();
    await page.reload();
    await target.waitFor();
    await btn('Preview').click();
    const animation = () => target.evaluate((el) => getComputedStyle(el).animationName);
    assert.equal(await pollPreview(animation, (v) => v === 'tenaoshi-fade-in'), 'tenaoshi-fade-in');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await pollPreview(animation, (v) => v === 'none'), 'none');
    await btn('Select').click();
    const first = await read('App.tsx');
    for (const duration of ['600', '900']) {
      await page.locator('.layer-select').filter({ hasText: 'Second' }).click();
      await btn('Animation').click();
      await dialog.getByLabel('Duration (ms)').fill(duration);
      await dialog.getByRole('button', { name: 'Review changes' }).click();
      await dialog.getByRole('button', { name: 'Save animation' }).click();
      await dialog.waitFor({ state: 'hidden' });
      const saved = await read(file);
      if (duration === '600') assert.equal(saved, updated);
      else assert.match(saved, /tenaoshi-fade-in-900ms-ease-out 900ms ease-out/);
      assert.equal(
        ((await read('App.tsx')).match(/motion-safe:animate-tenaoshi-fade-in/g) ?? []).length,
        2,
      );
      await btn('Undo').click();
      assert.equal(
        await pollPreview(
          () => read('App.tsx'),
          (s) => s === first,
        ),
        first,
      );
      assert.equal(await read(file), updated);
      await page.reload();
      await target.waitFor();
    }
    await btn('Undo').click();
    for (const [name, before] of [
      [file, initial],
      ['App.tsx', source],
    ])
      assert.equal(
        await pollPreview(
          () => read(name),
          (v) => v === before,
        ),
        before,
      );
    console.log(
      'PASS Tailwind v' + version + ' review, cancel, save, reload, reduced motion and atomic Undo',
    );
    const resizeSource = source.replace('className="card"', 'className="card w-36 md:w-72"');
    await writeFile(join(root, 'App.tsx'), resizeSource);
    vite.moduleGraph.invalidateAll();
    await page.reload();
    const width = (fixture) => fixture.evaluate((element) => element.offsetWidth);
    await chooseMenuItem(page, 'Page boards');
    const boards = page.getByRole('dialog', { name: 'Page boards' });
    await boards.getByLabel('Width 1').fill('600');
    await boards.getByLabel('Width 2').fill('650');
    await btn('Add board').click();
    await boards.getByLabel('Width 3').fill('900');
    await btn('Apply boards').click();
    assert.equal(
      await pollPreview(
        () => width(target),
        (value) => value === 144,
      ),
      144,
    );
    const comparison = page
      .frameLocator('.comparison-board iframe[style*="width: 650px"]')
      .locator('.card');
    const wide = page
      .frameLocator('.comparison-board iframe[style*="width: 900px"]')
      .locator('.card');
    assert.equal(
      await pollPreview(
        () => width(wide),
        (value) => value === 288,
      ),
      288,
    );
    assert.equal(
      await pollPreview(
        () => width(comparison),
        (value) => value === 144,
      ),
      144,
    );
    await page.locator('.layer-select').filter({ hasText: 'Example' }).click();
    const resize = btn('Resize from the right edge').and(page.locator(':enabled'));
    await resize.click({ trial: true });
    const box = await resize.boundingBox();
    assert.ok(box);
    const scale = await page
      .locator('iframe[title="App preview"]')
      .evaluate((element) => new DOMMatrix(getComputedStyle(element).transform).a);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      await page.mouse.move(x + 24 * scale, y, { steps: 4 });
      const resized = await pollPreview(
        () => width(target),
        (value) => value > 144,
      );
      assert.ok(Math.abs(resized - 168) <= 1, String(resized));
      assert.equal(
        await pollPreview(
          () => width(comparison),
          (value) => value === resized,
        ),
        resized,
      );
      assert.equal(await width(wide), 288);
    } finally {
      await page.keyboard.press('Escape');
      await page.mouse.up();
    }
    assert.equal(
      await pollPreview(
        () => width(target),
        (value) => value === 144,
      ),
      144,
    );
    assert.equal(
      await pollPreview(
        () => width(comparison),
        (value) => value === 144,
      ),
      144,
    );
    assert.equal(await width(wide), 288);
    assert.equal(await read('App.tsx'), resizeSource);
    console.log('PASS compiled Tailwind v' + version + ' comparison resize and Escape');
  } catch (e) {
    console.log(await read(file));
    throw e;
  } finally {
    await browser?.close();
    await editor?.stop();
    await vite?.close();
    await rm(root, { recursive: true, force: true });
  }
}
