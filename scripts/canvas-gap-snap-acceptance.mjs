import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';

const root = await mkdtemp(fileURLToPath(new URL('../.gap-snap-fixture-', import.meta.url)));
const source = `import React from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
function App() {
  return <main style={{ position: 'relative', width: 400, height: 640, overflow: 'hidden' }}>
    <div className="flow" style={{display:'none',width:20,height:20}}>Flow</div>
    <div className="moving" style={{position:'absolute',left:40,top:60,width:40,height:60,background:'red'}}>Moving</div>
    <div style={{position:'absolute',left:140,top:60,width:40,height:40}}>First</div>
    <div style={{position:'absolute',left:220,top:60,width:40,height:40}}>Second</div>
    <div style={{position:'absolute',left:40,top:310,width:40,height:40}}>Column first</div>
    <div style={{position:'absolute',left:40,top:390,width:40,height:40}}>Column second</div>
    <div style={{position:'absolute',left:420,top:60,width:40,height:40}}>Clipped first</div>
    <div style={{position:'absolute',left:500,top:60,width:40,height:40}}>Clipped second</div>
    <div className="blocker" style={{position:'absolute',left:338,top:105,width:40,height:20,visibility:'hidden'}}>Blocker</div>
    <div className="partial" style={{position:'absolute',left:385,top:10,width:40,height:20}}>Partial</div>
    <section style={{position:'absolute',left:0,top:200,width:400,height:40}}>
      <div style={{position:'absolute',left:140,width:40,height:40}}>Nested first</div>
      <div style={{position:'absolute',left:220,width:40,height:40}}>Nested second</div>
    </section>
  </main>;
}
createRoot(document.querySelector('#app')).render(<App/>);
`;
let vite, editor, browser;
try {
  await writeFile(
    join(root, 'index.html'),
    '<!doctype html><div id="app"></div><script type="module" src="/App.tsx"></script>',
  );
  await writeFile(join(root, 'App.tsx'), source);
  const css = 'body { margin: 0; } .moving { color: black; }';
  await writeFile(join(root, 'app.css'), css);
  vite = await createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } },
  });
  await vite.listen();
  editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 1000 } });
  await page.addInitScript(() => {
    window.gapMeasurements = 0;
    window.addEventListener('message', ({ data }) => {
      if (data?.type === 'tenaoshi:measure-layers' && data.visibleOnly) window.gapMeasurements++;
      if (data?.type === 'tenaoshi:measure-layers-result') window.gapBoxes = data.boxes;
    });
  });
  await page.goto('http://127.0.0.1:' + editor.server.address().port);
  const board = page.locator('iframe[title="App preview"]');
  page.setDefaultTimeout(10000);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const layer = frame.locator('.moving');
  const draggable = frame.locator('.moving[data-tenaoshi-workbench-draggable]');
  const guide = page.locator('.tenaoshi-canvas-snap-guide[data-axis=x]');
  await layer.click();
  await draggable.waitFor();
  const translate = () => layer.evaluate((node) => getComputedStyle(node).translate);
  const expectTranslate = async (x, y, tolerance = 0) => {
    const matches = (text) =>
      Math.abs(Number.parseFloat(text) - x) <= tolerance &&
      Math.abs((Number.parseFloat(text.split(' ')[1]) || 0) - y) <= tolerance;
    const value = await pollPreview(translate, matches);
    assert.ok(matches(value), `expected ${x}, ${y}; got ${value}`);
  };

  async function drag(useBorder, save, scenario = 'standard') {
    assert.equal(await pollPreview(translate, (value) => value === 'none'), 'none');
    await page.evaluate(() => {
      window.gapBoxes = undefined;
    });
    const scale = await board.evaluate(
      (node) => node.getBoundingClientRect().width / node.offsetWidth,
    );
    const hit = useBorder
      ? page.getByRole('button', { name: 'Move layer', exact: true })
      : draggable;
    const point = useBorder
      ? await pollPreview(
          () =>
            hit.evaluate((node) => {
              const rect = node.getBoundingClientRect();
              for (let y = Math.ceil(rect.top); y < rect.bottom; y++) {
                for (let x = Math.ceil(rect.left); x < rect.right; x++) {
                  if (document.elementFromPoint(x, y) === node) return { x, y };
                }
              }
              return null;
            }),
          Boolean,
        )
      : await hit.boundingBox().then((rect) => ({
          x: rect.x + rect.width / 2,
          y: rect.y + rect.height / 2,
        }));
    assert.ok(point, 'move border has a hit-testable point');
    const { x, y } = point;
    const before = await layer.evaluate(() => window.gapMeasurements);
    const move = (dx, dy) => page.mouse.move(x + dx * scale, y + dy * scale);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await move(10, 0);
    assert.equal(
      await pollPreview(
        () => layer.evaluate(() => window.gapMeasurements),
        (n) => n > before,
      ),
      before + 1,
    );
    if (scenario === 'clipped') {
      await move(257, 0);
      await expectTranslate(257, 0, 1);
      assert.equal(await guide.count(), 0);
      assert.equal(await layer.evaluate(() => window.gapMeasurements), before + 1);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      return;
    }
    const partial = await frame.locator('.partial').evaluate((node) => {
      const { x, y } = node.getBoundingClientRect();
      return { x, y };
    });
    const measured = await pollPreview(
      () => page.evaluate(() => window.gapBoxes),
      (boxes) => boxes?.some(({ x, y }) => x === partial.x && y === partial.y),
    );
    assert.ok(measured?.some(({ x, y }) => x === partial.x && y === partial.y));
    if (scenario === 'escaped') {
      await move(257, 0);
      await expectTranslate(260, 0);
      assert.equal(await layer.evaluate(() => window.gapMeasurements), before + 1);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      return;
    }
    if (scenario === 'blocked') {
      await move(257, 0);
      await expectTranslate(257, 0, 1);
      assert.equal(await guide.count(), 0);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      return;
    }
    await move(297, 0);
    await expectTranslate(297, 0, 1);
    assert.equal(await guide.count(), 0);
    const enabled = performance.now();
    await move(257, 0);
    await guide.waitFor();
    await expectTranslate(260, 0);
    const snappedMs = performance.now() - enabled;
    await page.keyboard.down('Alt');
    const disabled = performance.now();
    await move(256, 0);
    await guide.waitFor({ state: 'detached' });
    await expectTranslate(256, 0, 2);
    const unsnappedMs = performance.now() - disabled;
    await page.keyboard.up('Alt');
    await move(257, 140);
    await expectTranslate(257, 140, 2);
    assert.equal(await guide.count(), 0);
    await move(0, 407);
    await expectTranslate(0, 410);
    await page.locator('.tenaoshi-canvas-snap-guide[data-axis=y]').waitFor();
    await move(257, 0);
    await guide.waitFor();
    assert.equal(await layer.evaluate(() => window.gapMeasurements), before + 1);
    if (!save) await page.keyboard.press('Escape');
    await page.mouse.up();
    await guide.waitFor({ state: 'detached' });
    console.log({ scale, useBorder, snappedMs, unsnappedMs, measurements: 1 });
  }

  await drag(false, false);
  const blocker = frame.locator('.blocker');
  await blocker.evaluate((node) => {
    node.style.visibility = 'visible';
  });
  await drag(false, false, 'blocked');
  await blocker.evaluate((node) => {
    node.style.visibility = 'hidden';
  });
  const main = frame.locator('main');
  const flow = frame.locator('.flow');
  await flow.evaluate((node) => {
    node.style.display = 'block';
  });
  await main.evaluate((node) => {
    node.style.width = '200px';
  });
  await drag(false, false, 'clipped');
  await main.evaluate((node) => {
    node.style.position = 'static';
  });
  await drag(false, false, 'escaped');
  await main.evaluate((node) => {
    node.style.position = 'relative';
    node.style.width = '400px';
  });
  await flow.evaluate((node) => {
    node.style.display = 'none';
  });
  assert.equal(await readFile(join(root, 'App.tsx'), 'utf8'), source);
  assert.equal(await readFile(join(root, 'app.css'), 'utf8'), css);
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await draggable.waitFor();
  await drag(true, true);
  const saved = await pollPreview(
    async () =>
      (await readFile(join(root, 'App.tsx'), 'utf8')) +
      (await readFile(join(root, 'app.css'), 'utf8')),
    (code) => code.includes('260px'),
  );
  assert.match(saved, /260px/);
} finally {
  await browser?.close();
  await editor?.stop();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
}
