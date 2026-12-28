import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';
import { chooseMenuItem } from './acceptance-menus.mjs';

const root = await mkdtemp(fileURLToPath(new URL('../.watch-ast-fixture-', import.meta.url)));
const read = (file) => readFile(join(root, file), 'utf8');
const write = (file, code) => writeFile(join(root, file), code);
const jsx = `import React from 'react';
import {createRoot} from 'react-dom/client';
import './app.css'; import {Button} from '@/barrel';
const App = () => (
  <main>
    <button id="alpha" className="sample">Alpha</button>
    <button id="beta">Beta</button>
    <input aria-label="Preview input" />
    <button>First unkeyed</button>
    <button>Second unkeyed</button>
    {[0, 1].map((key) => <Button key={key} />)}
  </main>
);
createRoot(document.querySelector('#app')).render(<App />);`;
const css = '.sample {\n  width: 120px; height: 45px;\n}\n';
const buttonSource = `import React from 'react';
import styles from './Button.module.css';
import './loop'; import './tokens.css';
export function Button() {
  return <button className={styles.button}>Graph</button>;
}
export const later = (name) => import(/* @vite-ignore */ name);`;
const mcpToken = randomBytes(24).toString('hex');
process.env.TENAOSHI_MCP_TOKEN = mcpToken;
process.env.TENAOSHI_ANNOTATION_STATE_DIR = join(root, '.annotation-state');
let vite, editor, browser;
try {
  await write('App.tsx', jsx);
  await write('app.css', css);
  await write('Button.tsx', buttonSource);
  await write('Button.css', '.unused { color: red; }');
  await write('Button.module.css', '.button { padding: var(--space-md); }');
  await write('tokens.css', ':root { --space-md: 8px; }');
  await write('barrel.ts', "export {Button} from './Button';");
  await write('loop.ts', "import './Button';");
  await write('tsconfig.json', '{"compilerOptions":{"paths":{"@/*":["./*"]}}}');
  await write(
    'secondary.html',
    '<div id="app"></div><script type="module" src="/Second.tsx"></script>',
  );
  await write(
    'Second.tsx',
    `import React from 'react';
import {createRoot} from 'react-dom/client';
import {Button} from './Button';
import './Button.css';
import './app.css';
import './override.css';
createRoot(document.querySelector('#app')).render(<><Button /><Button /><button className="sample">Override</button></>);`,
  );
  await write('override.css', '.sample { width: 180px !important; }');
  await write('flat.html', '<link rel="stylesheet" href="/app.css"><p>No matching elements</p>');
  await write(
    'cascade-limit.html',
    '<link rel="stylesheet" href="/app.css">' +
      '<style>.sample { max-width: 100px; } #late { width: 180px !important; max-width: none; }</style>' +
      '<button class="sample">First eight</button>'.repeat(8) +
      '<button class="sample" id="late">Ninth</button>',
  );
  await write('index.html', '<div id="app"></div><script type="module" src="/App.tsx"></script>');
  vite = await createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    resolve: { alias: { '@': root } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await vite.listen();
  editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 1000 } });
  const dependencyQueries = [];
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string' || !payload.startsWith('{')) return;
      const message = JSON.parse(payload);
      if (message.type === 'watch-dependencies') dependencyQueries.push(message.query);
    });
  });
  const origin = 'http://127.0.0.1:' + editor.server.address().port;
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  page.setDefaultTimeout(12000);
  await page.goto(origin);
  const preview = page.frameLocator('iframe[title="App preview"]');
  const drawer = page.getByRole('complementary', { name: 'Watch AST' });
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
  const select = (name) => page.locator('.layer-select').filter({ hasText: name }).last().click();
  const view = (name) => button(name, drawer).click();
  const version = drawer.getByLabel('Source version');
  const position = (file, line, column) =>
    drawer
      .locator('.watch-location')
      .getByText(`${file}:${line}:${column}`, { exact: true })
      .waitFor();
  const line = (number, text) =>
    drawer
      .locator('.watch-source-lines > [data-target=true]')
      .filter({ has: page.getByText(String(number), { exact: true }) })
      .filter({ hasText: text })
      .waitFor();

  await preview.getByRole('button', { name: 'Alpha' }).waitFor();
  await select('Graph');
  await chooseMenuItem(page, 'Watch AST');
  await position('Button.tsx', 5, 10);
  assert.equal(dependencyQueries.length, 0);
  await view('Dependencies');
  const dependencies = drawer.getByRole('region', { name: 'Dependencies' });
  const expand = (name) => button('Expand ' + name, dependencies).click();
  const relationship = dependencies.getByLabel('Relationship');
  const direction = dependencies.getByLabel('Direction');
  await dependencies.getByText(/2 rendered instances/).waitFor();
  await dependencies.getByText('Dynamic reference · Unverified', { exact: true }).waitFor();
  assert.equal(dependencyQueries.filter((query) => query.id).length, 0);
  await expand('loop.ts');
  await dependencies.getByText('Import · Cycle', { exact: true }).waitFor();
  assert.equal(await button('Expand Button.tsx', dependencies).count(), 0);
  await button('Start', dependencies).click();
  await dependencies.getByLabel('Depth').selectOption('1');
  await dependencies.getByText('Depth limit reached.').waitFor();
  assert.equal(await button('Expand loop.ts', dependencies).count(), 0);
  await dependencies.getByLabel('Depth').selectOption('5');
  await relationship.selectOption('declaration');
  await expand('.button · padding');
  await relationship.selectOption('token');
  await dependencies.getByRole('link', { name: ':root · --space-md', exact: true }).waitFor();
  assert.match(
    await dependencies
      .getByRole('link', { name: ':root · --space-md', exact: true })
      .getAttribute('href'),
    /tokens\.css:1:9$/,
  );
  await button('Pin target', drawer).click();
  await expand(':root · --space-md');
  const dependencyPath = dependencies.getByRole('navigation', { name: 'Dependency path' });
  await button(':root · --space-md', dependencyPath).waitFor();
  await write('Button.module.css', '\n.button { padding: var(--space-lg); }');
  await button('Refresh dependencies', dependencies).click();
  await dependencies.getByText('Token · --space-lg · Unverified', { exact: true }).waitFor();
  assert.equal(await button(':root · --space-md', dependencyPath).count(), 0);
  await button('.button · padding', dependencyPath).waitFor();
  await write('Button.module.css', '.button { padding: var(--space-md); }');
  await dependencies.getByRole('link', { name: ':root · --space-md', exact: true }).waitFor();
  await direction.selectOption('dependents');
  await relationship.selectOption('');
  await dependencies.getByText('CSS declaration · .button', { exact: true }).waitFor();
  await button('Start', dependencies).click();
  await expand('barrel.ts');
  const appUses = dependencies.locator('li').filter({ hasText: 'JSX use' });
  await button('Expand App.tsx', appUses).click();
  await expand('index.html');
  await dependencies.getByRole('link', { name: '/', exact: true }).waitFor();
  await button('Start', dependencies).click();
  const secondUses = dependencies.locator('li').filter({ hasText: 'JSX use' });
  const secondUsages = button('Expand Second.tsx', secondUses);
  await secondUsages.nth(1).waitFor();
  assert.equal(await secondUsages.count(), 2);
  await secondUsages.first().click();
  await expand('secondary.html');
  await dependencies.getByRole('link', { name: '/secondary.html', exact: true }).waitFor();
  await button('Second.tsx', dependencyPath).click();
  await direction.selectOption('dependencies');
  await dependencies
    .locator('li')
    .filter({ hasText: 'Stylesheet' })
    .getByRole('link', { name: 'Button.css', exact: true })
    .waitFor();
  await button('Unpin target', drawer).click();
  await view('Source');
  await button('Close', drawer).click();

  await select('Alpha');
  const input = preview.getByRole('textbox', { name: 'Preview input' });
  await input.press('d');
  assert.equal(await input.inputValue(), 'd');
  assert.equal(await drawer.isVisible(), false);
  await input.evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'd',
        bubbles: true,
        isComposing: true,
      }),
    ),
  );
  assert.equal(await drawer.isVisible(), false);
  await preview.getByRole('button', { name: 'Alpha' }).press('d');
  await position('App.tsx', 6, 5);
  await line(6, '>Alpha</button>');
  assert.match(
    await drawer.getByRole('link', { name: 'Open in VS Code' }).getAttribute('href'),
    /^vscode:\/\/file\/.+\/App\.tsx:6:5$/,
  );
  await button('Copy position', drawer).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'App.tsx:6:5');
  await view('AST');
  await drawer.getByText('JSXText · Alpha', { exact: true }).waitFor();
  await button('Pin target', drawer).click();
  await select('Beta');
  await drawer.getByText('JSXText · Alpha', { exact: true }).waitFor();
  await write('App.tsx', '// Added externally\n' + jsx);
  await position('App.tsx', 7, 5);
  await preview.locator('html').evaluate((element) => {
    element.dataset.beforeWatchRepair = 'true';
  });
  await write('App.tsx', 'export const App = <main>');
  await drawer.getByText(/Stale result/).waitFor();
  await drawer.getByText('JSXText · Alpha', { exact: true }).waitFor();
  assert.equal(await button('Copy position', drawer).isDisabled(), true);
  await write('App.tsx', '// Added externally\n' + jsx);
  await drawer.getByRole('link', { name: 'Open in VS Code' }).waitFor();
  // Watch AST can read the repaired source before Vite replaces the failed preview.
  const repairedAlpha = preview
    .locator('html:not([data-before-watch-repair])')
    .getByRole('button', { name: 'Alpha', exact: true });
  await repairedAlpha.waitFor();
  await button('Unpin target', drawer).click();

  await select('Alpha');
  await repairedAlpha.and(preview.locator('[data-tenaoshi-selected]')).waitFor();
  const overview = page.locator('.property-overview');
  await overview.getByText('Shared', { exact: true }).waitFor();
  await button('View uses', overview).click();
  const impact = page.locator('.property-details .shared-impact');
  await impact.getByText(/2 literal JSX uses/).waitFor();
  const sites = await pollPreview(
    () => impact.locator('li').allTextContents(),
    (locations) => locations.length === 2,
  );
  assert.equal(sites.length, 2);
  await button('View dependencies', overview).click();
  await position('app.css', 2, 3);
  await dependencies
    .getByRole('link', { name: '.sample · width', exact: true })
    .and(dependencies.getByTitle('app.css:2:3', { exact: true }))
    .waitFor();
  assert.equal(await direction.inputValue(), 'dependents');
  await dependencies.getByText(/2 direct JSX references/).waitFor();
  await dependencies.getByText(/1 class match/).waitFor();
  for (const site of sites) {
    await dependencies
      .getByRole('link', { name: new RegExp('^' + site.replace('.', '\\.') + ':\\d+$') })
      .waitFor();
  }
  assert.equal(await read('app.css'), css);
  await view('AST');
  await button('Watch CSS declaration').click();
  await position('app.css', 2, 3);
  await drawer.getByText('Declaration · width: 120px', { exact: true }).waitFor();
  await view('Source');
  await line(2, 'width: 120px;');
  const field = page.getByRole('textbox', { name: 'Width', exact: true });
  await field.press('d');
  assert.equal(await drawer.isVisible(), true);
  await page.getByLabel('Writeback mode').selectOption('staged');
  for (const action of ['Discard changes', 'Apply changes']) {
    await field.fill('144');
    await field.press('Enter');
    await version.selectOption('Staged');
    await line(2, 'width: 144px;');
    assert.equal(await read('app.css'), css);
    if (action === 'Discard changes') {
      await view('Dependencies');
      const inspectProperty = async (property) => {
        await page.getByRole('combobox', { name: 'Inspect property' }).click();
        await page.getByRole('option', { name: property, exact: true }).click();
        await button('Watch CSS declaration').click();
      };
      await inspectProperty('height');
      await drawer.getByText('.sample · height', { exact: true }).waitFor();
      await button('Measure page impact', drawer).click();
      await drawer
        .getByText(
          'Page comparison needs a single literal change to a shared class or CSS variable.',
        )
        .waitFor();
      await inspectProperty('width');
      await drawer.getByText('.sample · width', { exact: true }).waitFor();
      await button('Measure page impact', drawer).click();
      const compare = async (path) => {
        await drawer.getByLabel('Page path').fill(path);
        await drawer.getByLabel('Width (px)').fill('390');
        await button('Compare page', drawer).click();
        return drawer
          .locator('.impact-page')
          .filter({ has: page.getByText(path + ' · 390px', { exact: true }) });
      };
      const changed = await compare('/');
      await changed.getByText('1 changed among 1 checked elements').waitFor();
      await changed.getByText('Measured change · Page-load state').waitFor();
      const conflict = await compare('/secondary.html');
      await conflict.getByText('0 changed among 1 checked elements').waitFor();
      await conflict.getByText('No change in measured values · Page-load state').waitFor();
      await conflict
        .getByRole('list', { name: 'Cascade conflicts' })
        .getByText(/override\.css.*width: 180px !important/)
        .waitFor();
      const unknown = await compare('/flat.html');
      await unknown.getByText('Unverified. No visible matching elements.').waitFor();
      await button('Close comparison', unknown).click();
      const capped = await compare('/cascade-limit.html');
      await capped.getByText('0 changed among 9 checked elements').waitFor();
      await capped.getByText('Cascade checks skipped due to the sample limit (1).').waitFor();
      assert.equal(await capped.getByRole('list', { name: 'Cascade conflicts' }).count(), 0);
      assert.equal(await read('app.css'), css);
    }
    await view('Changes');
    await drawer.locator('[data-kind=add]').filter({ hasText: 'width: 144px;' }).waitFor();
    await button('Review changes').click();
    const dialog = page.getByRole('dialog', { name: 'Source changes' });
    await button(action, dialog).press('d');
    assert.equal(await drawer.isVisible(), true);
    await button(action, dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    await button('Review changes').waitFor({ state: 'detached' });
    await view('Source');
    const applied = action === 'Apply changes';
    await line(2, applied ? 'width: 144px;' : 'width: 120px;');
    assert.equal(await read('app.css'), applied ? css.replace('120px', '144px') : css);
  }
  await button('Undo').click();
  await line(2, 'width: 120px;');
  assert.equal(await read('app.css'), css);
  await view('Changes');
  await drawer.locator('[data-kind=add]').filter({ hasText: 'width: 120px;' }).waitFor();
  await button('Redo').click();
  await drawer.locator('[data-kind=add]').filter({ hasText: 'width: 144px;' }).waitFor();
  await button('Undo').click();
  await drawer.locator('[data-kind=add]').filter({ hasText: 'width: 120px;' }).waitFor();
  await write('app.css', '/* external */\n' + css.replace('120px', '135px'));
  await position('app.css', 3, 3);
  await view('Source');
  await line(3, 'width: 135px;');
  await button('Pin target', drawer).click();
  await write('app.css', css.replace('width: 120px; ', ''));
  await drawer.getByText(/Stale result.*CSS declaration is missing/).waitFor();
  await line(3, 'width: 135px;');
  assert.equal(await button('Copy position', drawer).isDisabled(), true);
  assert.equal(await drawer.getByRole('link', { name: 'Open in VS Code' }).count(), 0);
  await write('app.css', css);
  await position('app.css', 2, 3);
  await drawer.getByRole('link', { name: 'Open in VS Code' }).waitFor();
  await button('Unpin target', drawer).click();

  await select('Beta');
  await position('App.tsx', 8, 5);
  const config = await page.locator('#editor-config').evaluate((el) => JSON.parse(el.textContent));
  async function annotation(command) {
    const response = await fetch(new URL(config.annotationsUrl, origin), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    });
    const result = await response.json();
    assert.ok(response.ok, result.error);
    return result;
  }
  const { annotation: note } = await annotation({
    action: 'create',
    text: 'Update Beta',
    anchor: {
      url: '/',
      source: 'App.tsx:8:5',
      x: 50,
      y: 20,
      viewportWidth: 900,
      viewportHeight: 700,
    },
  });
  const { batchId } = await annotation({ action: 'submit', ids: [note.id] });
  const current = await read('App.tsx');
  const content = current
    .replace('    <button id="beta"', '\n    <button id="beta"')
    .replace('>Beta<', '>Proposed Beta<');
  const response = await fetch(origin + '/__tenaoshi/mcp', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + mcpToken,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'report_annotation_results',
        arguments: {
          batchId,
          results: [{ id: note.id, status: 'done', message: 'Proposal ready.' }],
          changes: [
            {
              file: 'App.tsx',
              content,
              expectedDigest: createHash('sha256').update(current).digest('hex'),
            },
          ],
        },
      },
    }),
  });
  const report = await response.text();
  assert.ok(response.ok && !report.includes('"isError":true'), report);
  await version.selectOption('AI proposal');
  await position('App.tsx', 9, 5);
  await line(9, '>Proposed Beta</button>');
  await view('AST');
  await drawer.getByText('JSXText · Proposed Beta', { exact: true }).waitFor();
  await view('Changes');
  await drawer.locator('[data-kind=add]').filter({ hasText: 'Proposed Beta' }).waitFor();
  assert.equal(await read('App.tsx'), current);
  await annotation({ action: 'apply', batchId });
  await version.locator('option[value="AI proposal"]:disabled').waitFor({ state: 'attached' });
  await position('App.tsx', 9, 5);
  assert.equal(await read('App.tsx'), content);
  await preview.getByRole('button', { name: 'Proposed Beta', exact: true }).waitFor();

  // Start the pinned-history scenario in a fresh editor session.
  await page.reload();
  await preview.getByRole('button', { name: 'First unkeyed', exact: true }).waitFor();
  await select('First unkeyed');
  await chooseMenuItem(page, 'Watch AST');
  await view('AST');
  await drawer.getByText('JSXText · First unkeyed', { exact: true }).waitFor();
  await button('Pin target', drawer).click();
  const editable = page.getByRole('textbox', { name: 'Text content', exact: true });
  await editable.fill('Saved unkeyed');
  await editable.press('Control+Enter');
  await drawer.getByText('JSXText · Saved unkeyed', { exact: true }).waitFor();
  await drawer.getByRole('link', { name: 'Open in VS Code' }).waitFor();
  assert.match(await read('App.tsx'), /<button>Saved unkeyed<\/button>/);
  await button('Undo').click();
  await drawer.getByText('JSXText · First unkeyed', { exact: true }).waitFor();
  await drawer.getByRole('link', { name: 'Open in VS Code' }).waitFor();
  assert.equal(await read('App.tsx'), content);
  await button('Redo').click();
  await drawer.getByText('JSXText · Saved unkeyed', { exact: true }).waitFor();
  await drawer.getByRole('link', { name: 'Open in VS Code' }).waitFor();
  assert.match(await read('App.tsx'), /<button>Saved unkeyed<\/button>/);

  console.log(
    'PASS Watch AST follows JSX and CSS, pinned and stale targets, staged edits, Undo, proposals, and input-safe shortcuts',
  );
} finally {
  await browser?.close();
  await editor?.stop();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
}
