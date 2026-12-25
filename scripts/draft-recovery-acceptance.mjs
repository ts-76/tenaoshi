import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';

const fixture = await mkdtemp(fileURLToPath(new URL('../.draft-fixture-', import.meta.url)));
const original = `import React from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
createRoot(document.getElementById('root')).render(
  <main><button className="target">Draft target</button><input aria-label="App secret" /></main>,
);
`;
const css = '.target { width: 120px; height: 48px; }\n';
const note = 'Give this button more space.';
const project = join(fixture, 'app');
const other = join(fixture, 'other');
const stateDir = process.env.TENAOSHI_ANNOTATION_STATE_DIR;
process.env.TENAOSHI_ANNOTATION_STATE_DIR = join(fixture, 'annotation-state');
let app, editor, browser;

async function launch(root, port = 0) {
  await mkdir(root);
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  await writeFile(
    join(root, 'index.html'),
    '<div id="root"></div><script type="module" src="/App.tsx"></script>',
  );
  await writeFile(join(root, 'App.tsx'), original);
  await writeFile(join(root, 'app.css'), css);
  app = await createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0 },
  });
  await app.listen();
  editor = new TenaoshiServer(port, app.httpServer.address().port, undefined, root);
  await editor.start();
}

try {
  await launch(project);
  const port = editor.server.address().port;
  const origin = 'http://127.0.0.1:' + port;
  browser = await chromium.launch({ channel: 'chromium' });
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1560, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);

  let loseApplyReply = false;
  let transaction;
  await context.routeWebSocket(
    (url) => url.port === String(port) && url.pathname === '/',
    (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((data) => {
        const message = JSON.parse(data);
        if (loseApplyReply && message.type === 'batch-edit') transaction = message.transactionId;
        server.send(data);
      });
      server.onMessage((data) => {
        const message = JSON.parse(data);
        if (message.type === 'status' && message.transactionId === transaction && loseApplyReply)
          return;
        socket.send(data);
      });
    },
  );

  const getButton = (name, tab = page) => tab.getByRole('button', { name, exact: true });
  const getTab = (name) => page.getByRole('tab', { name, exact: true });
  const target = (tab = page) =>
    tab.locator('.layer-select').filter({ hasText: 'Draft target' }).last();
  const reviewDraft = getButton('Review recovered draft');
  const recovery = page.getByRole('dialog', { name: 'Review recovered draft' });
  const sourceReview = page.getByRole('dialog', { name: 'Source changes' });
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  const height = page.getByRole('textbox', { name: 'Height', exact: true });
  const annotation = page.getByRole('textbox', { name: /^Annotation/ });
  const sheet = () => readFile(join(project, 'app.css'), 'utf8');
  async function unchanged(expected = css) {
    assert.equal(await sheet(), expected);
    assert.equal(await readFile(join(project, 'App.tsx'), 'utf8'), original);
  }
  async function pickTarget(tab = page) {
    await target(tab).click();
    await target(tab).and(tab.locator('[data-primary=true]')).waitFor();
  }
  async function hardReload() {
    const cdp = await context.newCDPSession(page);
    const loaded = page.waitForEvent('load');
    await cdp.send('Page.reload', { ignoreCache: true });
    await loaded;
    await cdp.detach();
    await target().waitFor();
  }
  const persisted = (tab = page) =>
    tab.evaluate(() =>
      Object.entries(sessionStorage)
        .filter(([key]) => key.startsWith('tenaoshi.draft.v1.') && !key.endsWith('.tab'))
        .map(([, value]) => JSON.parse(value)),
    );
  async function compose(value) {
    await getTab('Annotations').click();
    await getButton('Annotate layer').click();
    await annotation.fill(value);
  }
  async function stageWidth(value) {
    await getTab('Properties').click();
    await page.getByLabel('Writeback mode').selectOption('staged');
    await width.and(page.locator(':enabled')).waitFor();
    await width.fill(value);
    await width.press('Enter');
    await getButton('Review changes').waitFor();
  }

  await page.goto(origin);
  await pickTarget();
  await stageWidth('140');
  await height.fill('51');
  await getButton('Zoom in').click();
  const zoom = await page.getByLabel('Zoom', { exact: true }).innerText();
  await compose(note);
  await unchanged();

  // An independent tab and an opener-cloned tab each start without this work.
  const independent = await context.newPage();
  await independent.goto(origin);
  await target(independent).waitFor();
  assert.equal(await getButton('Review recovered draft', independent).count(), 0);
  assert.notEqual(await independent.getByLabel('Zoom', { exact: true }).innerText(), zoom);
  await independent.close();
  const opened = page.waitForEvent('popup');
  await page.evaluate(() => {
    window.open(location.href, '_blank');
  });
  const clone = await opened;
  await target(clone).waitFor();
  assert.equal(await getButton('Review recovered draft', clone).count(), 0);
  assert.notEqual(await clone.getByLabel('Zoom', { exact: true }).innerText(), zoom);
  await clone.close();

  await hardReload();
  await reviewDraft.click();
  await recovery.getByText(note, { exact: true }).waitFor();
  await recovery.getByText(/height · 51/).waitFor();
  await recovery.locator('pre').filter({ hasText: '140px' }).waitFor();
  await unchanged();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.waitFor({ state: 'hidden' });
  await target().and(page.locator('[data-primary=true]')).waitFor();
  assert.equal(await page.getByLabel('Zoom', { exact: true }).innerText(), zoom);
  assert.equal(await annotation.inputValue(), note);
  await unchanged();

  // Commit the annotation on the server, but lose the response and reload.
  let savedNote;
  const annotationEndpoint = '**/__tenaoshi/api/annotations';
  await page.route(annotationEndpoint, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const result = await route.fetch();
    savedNote = (await result.json()).annotation;
    await route.abort();
  });
  await getButton('Add annotation').click();
  await pollPreview(() => savedNote, Boolean);
  await page.unroute(annotationEndpoint);
  await hardReload();
  await reviewDraft.click();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.waitFor({ state: 'hidden' });
  await getTab('Annotations').click();
  await getButton('Annotation 1, Draft').waitFor();
  assert.equal(await annotation.count(), 0);
  await getTab('Properties').click();
  await height.and(page.locator(':enabled')).waitFor();
  assert.equal(await height.inputValue(), '51');
  await height.press('Escape');
  await unchanged();
  console.log(
    'PASS hard reload, source unchanged, selection, zoom, property, annotation and tab isolation',
  );

  // Lose the apply reply after the source write. The resulting digest identifies this draft as saved.
  await getButton('Review changes').click();
  await sourceReview.locator('pre').filter({ hasText: '140px' }).waitFor();
  const applied = css.replace('120px', '140px');
  loseApplyReply = true;
  await sourceReview.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await pollPreview(sheet, (text) => text === applied);
  await hardReload();
  loseApplyReply = false;
  await reviewDraft.click();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.waitFor({ state: 'hidden' });
  assert.equal(await getButton('Review changes').count(), 0);
  await unchanged(applied);

  await pickTarget();
  await stageWidth('160');
  const external = applied.replace('140px', '150px');
  await writeFile(join(project, 'app.css'), external);
  await hardReload();
  await reviewDraft.click();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.getByRole('alert').filter({ hasText: 'app.css' }).waitFor();
  assert.equal(await getButton('Review changes').count(), 0);
  await recovery.getByRole('button', { name: 'Discard', exact: true }).click();
  await hardReload();
  assert.equal(await reviewDraft.count(), 0);
  await unchanged(external);
  console.log('PASS lost apply reply and stale source conflict');

  await pickTarget();
  const preview = page.frameLocator('iframe[title="App preview"]');
  await getButton('Preview').click();
  const applicationInput = preview.getByRole('textbox', { name: 'App secret' });
  await applicationInput.fill('must-stay-in-preview');
  await pickTarget();
  await compose('Authorization: Bearer fake-credential-1234');
  let draft = JSON.stringify(await persisted());
  const editorToken = await page
    .locator('#editor-config')
    .evaluate((node) => JSON.parse(node.textContent).token);
  assert.ok(editorToken);
  assert.ok(!draft.includes(editorToken));
  assert.doesNotMatch(draft, /must-stay-in-preview|fake-credential-1234/);
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === sessionStorage && key.startsWith('tenaoshi.draft.v1.') && !key.endsWith('.tab'))
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      return set.call(this, key, value);
    };
  });
  await annotation.fill('Keep this in the open editor.');
  await page.getByRole('alert').filter({ hasText: 'Could not store drafts in this tab' }).waitFor();
  assert.equal(await annotation.inputValue(), 'Keep this in the open editor.');
  await unchanged(external);
  console.log(
    'PASS credential and app input exclusion, quota notification and live draft preserved',
  );

  // The same tab and origin now serve a different project.
  await hardReload();
  await pickTarget();
  await compose('First project only');
  draft = JSON.stringify(await persisted());
  assert.match(draft, /First project only/);
  await editor.stop();
  await app.close();
  await launch(other, port);
  await page.reload();
  await target().waitFor();
  assert.equal(await reviewDraft.count(), 0);
  await getTab('Annotations').click();
  assert.equal(await annotation.count(), 0);
  assert.equal(await readFile(join(other, 'app.css'), 'utf8'), css);
  console.log('PASS same-origin project isolation');

  await pickTarget();
  await compose('An expired draft');
  await page.addInitScript(() => {
    if (window !== window.top) return;
    for (const [key, value] of Object.entries(sessionStorage)) {
      if (!key.startsWith('tenaoshi.draft.v1.') || key.endsWith('.tab')) continue;
      const entry = JSON.parse(value);
      entry.savedAt -= 8 * 86400_000;
      if (entry.draft) entry.draft.savedAt = entry.savedAt;
      sessionStorage.setItem(key, JSON.stringify(entry));
    }
  });
  await hardReload();
  assert.equal(await reviewDraft.count(), 0);
  assert.doesNotMatch(JSON.stringify(await persisted()), /An expired draft|First project only/);
  console.log('PASS expired drafts removed');
} finally {
  await browser?.close();
  await editor?.stop();
  await app?.close();
  if (stateDir === undefined) delete process.env.TENAOSHI_ANNOTATION_STATE_DIR;
  else process.env.TENAOSHI_ANNOTATION_STATE_DIR = stateDir;
  await rm(fixture, { recursive: true, force: true });
}
