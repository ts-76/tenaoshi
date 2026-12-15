import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';

const root = await mkdtemp(fileURLToPath(new URL('../.clip-fixture-', import.meta.url)));
let vite, editor;
try {
  await writeFile(
    join(root, 'index.html'),
    '<!doctype html><div id="app"></div><script type="module" src="/App.tsx"></script>',
  );
  await writeFile(join(root, 'package.json'), '{"type":"module","private":true}');
  await writeFile(
    join(root, 'App.tsx'),
    `import React from 'react'
import {createRoot} from 'react-dom/client'
import './app.css'
createRoot(document.getElementById('app')).render(<main>
<section className="x">Across</section>
<section className="y">Down</section>
<section className="xp">PaintAcross</section>
<section className="yp">PaintDown</section>
</main>)`,
  );
  await writeFile(
    join(root, 'app.css'),
    `
main {display:flex;gap:160px}
section {display:grid; width:100px;height:100px; grid-template-columns:120px 120px;grid-template-rows:120px 120px;overflow-clip-margin:30px}
.x, .xp {overflow:clip visible}
.y, .yp {overflow:visible clip}
.xp, .yp {contain:paint}
`,
  );
  vite = await createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0 },
  });
  await vite.listen();
  editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await editor.start();
  for (const engine of [chromium, firefox]) {
    // On a fresh macOS account Firefox needs an Application Support directory.
    const isolated = engine === firefox && process.platform === 'darwin';
    if (isolated) {
      // Avoid macOS creating a protected Downloads directory in the fixture.
      await mkdir(join(root, 'Downloads'));
      await mkdir(join(root, 'Library/Application Support/Firefox/Profiles'), { recursive: true });
    }
    const browser = await engine.launch(
      isolated ? { env: { ...process.env, CFFIXED_USER_HOME: root } } : {},
    );
    try {
      const page = await browser.newPage({
        locale: 'en-US',
        viewport: { width: 1600, height: 1000 },
      });
      page.setDefaultTimeout(8000);
      await page.goto('http://127.0.0.1:' + editor.server.address().port);
      const grip = (name) => page.getByRole('button', { name: 'Adjust ' + name, exact: true });
      for (const [label, axis, other] of [
        ['Across', 'Column', 'Row'],
        ['Down', 'Row', 'Column'],
      ]) {
        for (const paint of [false, true]) {
          const name = (paint ? 'Paint' : '') + label;
          const layer = page
            .locator('.layer-select')
            .filter({ hasText: new RegExp('\\b' + name + '\\b') })
            .last();
          await layer.click();
          await layer.and(page.locator('[aria-pressed=true]')).waitFor();
          await grip(other + ' 1').waitFor();
          assert.equal(await grip(axis + ' 1').count(), Number(paint || engine === firefox), name);
          assert.equal(await grip(axis + ' 2').count(), 0, name);
          assert.equal(await grip(other + ' 2').count(), Number(!paint), name);
        }
      }
      console.log(
        'PASS single-axis Grid clipping with and without paint containment',
        engine.name(),
        browser.version(),
      );
    } finally {
      await browser.close();
    }
  }
} finally {
  await editor?.stop();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
}
