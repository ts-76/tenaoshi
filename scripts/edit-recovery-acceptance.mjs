import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';

const root = await mkdtemp(fileURLToPath(new URL('../.recovery-fixture-', import.meta.url)));
const source = `import React from 'react';
import { createRoot } from 'react-dom/client';
import * as stylex from '@stylexjs/stylex';
import './app.css';
const tokens = stylex.defineVars({ width: 80 });
const styles = stylex.create({ card: { width: tokens.width } });
function Shared({ label }) { return <button className="shared">{label}</button>; }
createRoot(document.getElementById('root')).render(<main>
  <button {...stylex.props(styles.card)}>Dynamic</button>
  <Shared label="Shared one" /><Shared label="Shared two" />
</main>);
`;
const css = '.shared { width: 120px; }\n';
const put = (file, text) => writeFile(join(root, file), text);
const unchanged = async () => {
  assert.equal(await readFile(join(root, 'App.tsx'), 'utf8'), source);
  assert.equal(await readFile(join(root, 'app.css'), 'utf8'), css);
};
let app, editor, browser;
try {
  await put('package.json', '{"type":"module"}');
  await put('index.html', '<div id="root"></div><script type="module" src="/App.tsx"></script>');
  await put('App.tsx', source);
  await put('app.css', css);
  await put(
    'stylex.js',
    'export const create = value => value; export const defineVars = value => value; export const props = () => ({});',
  );
  app = await createServer({
    root,
    configFile: false,
    resolve: { alias: { '@stylexjs/stylex': join(root, 'stylex.js') } },
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0 },
  });
  await app.listen();
  editor = new TenaoshiServer(0, app.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 950 } });
  page.setDefaultTimeout(12000);
  let annotationPosts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('annotation')) annotationPosts++;
  });
  // Make the next save stale without racing the file watcher or changing the fixture.
  let staleSave = false;
  await page.routeWebSocket(
    (url) => url.port === String(editor.server.address().port),
    (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((data) => {
        if (staleSave && typeof data === 'string') {
          const message = JSON.parse(data);
          if (message.type === 'batch-edit') {
            staleSave = false;
            message.edits[0].expectedDigest = '0'.repeat(message.edits[0].expectedDigest.length);
            server.send(JSON.stringify(message));
            return;
          }
        }
        server.send(data);
      });
    },
  );
  await page.goto('http://127.0.0.1:' + editor.server.address().port);
  const layer = (name) => page.locator('.layer-select').filter({ hasText: name }).last();
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  async function checkSizeRecovery(field, recovery) {
    const explanation = recovery.locator('p.field-error');
    const id = await explanation.getAttribute('id');
    assert.ok(id);
    assert.equal(await field.getAttribute('aria-describedby'), id);
    const row = recovery.locator('xpath=ancestor::*[contains(@class,"inspector-row")][1]');
    const box = await recovery.boundingBox();
    const input = await field.boundingBox();
    assert.ok(box.y >= input.y + input.height);
    assert.ok(box.width >= (await row.boundingBox()).width - 1);
    for (const action of await recovery.getByRole('button').all()) {
      assert.ok(
        await action.evaluate((el) =>
          [el, ...el.querySelectorAll('*')].every(
            (node) => !node.clientWidth || node.scrollWidth <= node.clientWidth + 1,
          ),
        ),
        await action.innerText(),
      );
    }
  }
  await layer('Dynamic').click();
  const dynamic = page.locator('[data-cause="dynamic"]').filter({ hasText: 'tokens.width' });
  await dynamic.getByText('Dynamic value', { exact: true }).waitFor();
  assert.ok(await width.isDisabled());
  await checkSizeRecovery(width, dynamic);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.locator('.workbench[data-compact="true"]').waitFor();
  const properties = page.getByRole('button', { name: 'Properties', exact: true });
  if ((await properties.getAttribute('aria-expanded')) !== 'true') await properties.click();
  await dynamic.waitFor();
  await checkSizeRecovery(width, dynamic);
  await page.setViewportSize({ width: 1500, height: 950 });
  await page.locator('.workbench[data-compact="false"]').waitFor();
  await dynamic.getByRole('button', { name: 'View source excerpt' }).press('Enter');
  const excerpt = page.getByRole('dialog', { name: 'Source excerpt' });
  await excerpt.getByText(/stylex\.create\(\{ card: \{ width: tokens\.width/).waitFor();
  await excerpt.getByRole('button', { name: 'Close' }).press('Enter');
  await dynamic.getByRole('button', { name: 'Draft AI request' }).press('Enter');
  const draft = page.getByRole('dialog', { name: 'Draft AI request' });
  assert.match(
    await draft.getByRole('textbox', { name: 'AI request draft' }).inputValue(),
    /tokens\.width/,
  );
  await draft.getByRole('button', { name: 'Close' }).press('Enter');
  assert.equal(annotationPosts, 0);
  await unchanged();

  await page.getByLabel('Writeback mode').selectOption('staged');
  await layer('Shared one').click();
  const shared = page.locator('.inspector-size-controls [data-cause="shared"]').first();
  await shared.getByText('Shared source needs review', { exact: true }).waitFor();
  assert.ok(await width.isDisabled());
  await checkSizeRecovery(width, shared);
  await checkSizeRecovery(
    page.getByRole('textbox', { name: 'Height', exact: true }),
    page.locator('.inspector-size-controls [data-cause="shared"]').nth(1),
  );
  await shared.getByRole('button', { name: 'Switch to Instant' }).press('Enter');
  await width.and(page.locator(':enabled')).waitFor();
  await layer('Shared one').and(page.locator('[data-primary=true]')).waitFor();
  await unchanged();

  staleSave = true;
  await width.fill('142');
  await width.press('Enter');
  const conflict = page.locator('.inspector-size-controls [data-cause="conflict"]');
  await conflict.waitFor();
  await checkSizeRecovery(width, conflict);
  await conflict.getByRole('button', { name: 'Recheck selected source' }).press('Enter');
  await width.and(page.locator(':enabled')).waitFor();
  await unchanged();

  // Grouped fields share blocking guidance, but a failed save belongs to one input.
  const padding = page.getByRole('group', { name: 'Padding', exact: true });
  const top = padding.getByRole('textbox', { name: 'Top padding', exact: true });
  staleSave = true;
  await top.fill('17');
  await top.press('Enter');
  const explanation = padding.locator('[data-cause="conflict"] p.field-error');
  await explanation.waitFor();
  const description = await explanation.getAttribute('id');
  assert.ok(description);
  assert.equal(await top.getAttribute('aria-describedby'), description);
  await unchanged();

  await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
  const capture = page.getByRole('button', { name: 'Capture board' });
  await page.getByText(/Preview sharing is off. Turn on Share with MCP/).waitFor();
  assert.ok(await capture.isDisabled());
  const toggle = page.getByRole('checkbox', { name: 'Share with MCP' });
  await toggle.check();
  await capture.and(page.locator(':enabled')).waitFor();
  await toggle.uncheck();
  assert.ok(await capture.isDisabled());
  await unchanged();
  console.log('PASS blocked StyleX recovery, shared mode recovery and MCP capture guidance');
} finally {
  await browser?.close();
  await editor?.stop();
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
