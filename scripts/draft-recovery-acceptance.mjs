import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';
import { chooseMenuItem } from './acceptance-menus.mjs';

const fixture = await mkdtemp(fileURLToPath(new URL('../.draft-fixture-', import.meta.url)));
const original = `import React from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
import moduleStyles from './draft.module.css';
// Share each button source across instances without making the button itself
// a protected list expression. The test needs editable, unsaved CSS fields.
function ModuleTwin({ name }) {
  return <button className={moduleStyles.target}>{name}</button>;
}
function Twin({ name, differentRules }) {
  return <button className={differentRules && name === 'Second twin' ? 'alternate' : 'target'}>{name}</button>;
}
function ModuleTargets() {
  return <main>
    {['First module twin', 'Second module twin'].map(name => (
      <ModuleTwin key={name} name={name} />
    ))}
    <span id="alternate-module-class" className={moduleStyles.alternate} hidden />
  </main>;
}
function TwinTargets({ differentRules }) {
  return <main>
    {['First twin', 'Second twin'].map(name => (
      <Twin key={name} name={name} differentRules={differentRules} />
    ))}
  </main>;
}
createRoot(document.getElementById('root')).render(
  location.pathname.endsWith('/module-twins') ? <ModuleTargets /> :
  ['twins', 'mixed-twins'].includes(location.pathname.split('/').at(-1)) ? <TwinTargets differentRules={location.pathname.endsWith('/mixed-twins')} /> : <main>
    {!(location.pathname.endsWith('/second') && localStorage.getItem('draft-fixture-hide-target')) && (
      <button className={location.pathname.endsWith('/alternate') ? 'alternate' : 'target'}>Draft target</button>
    )}<input aria-label="App secret" />
    <span>{location.pathname.split('/').filter(Boolean).at(-1) === 'second' ? 'Second page marker' : 'First page marker'}</span>
    {location.pathname.endsWith('/alternate') && <span>Alternate page marker</span>}
    <div contentEditable suppressContentEditableWarning role="textbox" aria-label="Editable app content">Live text</div>
  </main>,
);
`;
const css = '.target { width: 120px; height: 48px; }\n.alternate { width: 210px; height: 48px; }\n';
const note = 'Give this button more space.';
const project = join(fixture, 'app');
const other = join(fixture, 'other');
const stateDir = process.env.TENAOSHI_ANNOTATION_STATE_DIR;
process.env.TENAOSHI_ANNOTATION_STATE_DIR = join(fixture, 'annotation-state');
let app, editor, browser;

async function launch(root, port = 0, staticHtml) {
  await mkdir(root);
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  await writeFile(
    join(root, 'index.html'),
    staticHtml ?? '<div id="root"></div><script type="module" src="/App.tsx"></script>',
  );
  await writeFile(join(root, 'App.tsx'), original);
  await writeFile(join(root, 'app.css'), css);
  await writeFile(join(root, 'draft.module.css'), css);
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
  let navigationWrites;
  let navigationRuleReads;
  await context.routeWebSocket(
    (url) => url.port === String(port) && url.pathname === '/',
    (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((data) => {
        const message = JSON.parse(data);
        if (message.type === 'edit' || message.type === 'batch-edit')
          navigationWrites?.push(message.type);
        if (message.type === 'inspect-css-rule')
          navigationRuleReads?.set(message.requestId, { selector: message.selector });
        if (loseApplyReply && message.type === 'batch-edit') transaction = message.transactionId;
        server.send(data);
      });
      server.onMessage((data) => {
        const message = JSON.parse(data);
        const rule = navigationRuleReads?.get(message.requestId);
        if (rule && message.type === 'inspector-style-source') {
          rule.width = message.styles?.declarations?.width;
          rule.error = message.code ?? (message.error ? 'source read failed' : undefined);
        }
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
  async function simulateQuota(tab) {
    await tab.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (
          this === sessionStorage &&
          key.startsWith('tenaoshi.draft.v1.') &&
          !key.endsWith('.tab')
        )
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        return set.call(this, key, value);
      };
    });
  }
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
  const mode = page.getByLabel('Writeback mode');
  await mode.selectOption('staged');
  await width.and(page.locator(':enabled')).waitFor();
  await width.fill('135');
  await mode.selectOption('instant');
  await width.press('Escape');
  await hardReload();
  await reviewDraft.click();
  assert.doesNotMatch(await recovery.innerText(), /width · 135/);
  await recovery.getByRole('button', { name: 'Discard', exact: true }).click();

  await pickTarget();
  await width.and(page.locator(':enabled')).waitFor();
  await width.fill('136');
  await height.fill('83');
  await hardReload();
  await pickTarget();
  await mode.selectOption('staged');
  await width.and(page.locator(':enabled')).waitFor();
  await width.fill('179');
  await reviewDraft.click();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.getByText(/Current input 179 · Saved input 136/).waitFor();
  await recovery
    .getByRole('button', { name: 'Keep current inputs and restore matching items' })
    .click();
  await recovery.waitFor({ state: 'hidden' });
  assert.equal(await mode.inputValue(), 'staged');
  assert.equal(await width.inputValue(), '179');
  await width.press('Enter');
  await getButton('Review changes').click();
  await sourceReview.locator('pre').filter({ hasText: '179px' }).waitFor();
  await unchanged();
  await sourceReview.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await sourceReview.waitFor({ state: 'hidden' });
  await reviewDraft.click();
  await recovery.getByText(/height · 83/).waitFor();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.waitFor({ state: 'hidden' });
  assert.equal(await mode.inputValue(), 'instant');
  assert.equal(
    await pollPreview(
      () => height.inputValue(),
      (value) => value === '83',
    ),
    '83',
  );
  await height.press('Escape');
  console.log('PASS keeping the current input preserves Staged mode and defers Instant input');

  await pickTarget();
  await mode.selectOption('staged');
  await width.and(page.locator(':enabled')).waitFor();
  await width.fill('135');
  await hardReload();
  await pickTarget();
  await width.and(page.locator(':enabled')).waitFor();
  await width.fill('180');
  await reviewDraft.click();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.getByText(/Current input 180 · Saved input 135/).waitFor();
  await recovery.getByRole('button', { name: 'Close', exact: true }).click();
  assert.equal(await width.inputValue(), '180');
  const bothInputs = JSON.stringify(await persisted());
  assert.match(bothInputs, /"mode":"staged","value":"135"/);
  assert.match(bothInputs, /"mode":"instant","value":"180"/);

  await hardReload();
  await reviewDraft.click();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.waitFor({ state: 'hidden' });
  await pollPreview(
    () => width.inputValue(),
    (value) => value === '135',
  );
  await reviewDraft.click();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.getByText(/Current input 135 · Saved input 180/).waitFor();
  await recovery
    .getByRole('button', { name: 'Keep current inputs and restore matching items' })
    .click();
  await recovery.waitFor({ state: 'hidden' });
  assert.equal(await mode.inputValue(), 'staged');
  assert.equal(await width.inputValue(), '135');
  await width.press('Escape');
  await width.fill('140');
  assert.match(
    JSON.stringify(await persisted()),
    /"property":"width","mode":"staged","value":"140"/,
  );
  await hardReload();
  await pickTarget();
  await width.and(page.locator(':enabled')).waitFor();
  await width.fill('181');
  await height.fill('70');
  await reviewDraft.click();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.getByText(/Current input 181 · Saved input 140/).waitFor();
  await recovery.getByRole('button', { name: 'Replace current inputs with saved values' }).click();
  const blocked = recovery.getByRole('status').filter({ hasText: 'switch writeback modes' });
  await blocked.getByText(/height · Current input 70/).waitFor();
  assert.doesNotMatch(await blocked.innerText(), /Current input 181/);
  const blockedInputs = JSON.stringify(await persisted());
  for (const value of ['140', '181', '70']) assert.ok(blockedInputs.includes(`"value":"${value}"`));
  await unchanged();
  await recovery.getByRole('button', { name: 'Close', exact: true }).click();
  assert.equal(await width.inputValue(), '181');
  assert.equal(await height.inputValue(), '70');
  await height.press('Escape');
  await reviewDraft.click();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.getByText(/Current input 181 · Saved input 140/).waitFor();
  await recovery.getByRole('button', { name: 'Replace current inputs with saved values' }).click();
  await recovery.waitFor({ state: 'hidden' });
  await width.and(page.locator(':enabled')).waitFor();
  assert.equal(await mode.inputValue(), 'staged');
  await pollPreview(
    () => width.inputValue(),
    (value) => value === '140',
  );
  assert.doesNotMatch(JSON.stringify(await persisted()), /"value":"181"/);
  await mode.selectOption('instant');
  assert.equal(await width.inputValue(), '120px');
  await width.press('Enter');
  await unchanged();
  await mode.selectOption('staged');
  assert.equal(
    await pollPreview(
      () => width.inputValue(),
      (value) => value === '140',
    ),
    '140',
  );
  await width.press('Enter');
  await getButton('Review changes').waitFor();
  await unchanged();
  console.log(
    'PASS a blocked replacement identifies the input to apply or discard before retrying',
  );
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

  const appFrame = await (
    await page.locator('iframe[title="App preview"]').elementHandle()
  ).contentFrame();
  const appReloaded = page.waitForEvent('framenavigated', (frame) => frame === appFrame);
  await appFrame.evaluate(() => setTimeout(() => location.reload(), 0));
  await appReloaded;
  await target().and(page.locator('[data-primary=true]')).waitFor();
  await unchanged();

  // Lose the apply reply after the source write. The resulting digest identifies this draft as saved.
  await getButton('Review changes').click();
  await sourceReview.locator('pre').filter({ hasText: '140px' }).waitFor();
  console.log('PASS a restored Staged draft survives another iframe reload');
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
  await compose('Server saved this text');
  savedNote = undefined;
  await page.route(annotationEndpoint, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const result = await route.fetch();
    savedNote = (await result.json()).annotation;
    await route.abort();
  });
  await getButton('Add annotation').click();
  await pollPreview(() => savedNote, Boolean);
  await page.unroute(annotationEndpoint);
  await annotation.fill('Revised after losing the save response');
  await getButton('Add annotation').click();
  await page
    .getByRole('tabpanel', { name: 'Annotations' })
    .getByText('This annotation was already saved with different text.')
    .waitFor();
  assert.equal(await annotation.inputValue(), 'Revised after losing the save response');
  await hardReload();
  await reviewDraft.click();
  await recovery.getByText('Revised after losing the save response').waitFor();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.getByRole('alert').filter({ hasText: 'App.tsx' }).waitFor();
  assert.match(JSON.stringify(await persisted()), /Revised after losing the save response/);
  await recovery.getByRole('button', { name: 'Discard', exact: true }).click();
  console.log('PASS retry and recovery preserve annotation text when the saved text differs');

  await pickTarget();
  const preview = page.frameLocator('iframe[title="App preview"]');
  await getButton('Preview').click();
  const applicationInput = preview.getByRole('textbox', { name: 'App secret' });
  await applicationInput.fill('must-stay-in-preview');
  await preview.getByRole('textbox', { name: 'Editable app content' }).fill('must-stay-editable');
  await page
    .locator('.layer-select')
    .filter({ hasText: /Live text|must-stay-editable/ })
    .last()
    .click();
  await getTab('Properties').click();
  const text = page.getByRole('textbox', { name: 'Text content', exact: true });
  await mode.selectOption('staged');
  await text.fill('must-stay-editable!');
  assert.doesNotMatch(JSON.stringify(await persisted()), /must-stay-editable/);
  await getButton('Apply text').click();
  await getButton('Review changes').click();
  await sourceReview.locator('pre').filter({ hasText: 'must-stay-editable!' }).waitFor();
  assert.doesNotMatch(JSON.stringify(await persisted()), /must-stay-editable/);
  await sourceReview.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await sourceReview.waitFor({ state: 'hidden' });
  await pickTarget();
  await compose('Authorization: Bearer fake-credential-1234');
  let draft = JSON.stringify(await persisted());
  const editorToken = await page
    .locator('#editor-config')
    .evaluate((node) => JSON.parse(node.textContent).token);
  assert.ok(editorToken);
  assert.ok(!draft.includes(editorToken));
  assert.doesNotMatch(draft, /must-stay-in-preview|fake-credential-1234/);
  for (const value of ['{"password":"do-not-retain"}', 'Authorization: Basic ZmFrZTpwdw==']) {
    await annotation.fill(value);
    assert.doesNotMatch(JSON.stringify(await persisted()), /do-not-retain|ZmFrZTpwdw==/);
  }
  await simulateQuota(page);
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

  const routes = await context.newPage();
  routes.setDefaultTimeout(12000);
  await routes.goto(origin);
  await pickTarget(routes);
  const routeWidth = routes.getByRole('textbox', { name: 'Width', exact: true });
  const routeHeight = routes.getByRole('textbox', { name: 'Height', exact: true });
  const routePreview = routes.frameLocator('iframe[title="App preview"]');
  const routeReview = getButton('Review recovered draft', routes);
  const routeDialog = routes.getByRole('dialog', { name: 'Review recovered draft' });
  await routeWidth.and(routes.locator(':enabled')).waitFor();
  await routeWidth.fill('175');
  await routePreview.locator('body').evaluate(() => window.location.assign('/second'));
  await routePreview.getByText('Second page marker').waitFor();
  await pickTarget(routes);
  await routeHeight.and(routes.locator(':enabled')).waitFor();
  await routeHeight.fill('79');
  const savedAcrossPages = (await persisted(routes)).flatMap((entry) => entry.draft?.fields ?? []);
  assert.deepEqual(
    savedAcrossPages.map(({ target, property, value }) => [target.path, property, value]),
    [
      ['/', 'width', '175'],
      ['/second', 'height', '79'],
    ],
  );
  const originalDigest = createHash('sha256').update(original).digest('hex');
  assert.ok(savedAcrossPages.every((field) => field.target.digest === originalDigest));
  await routes.reload();
  await routeReview.click();
  await routeDialog.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await routeDialog.waitFor({ state: 'hidden' }).catch(async (error) => {
    const previewPath = await routePreview.locator('html').evaluate(() => location.pathname);
    const layers = await routes.locator('.layer-select').allInnerTexts();
    const markers = await routePreview.getByText(/page marker/).allInnerTexts();
    throw new Error(
      `Preview ${previewPath} · ${markers} · Layers ${layers}\n${await routeDialog.innerText()}`,
      { cause: error },
    );
  });
  await routePreview.getByText('Second page marker').waitFor();
  assert.equal(
    await pollPreview(
      () => routeHeight.inputValue(),
      (value) => value === '79',
    ),
    '79',
  );
  await routeReview.click();
  await routeDialog.getByText(/width · 175/).waitFor();
  await routeDialog.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await routeDialog.waitFor({ state: 'hidden' });
  await routePreview.getByText('First page marker').waitFor();
  assert.equal(
    await pollPreview(
      () => routeWidth.inputValue(),
      (value) => value === '175',
    ),
    '175',
  );
  assert.match(
    JSON.stringify(await persisted(routes)),
    /"property":"height","mode":"instant","value":"79"/,
  );
  assert.equal(await readFile(join(other, 'app.css'), 'utf8'), css);
  await routePreview.locator('body').evaluate(() => window.location.assign('/second'));
  await routePreview.getByText('Second page marker').waitFor();
  await pickTarget(routes);
  await routeHeight.and(routes.locator(':enabled')).waitFor();
  await routeHeight.fill('90');
  const revisitedInputs = (await persisted(routes)).flatMap((entry) => entry.draft?.fields ?? []);
  assert.deepEqual(
    revisitedInputs.filter((field) => field.property === 'height').map(({ value }) => value),
    ['90'],
  );
  await routes.reload();
  await routeReview.click();
  await routeDialog.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await routeDialog.waitFor({ state: 'hidden' });
  await routePreview.getByText('Second page marker').waitFor();
  await routeHeight.and(routes.locator(':enabled')).waitFor();
  assert.equal(
    await pollPreview(
      () => routeHeight.inputValue(),
      (value) => value === '90',
    ),
    '90',
  );
  await routeHeight.press('Enter');
  const otherSheet = () => readFile(join(other, 'app.css'), 'utf8');
  assert.equal(
    await pollPreview(otherSheet, (value) => value.includes('height: 90px')),
    css.replace('48px', '90px'),
  );
  await writeFile(join(other, 'app.css'), css);
  await routes.close();
  console.log('PASS inputs from different pages are restored in their own pages');
  console.log('PASS the latest revisited input is saved after recovery');

  const missing = await context.newPage();
  missing.setDefaultTimeout(12000);
  await missing.goto(origin);
  const missingPreview = missing.frameLocator('iframe[title="App preview"]');
  const missingWidth = missing.getByRole('textbox', { name: 'Width', exact: true });
  const missingHeight = missing.getByRole('textbox', { name: 'Height', exact: true });
  const missingReview = getButton('Review recovered draft', missing);
  const missingDialog = missing.getByRole('dialog', { name: 'Review recovered draft' });
  await pickTarget(missing);
  await missingWidth.and(missing.locator(':enabled')).fill('173');
  await missingPreview.locator('body').evaluate(() => window.location.assign('/second'));
  await missingPreview.getByText('Second page marker').waitFor();
  await pickTarget(missing);
  await missingHeight.and(missing.locator(':enabled')).fill('81');
  await missingPreview.locator('body').evaluate(() => {
    localStorage.setItem('draft-fixture-hide-target', 'true');
    window.location.assign('/');
  });
  await missingPreview.getByText('First page marker').waitFor();
  await missing.reload();
  await missingReview.click();
  await missingDialog.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await missingDialog.waitFor({ state: 'hidden' });
  await missingPreview.getByText('First page marker').waitFor();
  await missingWidth.and(missing.locator(':enabled')).waitFor();
  assert.equal(
    await pollPreview(
      () => missingWidth.inputValue(),
      (value) => value === '173',
    ),
    '173',
  );
  await missingReview.click();
  await missingDialog.getByText(/height · 81/).waitFor();
  assert.doesNotMatch(await missingDialog.innerText(), /width · 173/);
  assert.equal(await otherSheet(), css);
  await missingPreview
    .locator('body')
    .evaluate(() => localStorage.removeItem('draft-fixture-hide-target'));
  await missing.close();
  console.log('PASS an unavailable layer stays pending while the other page is restored');

  const twins = await context.newPage();
  await twins.goto(origin);
  const twinPreview = twins.frameLocator('iframe[title="App preview"]');
  const twinWidth = twins.getByRole('textbox', { name: 'Width', exact: true });
  await twinPreview.locator('body').evaluate(() => window.location.assign('/twins'));
  for (const [name, value] of [
    ['First twin', '160'],
    ['Second twin', '175'],
  ]) {
    await twins.locator('.layer-select').filter({ hasText: name }).last().click();
    await twinWidth.and(twins.locator(':enabled')).fill(value);
  }
  await twinPreview
    .getByRole('button', { name: 'Second twin', exact: true })
    .evaluate((node) => node.remove());
  await twins
    .locator('.layer-select')
    .filter({ hasText: 'Second twin' })
    .last()
    .waitFor({ state: 'hidden' });
  await twins.locator('.layer-select').filter({ hasText: 'First twin' }).last().click();
  await twinWidth.and(twins.locator(':enabled')).waitFor();
  assert.equal(
    await pollPreview(
      () => twinWidth.inputValue(),
      (value) => value === '160',
    ),
    '160',
  );
  const twinInputs = (await persisted(twins)).flatMap((entry) => entry.draft?.fields ?? []);
  assert.deepEqual(
    twinInputs.map((field) => field.value),
    ['160', '175'],
  );
  assert.equal(new Set(twinInputs.map((field) => field.target.source)).size, 1);
  assert.equal(new Set(twinInputs.map((field) => field.target.instanceId)).size, 2);
  await twins.reload();
  await getButton('Review recovered draft', twins).click();
  const twinDialog = twins.getByRole('dialog', { name: 'Review recovered draft' });
  for (const value of ['160', '175'])
    await twinDialog.getByText(new RegExp(`width · ${value}`)).waitFor();
  await twinDialog.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await twinDialog
    .getByRole('status')
    .filter({ hasText: 'the original layer could not be identified' })
    .waitFor();
  for (const value of ['160', '175'])
    await twinDialog.getByText(new RegExp(`width · ${value}`)).waitFor();
  assert.equal(await otherSheet(), css);
  const firstLayer = twinDialog.getByRole('combobox', { name: 'Layer for width 160', exact: true });
  const secondLayer = twinDialog.getByRole('combobox', {
    name: 'Layer for width 175',
    exact: true,
  });
  assert.equal(await firstLayer.inputValue(), '');
  assert.equal(await secondLayer.inputValue(), '');
  const firstId = await firstLayer
    .getByRole('option', { name: /First twin/ })
    .getAttribute('value');
  await firstLayer.selectOption(firstId);
  assert.ok(await secondLayer.getByRole('option', { name: /First twin/ }).isDisabled());
  await secondLayer.selectOption(
    await secondLayer.getByRole('option', { name: /Second twin/ }).getAttribute('value'),
  );
  assert.equal(await firstLayer.inputValue(), firstId);
  assert.ok(await firstLayer.getByRole('option', { name: /Second twin/ }).isDisabled());
  await twinDialog.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await twinDialog.waitFor({ state: 'hidden' });
  for (const [name, value] of [
    ['First twin', '160'],
    ['Second twin', '175'],
  ]) {
    await twins.locator('.layer-select').filter({ hasText: name }).last().click();
    const field = twinWidth.and(twins.locator(':enabled'));
    await field.waitFor();
    assert.equal(
      await pollPreview(
        () => field.inputValue(),
        (observed) => observed === value,
      ),
      value,
    );
  }
  assert.equal(await getButton('Review recovered draft', twins).count(), 0);
  assert.equal(await otherSheet(), css);
  await twins.close();
  console.log('PASS inputs for JSX siblings remain separate after one disappears');

  async function observeDraftRules(tab) {
    await tab.addInitScript(() => {
      window.addEventListener(
        'message',
        (event) => {
          if (
            !window.withheldDraftRules ||
            event.data?.type !== 'tenaoshi:inspector-rules-result' ||
            !Array.isArray(event.data.rules)
          )
            return;
          window.withheldDraftRules += 1;
          event.data.rules = [];
        },
        true,
      );
    });
  }
  const mixed = await context.newPage();
  await observeDraftRules(mixed);
  await mixed.goto(origin);
  const mixedPreview = mixed.frameLocator('iframe[title="App preview"]');
  const mixedWidth = mixed
    .getByRole('textbox', { name: 'Width', exact: true })
    .and(mixed.locator(':enabled'));
  const mixedLayer = (name) => mixed.locator('.layer-select').filter({ hasText: name }).last();
  await mixedPreview.locator('body').evaluate(() => window.location.assign('/mixed-twins'));
  await mixedLayer('First twin').click();
  await mixedWidth.fill('160');
  await mixedLayer('Second twin').click();
  await mixedWidth.waitFor();
  assert.equal(
    await pollPreview(
      () => mixedWidth.inputValue(),
      (value) => value === '210px',
    ),
    '210px',
  );
  await mixed.reload();
  await getButton('Review recovered draft', mixed).click();
  const mixedDialog = mixed.getByRole('dialog', { name: 'Review recovered draft' });
  const restoreMixed = mixedDialog.getByRole('button', { name: 'Restore draft', exact: true });
  await restoreMixed.click();
  const mixedChoice = mixedDialog.getByRole('combobox', {
    name: 'Layer for width 160',
    exact: true,
  });
  const selectMixed = async (label) =>
    mixedChoice.selectOption(
      await mixedChoice.getByRole('option', { name: label }).getAttribute('value'),
    );
  const blockedDestination = mixedDialog
    .getByRole('alert')
    .filter({ hasText: 'The saved write destination could not be verified' });
  await selectMixed(/Second twin/);
  await restoreMixed.click();
  await blockedDestination.waitFor();
  assert.match(JSON.stringify(await persisted(mixed)), /"value":"160"/);
  assert.equal(await otherSheet(), css);
  await mixed.evaluate(() => {
    window.withheldDraftRules = 1;
  });
  await selectMixed(/First twin/);
  await restoreMixed.click();
  await mixed.waitForFunction(() => window.withheldDraftRules > 1);
  await mixedChoice.and(mixed.locator(':enabled')).waitFor();
  await blockedDestination.waitFor();
  assert.match(JSON.stringify(await persisted(mixed)), /"value":"160"/);
  await mixed.evaluate(() => {
    window.withheldDraftRules = 0;
  });
  await restoreMixed.click();
  await mixedDialog.waitFor({ state: 'hidden' });
  await mixedLayer('First twin').click();
  assert.equal(
    await pollPreview(
      () => mixedWidth.inputValue(),
      (value) => value === '160',
    ),
    '160',
  );
  await mixedLayer('Second twin').click();
  assert.equal(
    await pollPreview(
      () => mixedWidth.inputValue(),
      (value) => value === '210px',
    ),
    '210px',
  );
  assert.equal(await otherSheet(), css);
  await mixed.close();
  console.log('PASS manual recovery keeps mismatched and unverifiable CSS destinations pending');

  const modules = await context.newPage();
  await observeDraftRules(modules);
  await modules.goto(origin);
  const modulePreview = modules.frameLocator('iframe[title="App preview"]');
  const moduleWidth = modules
    .getByRole('textbox', { name: 'Width', exact: true })
    .and(modules.locator(':enabled'));
  const moduleLayer = (label) => modules.locator('.layer-select').filter({ hasText: label }).last();
  await modulePreview.locator('body').evaluate(() => window.location.assign('/module-twins'));
  await moduleLayer('First module twin').click();
  await moduleWidth.fill('160');
  const moduleInput = (await persisted(modules))
    .flatMap((entry) => entry.draft?.fields ?? [])
    .find(({ value }) => value === '160');
  assert.ok(moduleInput?.revisions.some(({ file }) => file.endsWith('draft.module.css')));
  await modules.reload();
  await getButton('Review recovered draft', modules).click();
  const moduleDialog = modules.getByRole('dialog', { name: 'Review recovered draft' });
  const restoreModule = moduleDialog.getByRole('button', { name: 'Restore draft', exact: true });
  await restoreModule.click();
  const moduleChoice = moduleDialog.getByRole('combobox', {
    name: 'Layer for width 160',
    exact: true,
  });
  const selectModule = async (name) =>
    moduleChoice.selectOption(
      await moduleChoice.getByRole('option', { name }).getAttribute('value'),
    );
  const moduleBlocked = moduleDialog
    .getByRole('alert')
    .filter({ hasText: 'The saved write destination could not be verified' });
  const alternateModule = modulePreview.getByRole('button', {
    name: 'Second module twin',
    exact: true,
  });
  await alternateModule.evaluate((button) => {
    button.className = document.getElementById('alternate-module-class').className;
  });
  assert.equal(await alternateModule.evaluate((button) => getComputedStyle(button).width), '210px');
  await selectModule(/Second module twin/);
  await restoreModule.click();
  await moduleBlocked.waitFor();
  assert.match(JSON.stringify(await persisted(modules)), /"value":"160"/);
  await modules.evaluate(() => {
    window.withheldDraftRules = 1;
  });
  await selectModule(/First module twin/);
  await restoreModule.click();
  await modules.waitForFunction(() => window.withheldDraftRules > 1);
  await moduleChoice.and(modules.locator(':enabled')).waitFor();
  await moduleBlocked.waitFor();
  assert.match(JSON.stringify(await persisted(modules)), /"value":"160"/);
  await modules.evaluate(() => {
    window.withheldDraftRules = 0;
  });
  await restoreModule.click();
  await moduleDialog.waitFor({ state: 'hidden' });
  await moduleLayer('First module twin').click();
  assert.equal(
    await pollPreview(
      () => moduleWidth.inputValue(),
      (value) => value === '160',
    ),
    '160',
  );
  assert.equal(await alternateModule.evaluate((button) => getComputedStyle(button).width), '210px');
  assert.equal(await readFile(join(other, 'draft.module.css'), 'utf8'), css);
  assert.equal(await otherSheet(), css);
  await modules.close();
  console.log(
    'PASS manual recovery checks the matched CSS Modules rule and preserves pending inputs',
  );

  const destinations = await context.newPage();
  await destinations.addInitScript(() => {
    if (window !== window.top) return;
    window.draftPreviewTrace = [];
    window.addEventListener('message', ({ data }) => {
      if (data?.type === 'tenaoshi:element-selected') {
        window.draftPreviewTrace.push({
          selected: data.textContent,
          width: data.computedStyles?.width,
          sizing: data.sizing?.width,
        });
      } else if (data?.type === 'tenaoshi:inspector-rules-result' && Array.isArray(data.rules)) {
        window.draftPreviewTrace.push({
          selectors: data.rules.map(({ selector }) => selector),
          incomplete: data.cascadeIncomplete,
        });
      }
      if (window.draftPreviewTrace.length > 12) window.draftPreviewTrace.shift();
    });
  });
  await destinations.goto(origin);
  await pickTarget(destinations);
  const destinationWidth = destinations.getByRole('textbox', { name: 'Width', exact: true });
  const destinationPreview = destinations.frameLocator('iframe[title="App preview"]');
  await destinationWidth.and(destinations.locator(':enabled')).fill('175');
  navigationRuleReads = new Map();
  await destinationPreview.locator('body').evaluate(() => window.location.assign('/alternate'));
  await destinationPreview.getByText('Alternate page marker').waitFor();
  await target(destinations).and(destinations.locator('[data-primary=true]')).waitFor();
  const readyWidth = destinationWidth.and(destinations.locator(':enabled'));
  await readyWidth.waitFor();
  const initialWidth = await readyWidth.inputValue();
  navigationWrites = [];
  await readyWidth.press('Enter');
  const resolvedWidth = await pollPreview(
    () => readyWidth.inputValue(),
    (value) => value === '210px',
  );
  const previewWidth = await destinationPreview
    .getByRole('button', { name: 'Draft target', exact: true })
    .evaluate((button) => ({ className: button.className, width: getComputedStyle(button).width }));
  const diagnostic = JSON.stringify({
    initialWidth,
    resolvedWidth,
    preview: previewWidth,
    writes: navigationWrites,
    sourceReads: [...navigationRuleReads.values()],
    previewTrace: await destinations.evaluate(() => window.draftPreviewTrace),
  });
  assert.notEqual(initialWidth, '175', diagnostic);
  assert.deepEqual(previewWidth, { className: 'alternate', width: '210px' }, diagnostic);
  assert.equal(resolvedWidth, '210px', diagnostic);
  assert.equal(await otherSheet(), css);
  const destinationInputs = (await persisted(destinations)).flatMap(
    (entry) => entry.draft?.fields ?? [],
  );
  assert.deepEqual(
    destinationInputs.map(({ target, value }) => [target.path, value]),
    [['/', '175']],
  );
  assert.deepEqual(navigationWrites, [], diagnostic);
  navigationWrites = undefined;
  navigationRuleReads = undefined;
  await destinations.close();
  console.log('PASS Enter after navigation does not save a different page’s unfinished input');

  const guided = await context.newPage();
  await guided.goto(origin);
  const guide = guided.locator('.first-edit-guide');
  const guidedWidth = guided
    .getByRole('textbox', { name: 'Width', exact: true })
    .and(guided.locator(':enabled'));
  const guidedReview = getButton('Review recovered draft', guided);
  const guidedRecovery = guided.getByRole('dialog', { name: 'Review recovered draft' });
  const guidedRestore = getButton('Restore draft', guided);
  await chooseMenuItem(guided, /^What's New/);
  await getButton('Help', guided).click();
  await getButton('Start first edit guide', guided).click();
  await pickTarget(guided);
  await guidedWidth.fill('161');
  await guidedWidth.press('Enter');
  await guide.getByRole('button', { name: 'Check save destination', exact: true }).waitFor();
  assert.equal(await otherSheet(), css);
  for (let reload = 0; reload < 2; reload++) {
    await guided.reload();
    await guide.getByRole('button', { name: 'Skip guide', exact: true }).waitFor();
    await guidedReview.click();
    await guidedRecovery.locator('pre').filter({ hasText: '161px' }).waitFor();
    await guidedRecovery
      .getByRole('status')
      .filter({ hasText: 'Skip the first edit guide before restoring Staged inputs.' })
      .waitFor();
    assert.ok(await guidedRestore.isDisabled());
    assert.equal(await otherSheet(), css);
    await guidedRecovery.getByRole('button', { name: 'Close', exact: true }).click();
  }
  await guide.getByRole('button', { name: 'Skip guide', exact: true }).click();
  await guidedReview.click();
  await guidedRestore.click();
  await guidedRecovery.waitFor({ state: 'hidden' });
  await getButton('Review changes', guided).click();
  const guidedSourceReview = guided.getByRole('dialog', { name: 'Source changes' });
  await guidedSourceReview.locator('pre').filter({ hasText: '161px' }).waitFor();
  assert.equal(await otherSheet(), css);
  await guided.close();
  console.log(
    'PASS staged recovery waits for the resumed guide and keeps its draft through reloads',
  );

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

  await page.close();
  await editor.stop();
  await app.close();
  const staticRoot = join(fixture, 'static');
  const html =
    '<!doctype html><html><head></head><body><button>Draft target</button></body></html>';
  await launch(staticRoot, 0, html);
  const staticPage = await context.newPage();
  await staticPage.goto('http://127.0.0.1:' + editor.server.address().port);
  const staticNotes = staticPage.getByRole('textbox', { name: /^Annotation/ });
  const staticReview = getButton('Review recovered draft', staticPage);
  const staticDialog = staticPage.getByRole('dialog', { name: 'Review recovered draft' });
  async function composeOnTemplate(value) {
    await pickTarget(staticPage);
    await staticPage.getByRole('tab', { name: 'Annotations', exact: true }).click();
    await getButton('Annotate layer', staticPage).click();
    await staticNotes.fill(value);
  }

  await composeOnTemplate('First template draft');
  await staticPage.reload();
  await composeOnTemplate('Second template draft');
  await staticPage.reload();
  await staticReview.click();
  await staticDialog.getByText('First template draft').waitFor();
  await staticDialog.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await staticDialog.waitFor({ state: 'hidden' });
  assert.equal(await staticNotes.inputValue(), 'First template draft');
  await getButton('Cancel', staticPage).click();
  assert.equal(await readFile(join(staticRoot, 'index.html'), 'utf8'), html);

  await composeOnTemplate('A new draft that will not fit');
  await simulateQuota(staticPage);
  await staticNotes.fill('A larger draft that will not fit');
  await staticPage
    .getByRole('alert')
    .filter({ hasText: 'Could not store drafts in this tab' })
    .waitFor();
  assert.equal(await staticNotes.inputValue(), 'A larger draft that will not fit');
  assert.match(JSON.stringify(await persisted(staticPage)), /Second template draft/);

  const changedHtml = html.replace('Draft target', 'Changed template');
  await writeFile(join(staticRoot, 'index.html'), changedHtml);
  await staticPage.reload();
  await staticReview.click();
  await staticDialog.getByText('Second template draft').waitFor();
  await staticDialog.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await staticDialog.getByRole('alert').filter({ hasText: 'index.html' }).waitFor();
  assert.equal(await staticNotes.count(), 0);
  assert.equal(await readFile(join(staticRoot, 'index.html'), 'utf8'), changedHtml);
  console.log(
    'PASS deferred drafts survive a second reload, and static HTML revisions are checked',
  );
} finally {
  await browser?.close();
  await editor?.stop();
  await app?.close();
  if (stateDir === undefined) delete process.env.TENAOSHI_ANNOTATION_STATE_DIR;
  else process.env.TENAOSHI_ANNOTATION_STATE_DIR = stateDir;
  await rm(fixture, { recursive: true, force: true });
}
