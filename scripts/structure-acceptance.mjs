import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer as createPortReservation } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'tenaoshi-structure-')));
const filename = join(root, 'App.tsx');
const stylesheet = join(root, 'fixture.css');
const original = `import './fixture.css';
function h(tag, attributes, ...children) {
  const element = ['svg','rect','path','polygon'].includes(tag) ? document.createElementNS('http://www.w3.org/2000/svg',tag) : document.createElement(tag);
  for (const [name, value] of Object.entries(attributes || {})) {
    if (name === "style") Object.assign(element.style, value);
    else element.setAttribute(name === 'className' ? 'class' : name === 'fillOpacity' ? 'fill-opacity' : name, value);
  }
  element.append(...children);
  return element;
}

document.body.append(
  <main style={{ position: "relative", minHeight: "550px" }}>
    <section><span>A</span><span>B</span></section>
    <aside><div><strong>Grouped child</strong></div></aside>
    <article style={{ minHeight: "200px", display: "flex" }} />
    <svg fill="none" viewBox="10 20 200 100" width="240" height="120" aria-label="Map"><rect x="25" y="35" width="50" height="30" fill="teal" aria-label="Park" /></svg>
    <svg fill="none" style={{fill:"teal",color:"white"}} width="120" height="80" aria-label="Painted" />
    <svg fill="none" style={{stroke:"teal",strokeOpacity:0}} width="60" height="60" aria-label="Hidden stroke" />
    <svg fill="none" style={{stroke:"teal",strokeOpacity:0.5}} width="60" height="60" aria-label="Visible stroke" />
    <svg style={{fill:"teal",fillOpacity:0,stroke:"transparent",color:"transparent"}} width="60" height="60" aria-label="Transparent" />
    <svg style={{fill:"oklch(0.6 0.18 220 / none)"}} width="60" height="60" aria-label="Missing alpha" />
  </main>
);
`;
let vite;
let tenaoshi;
let browser;

async function reservePort() {
  const reservation = createPortReservation();
  await new Promise((resolve, reject) =>
    reservation.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  return port;
}

async function boundsOf(locator) {
  const deadline = Date.now() + 5000;
  do {
    await locator.waitFor();
    const bounds = await locator.boundingBox();
    if (bounds) return bounds;
  } while (Date.now() < deadline);
  throw new Error('The preview did not settle on a visible drawing target.');
}

async function waitForSource(matches, description) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (matches(await readFile(filename, 'utf8'))) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`Source did not reflect ${description}`);
}

try {
  await writeFile(
    join(root, 'index.html'),
    '<!doctype html><html><head></head><body><script type="module" src="/App.tsx"></script></body></html>',
  );
  await writeFile(filename, original);
  await writeFile(stylesheet, '/* Acceptance fixture */\n');
  vite = await createViteServer({
    root,
    configFile: false,
    esbuild: { jsxFactory: 'h' },
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } },
  });
  await vite.listen();
  const port = await reservePort();
  tenaoshi = new TenaoshiServer(port, vite.httpServer.address().port, undefined, root);
  await tenaoshi.start();

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1400, height: 950 } });
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    function hold(event) {
      if (
        !window.holdHit ||
        event.data?.type !== 'tenaoshi:query-result' ||
        !event.data.result?.parentId
      )
        return;
      event.stopImmediatePropagation();
      window.releaseHit = () => {
        window.removeEventListener('message', hold, true);
        window.dispatchEvent(
          new MessageEvent('message', {
            data: event.data,
            origin: event.origin,
            source: event.source,
          }),
        );
      };
    }
    window.addEventListener('message', hold, true);
  });
  await page.goto(`http://127.0.0.1:${port}`);

  const frame = page.frameLocator('iframe[title="App preview"]');
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const menu = page.getByRole('menu', { name: 'Layer actions' });
  const a = frame.getByText('A', { exact: true });
  const b = frame.getByText('B', { exact: true });
  const selected = '[data-tenaoshi-selected]';
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

  async function assertSelected(selector) {
    await frame.locator(selector).and(frame.locator(selected)).waitFor();
  }

  // Shortcuts act once the selected layer's source mapping has loaded, as in the panel.
  async function sourceReady(target) {
    await target.and(frame.locator(selected)).waitFor();
    // The preview marks the element first; the editor's selection follows by message.
    const source = await target.getAttribute('data-source');
    await page.waitForFunction(
      (value) =>
        document.querySelector('.selection-source')?.getAttribute('title')?.startsWith(value),
      source,
    );
    await page.locator('.selection-summary [data-cause="stale"]').waitFor({ state: 'detached' });
  }

  async function undoOnce() {
    await undo.click();
    await waitForSource((code) => code === original, 'one Undo');
    // The preview re-renders after the file reverts: wait for extra nodes to leave first.
    await frame.locator('section > span:nth-child(3)').waitFor({ state: 'detached' });
    await frame.locator('section > span + span').waitFor();
    await frame.locator('aside > div > strong').waitFor();
    await frame.locator('article > *').waitFor({ state: 'detached' });
  }

  const map = frame.locator('svg[aria-label="Map"]');
  const park = map.locator('rect');
  const draw = page.getByRole('button', { name: 'Draw SVG', exact: true });
  const geometry = page.getByRole('dialog', { name: 'SVG geometry' });
  const save = geometry.getByRole('button', { name: 'Save shape' });
  await map.click();
  await draw.click({ timeout: 6000 });
  await geometry.getByRole('button', { name: 'Pen', exact: true }).click();
  await geometry.getByLabel('Zoom').selectOption('2');
  const area = geometry.locator('svg[aria-label="SVG drawing area"]');

  for (const [x, y] of [
    [30, 30],
    [70, 40],
    [80, 55],
  ]) {
    const box = await area.boundingBox();
    const unit = Math.min(box.width / 200, box.height / 100);
    await page.mouse.click(
      box.x + box.width / 2 + (x - 110) * unit,
      box.y + box.height / 2 + (y - 70) * unit,
    );
  }
  const editShape = page.getByRole('button', { name: 'Edit SVG shape' });
  const xs = geometry.getByLabel('X', { exact: true });
  await xs.first().fill('0.0000001');
  await save.click({ timeout: 4000 });
  await waitForSource((code) => code.includes('<path'), 'pen drawing');
  await map.locator('path').waitFor({ state: 'attached' });
  const pathNode = map.locator('path');
  const coords = (await pathNode.getAttribute('d')).match(/[0-9.]+(?:e-?\d+)?/g).map(Number);
  assert.equal(coords[0], 1e-7);
  assert.equal(coords.length, 6);
  coords.forEach((v, i) => assert.ok(Math.abs(v - [1e-7, 30, 70, 40, 80, 55][i]) < 1));
  // Make the thin line selectable by its bounding box at any preview zoom.
  await pathNode.evaluate((el) => (el.style.pointerEvents = 'bounding-box'));
  await pathNode.click({ timeout: 4000 });
  await editShape.click({ timeout: 4000 });
  assert.equal(Number(await xs.first().inputValue()), 1e-7);
  await geometry.getByRole('button', { name: 'Cancel' }).click();
  await undoOnce();
  await map.locator('path').waitFor({ state: 'detached' });
  for (const shape of ['Polygon', 'Star']) {
    await map.click();
    await draw.click();
    await geometry.getByRole('button', { name: shape, exact: true }).click();
    if (shape === 'Polygon') {
      const box = await area.boundingBox();
      for (const [x, y] of [
        [-40, -40],
        [40, -40],
        [40, 40],
        [-40, 40],
      ])
        await page.mouse.click(box.x + box.width / 2 + x, box.y + box.height / 2 + y);
    }
    const polygon = map.locator('polygon');
    let before = await area.locator('polygon').getAttribute('points');
    assert.equal(before.split(' ').length, shape === 'Star' ? 10 : 4);
    if (shape === 'Star') {
      const remove = geometry.getByRole('button', { name: 'Remove', exact: true });
      const middle = await remove.nth(1).elementHandle();
      const next = await remove.nth(2).elementHandle();
      await remove.nth(1).press('Enter');
      assert.deepEqual(
        {
          removedRowStillFocused: await middle.evaluate((el) => el.matches(':focus')),
          removedRowStillConnected: await middle.evaluate((el) => el.isConnected),
          nextRowFocused: await next.evaluate((el) => el.matches(':focus')),
        },
        { removedRowStillFocused: false, removedRowStillConnected: false, nextRowFocused: true },
      );

      await remove.last().press('Space');
      assert.equal(await remove.last().evaluate((el) => el.matches(':focus')), true);
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Shift+Tab');
      assert.equal(await xs.last().evaluate((el) => el.matches(':focus')), true);
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.insertText('42');
      const expected = before.split(' ');
      expected.splice(1, 1);
      expected.pop();
      expected[expected.length - 1] = '42,' + expected.at(-1).split(',')[1];
      before = expected.join(' ');
      assert.equal(await area.locator('polygon').getAttribute('points'), before);
    }

    assert.equal(await readFile(filename, 'utf8'), original);
    await save.click();
    await polygon.waitFor();
    await page.reload();
    assert.equal(await polygon.getAttribute('points'), before);
    await polygon.click();
    await editShape.click();
    await xs.first().fill('96');
    await geometry.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await polygon.getAttribute('points'), before);
    await editShape.click();
    await xs.first().fill('95');
    await save.click();
    await map.locator('polygon[points^="95,"]').waitFor();
    await undo.click();
    await map.locator('polygon[points="' + before + '"]').waitFor();
    await undoOnce();
    await polygon.waitFor({ state: 'detached' });
  }
  for (const name of [
    'Map',
    'Painted',
    'Hidden stroke',
    'Visible stroke',
    'Transparent',
    'Missing alpha',
  ]) {
    const rootSvg = frame.locator('svg[aria-label="' + name + '"]');
    await rootSvg.click();
    await draw.click({ timeout: 6000 });
    const canvas = await area.boundingBox();
    await page.mouse.move(canvas.x + canvas.width * 0.25, canvas.y + canvas.height * 0.35);
    await page.mouse.down();
    await page.mouse.move(canvas.x + canvas.width * 0.65, canvas.y + canvas.height * 0.6, {
      steps: 5,
    });
    await page.mouse.up();
    await save.click({ timeout: 4000 });
    const added = rootSvg.locator('rect:not([aria-label])');
    await added.waitFor({ state: 'attached', timeout: 6000 });
    const { fill, fillOpacity, stroke, strokeOpacity } = await added.evaluate((el) => {
      const { fill, fillOpacity, stroke, strokeOpacity } = getComputedStyle(el);
      return { fill, fillOpacity, stroke, strokeOpacity };
    });
    if (name === 'Visible stroke') {
      assert.equal(fill, 'none');
      assert.equal(stroke, 'rgb(0, 128, 128)');
      assert.equal(strokeOpacity, '0.5');
      assert.equal(await added.getAttribute('fill'), null);
    } else {
      assert.notEqual(fill, 'none', name);
      assert.equal(fillOpacity, '1', name);
      if (name === 'Painted') {
        assert.equal(fill, 'rgb(0, 128, 128)');
        assert.equal(await added.getAttribute('fill'), null);
      } else
        assert.equal(
          await added.getAttribute('fill'),
          name === 'Transparent' ? 'black' : 'currentColor',
          name,
        );
    }
    await undoOnce();
    await added.waitFor({ state: 'detached' });
  }
  await park.click();
  await editShape.click({ timeout: 6000 });
  await geometry.getByLabel('X', { exact: true }).first().fill('12.');
  assert.ok(await save.isEnabled());
  await geometry.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await readFile(filename, 'utf8'), original);
  await editShape.click();
  const xField = geometry.getByLabel('X', { exact: true }).first();
  await xField.selectText();
  await xField.pressSequentially('-');
  assert.equal(await xField.inputValue(), '-');
  assert.ok(await save.isDisabled());
  await xField.pressSequentially('5');
  assert.equal(await xField.inputValue(), '-5');
  await save.click();
  await waitForSource((code) => code.includes('x="-5"'), 'rectangle edit');
  await map.locator('rect[x="-5"][fill="teal"][aria-label="Park"]').waitFor();
  await undoOnce();
  await map.locator('rect[x="25"]').waitFor();
  console.log('PASS: zoomed SVG pen, cancel, shape geometry, attributes and Undo');
  await a.click();
  await sourceReady(a);
  // Any open modal owns the keyboard: Backspace must not delete the layer selected behind it.
  await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.id = 'acceptance-modal';
    dialog.innerHTML = '<button type="button">Close</button>';
    document.body.append(dialog);
    dialog.showModal();
  });
  await page.keyboard.press('Backspace');
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(await readFile(filename, 'utf8'), original);
  await page.evaluate(() => document.getElementById('acceptance-modal').remove());
  await sourceReady(a);
  await page.keyboard.press('Delete');
  await waitForSource((code) => !code.includes('>A</span>'), 'Delete shortcut');
  await a.waitFor({ state: 'detached' });
  await assertSelected('section > span');
  assert.equal(await frame.locator(selected).textContent(), 'B');
  await undoOnce();

  await a.click({ button: 'right' });
  const duplicate = menu.getByRole('menuitem', { name: 'Duplicate', exact: true });
  await duplicate.click();
  await waitForSource(
    (code) => (code.match(/>A<\/span>/g) || []).length === 2,
    'Duplicate menu action',
  );
  await assertSelected('section > span:nth-child(2)');
  await undoOnce();

  await a.click();
  await sourceReady(a);
  await b.click({ modifiers: ['Shift'] });
  await page.getByText('2 layers selected').waitFor();
  await page.keyboard.press(`${mod}+g`);
  await waitForSource(
    (code) => /<section>\s*<div>\s*<span>A<\/span>\s*<span>B<\/span>/.test(code),
    'Group shortcut',
  );
  await assertSelected('section > div');
  await undoOnce();

  const plainGroup = frame.locator('aside > div');
  await plainGroup.click({ position: { x: 220, y: 5 } });
  await sourceReady(plainGroup);
  await page.keyboard.press(`${mod}+Shift+g`);
  await waitForSource(
    (code) => /<aside>\s*<strong>Grouped child<\/strong>/.test(code),
    'Ungroup shortcut',
  );
  await assertSelected('aside > strong');
  await undoOnce();

  for (const viaMenu of [false, true]) {
    if (viaMenu) {
      await page.context().grantPermissions(['clipboard-write']);
      await page.evaluate(() => navigator.clipboard.writeText('<strong>Previous</strong>'));
      await a.click({ button: 'right' });
      await menu.getByRole('menuitem', { name: 'Copy', exact: true }).click();
    } else {
      await a.click();
      await sourceReady(a);
      await page.keyboard.press(`${mod}+c`);
    }
    assert.equal(await readFile(filename, 'utf8'), original);
    assert.equal(await undo.isEnabled(), false);
    await frame.locator('article').click();
    await sourceReady(frame.locator('article'));
    await page.keyboard.press(`${mod}+v`);
    await waitForSource(
      (code) => /<article[^>]*>\s*<span>A<\/span>/.test(code),
      'Copy and Paste shortcuts',
    );
    await assertSelected('article > span');
    await undoOnce();
  }
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  const insert = page.getByLabel('Place rectangle on canvas', { exact: true });
  await insert.waitFor();
  await page.keyboard.press('Escape');
  await insert.waitFor({ state: 'detached' });
  assert.equal(await readFile(filename, 'utf8'), original);

  await page.keyboard.press('r');
  await insert.waitFor();
  const bounds = await frame.locator('article').boundingBox();
  assert.ok(bounds);
  await page.mouse.move(bounds.x + 8, bounds.y + 8);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 68, bounds.y + 48, { steps: 3 });
  await page.mouse.up();
  await waitForSource(
    (code) => /<article[^>]*>\s*<div className="[^"]+"/.test(code),
    'rectangle insert',
  );
  await assertSelected('article > div');
  await insert.waitFor({ state: 'detached' });
  assert.equal(
    await frame.locator('article > div').evaluate((element) => element.style.position),
    '',
  );
  await undoOnce();
  // The selected layer's handles reach over its small neighbour: a right-click there targets the neighbour.
  await a.click();
  await sourceReady(a);
  const neighbour = await b.boundingBox();
  assert.ok(neighbour);
  const target = { x: neighbour.x + neighbour.width / 2, y: neighbour.y + neighbour.height / 2 };
  assert.equal(
    await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className, target),
    'tenaoshi-canvas-resize-handle',
  );
  await page.mouse.click(target.x, target.y, { button: 'right' });
  await sourceReady(b);
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await waitForSource(
    (code) => code.includes('<section><span>A</span></section>'),
    'Delete from the neighbour menu',
  );
  // Observe the deletion so Undo cannot mistake the pre-delete document for the restored preview.
  await frame.locator('section').filter({ hasText: /^A$/ }).waitFor();
  await undoOnce();

  // A frame drawn in a flex container stays in flow. A layer drawn inside it nests in the frame
  // and makes that frame its containing block in the same write.
  async function drag(from, to) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 3 });
    await page
      .getByText(/^Canvas parent · (?!Finding canvas parent|No unique canvas parent)/)
      .waitFor();
    await page.mouse.up();
  }
  // Place a new frame immediately after Undo.
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  await page.getByLabel('Place frame on canvas', { exact: true }).waitFor();
  const flexBox = await boundsOf(frame.locator('article'));
  await drag({ x: flexBox.x + 10, y: flexBox.y + 10 }, { x: flexBox.x + 160, y: flexBox.y + 110 });
  await waitForSource(
    (code) => /<article[^>]*>\s*<div className="[^"]+"/.test(code),
    'frame insert',
  );
  const drawnFrame = frame.locator('article > div');
  await assertSelected('article > div');
  await sourceReady(drawnFrame);
  assert.match(await readFile(stylesheet, 'utf8'), /background-color:\s*transparent/);
  assert.equal(await drawnFrame.getAttribute('style'), null);
  const afterFrame = await readFile(filename, 'utf8');
  const frameBox = await boundsOf(drawnFrame);
  await drawnFrame.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const cover = document.createElement('div');
    Object.assign(cover.style, {
      position: 'fixed',
      zIndex: '999999',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    document.body.append(cover);
    if (document.elementFromPoint(rect.left + 1, rect.top + 1) !== cover)
      throw new Error('Expected the overlay to cover the frame');
  });
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.getByLabel('Place rectangle on canvas', { exact: true }).waitFor();
  await drag(
    { x: frameBox.x + 20, y: frameBox.y + 20 },
    { x: frameBox.x + 70, y: frameBox.y + 60 },
  );
  await waitForSource(
    (code) => /<article[^>]*>\s*<div className="[^"]+">\s*<div className="[^"]+"/.test(code),
    'rectangle inside the frame',
  );
  await assertSelected('article > div > div');
  const nested = frame.locator('article > div > div');
  assert.equal(await nested.getAttribute('style'), null);
  assert.equal(
    await nested.evaluate((element) => element.offsetParent === element.parentElement),
    true,
  );
  assert.equal(await nested.evaluate((element) => getComputedStyle(element).position), 'absolute');
  const nestedBox = await boundsOf(nested);
  assert.ok(
    nestedBox &&
      Math.abs(nestedBox.x - frameBox.x - 20) <= 2 &&
      Math.abs(nestedBox.y - frameBox.y - 20) <= 2,
    'The nested rectangle retains its drawn position',
  );
  await undo.click();
  await waitForSource((code) => code === afterFrame, 'one Undo of the nested insert');
  await frame.locator('article > div > div').waitFor({ state: 'detached' });
  await drawnFrame.click({ position: { x: 10, y: 10 } });
  await sourceReady(drawnFrame);
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByLabel('Place text on canvas', { exact: true }).waitFor();
  const textBox = await drawnFrame.boundingBox();
  await drag({ x: textBox.x + 20, y: textBox.y + 20 }, { x: textBox.x + 70, y: textBox.y + 50 });
  await assertSelected('article > div > span');
  await waitForSource((code) => /<span[^>]*>New text<\/span>/.test(code), 'text inside the frame');
  await undo.click();
  await waitForSource((code) => code === afterFrame, 'one Undo of the text insert');
  await frame.locator('article > div > span').waitFor({ state: 'detached' });
  await undoOnce();

  // A canvas drag can land outside the selected parent. Show the hit before committing.
  await page.getByRole('button', { name: 'aside', exact: true }).click();
  await sourceReady(frame.locator('aside'));
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  await page.getByRole('combobox', { name: 'Frame tag', exact: true }).click();
  await page.getByRole('option', { name: '<section>', exact: true }).click();
  await page.getByRole('button', { name: 'Insert <section> inside <aside>' }).waitFor();
  const articleBox = await boundsOf(frame.locator('article'));
  await page.mouse.move(articleBox.x + 10, articleBox.y + 10);
  await page.mouse.down();
  await page.mouse.move(articleBox.x + 150, articleBox.y + 90, { steps: 3 });
  await page.getByText(/Canvas parent · .*article/).waitFor();
  assert.equal(await readFile(filename, 'utf8'), original);
  await page.mouse.up();
  await assertSelected('article > section');
  assert.match(await readFile(filename, 'utf8'), /<article[^>]*>\s*<section\b/);
  await undoOnce();

  // Hold the bridge reply until after release. Cancel must leave the file unchanged.
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  await page.evaluate(() => {
    window.holdHit = true;
  });
  const lateBox = await boundsOf(frame.locator('article'));
  await page.mouse.move(lateBox.x + 20, lateBox.y + 20);
  await page.mouse.down();
  await page.waitForFunction(() => !!window.releaseHit);
  await page.mouse.up();
  await page.evaluate(() => window.releaseHit());
  const confirmation = page.getByRole('alertdialog');
  const message = await confirmation.innerText();
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  assert.match(message, /Insert <div> inside .*article/);
  await page.getByLabel('Place frame on canvas', { exact: true }).waitFor({ state: 'detached' });
  assert.equal(await readFile(filename, 'utf8'), original);

  // Insert into a known parent, then move the frame with its child intact.
  await page.getByRole('button', { name: 'section', exact: true }).click();
  await sourceReady(frame.locator('section'));
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  await page.getByRole('combobox', { name: 'Frame tag', exact: true }).click();
  await page.getByRole('option', { name: '<nav>', exact: true }).click();
  await page.getByRole('button', { name: 'Insert <nav> inside <section>' }).click();
  await sourceReady(frame.locator('section > nav'));
  const afterNav = await readFile(filename, 'utf8');
  assert.match(afterNav, />B<\/span>\s*<nav\b/);
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByRole('button', { name: 'Insert <span> inside <nav>' }).click();
  await sourceReady(frame.locator('section > nav > span'));
  const afterChild = await readFile(filename, 'utf8');
  assert.match(afterChild, /<nav[^>]*>\s*<span[^>]*>New text<\/span>/);
  const navClass = await frame.locator('nav').getAttribute('class');
  await page.getByRole('button', { name: navClass, exact: true }).click();
  await sourceReady(frame.locator('nav'));
  await page.locator('.layer-select[data-primary="true"]').press('Alt+ArrowUp');
  await waitForSource((code) => /<\/nav>\s*<span>B/.test(code), 'move nav before B');
  await frame.locator('section > nav:nth-child(2) > span').waitFor();
  await undo.click();
  await waitForSource((code) => code === afterChild, 'undo nav move');
  await frame.locator('section > nav:nth-child(3) > span').waitFor();
  await undo.click();
  await waitForSource((code) => code === afterNav, 'undo nav child');
  await frame.locator('nav > span').waitFor({ state: 'detached' });
  await undoOnce();
  await frame.locator('nav').waitFor({ state: 'detached' });

  // Layout and text elements change their tag from Properties; the writer refuses a tag their content cannot take.
  const tagField = page.getByRole('combobox', { name: 'HTML tag', exact: true });
  const asideLayer = page.getByRole('button', { name: 'aside', exact: true });
  await asideLayer.click();
  await sourceReady(frame.locator('aside'));
  await tagField.click();
  await page.getByRole('option', { name: 'p', exact: true }).click();
  await page
    .getByRole('alert')
    .filter({ hasText: '<p> holds only text and inline elements' })
    .waitFor();
  assert.equal(await readFile(filename, 'utf8'), original);
  await plainGroup.click({ position: { x: 220, y: 5 } });
  await sourceReady(plainGroup);
  await tagField.click();
  await page.getByRole('option', { name: 'section', exact: true }).click();
  await waitForSource(
    (code) => code.includes('<aside><section><strong>Grouped child</strong></section></aside>'),
    'tag change',
  );
  await assertSelected('aside > section');
  await undo.click();
  await waitForSource((code) => code === original, 'one Undo of the tag change');
  await frame.locator('aside > div > strong').waitFor();
  assert.deepEqual(pageErrors, []);
  console.log(
    'PASS: structural actions, nested frame insert, HTML tag changes and one-step source Undo',
  );
} finally {
  await browser?.close();
  await tenaoshi?.stop();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
}
