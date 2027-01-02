import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { acceptanceDiagnostics } from './acceptance-diagnostics.mjs';
import { pollPreview } from './acceptance-poll.mjs';
import { captureAcceptance, visualAcceptance } from './acceptance-screenshot.mjs';
import { createServer as createViteServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { chooseMenuItem, setPreference } from './acceptance-menus.mjs';

const runDiagnostics = acceptanceDiagnostics();
const root = await realpath(await mkdtemp(join(tmpdir(), 'tenaoshi-annotation-')));
const token = randomBytes(24).toString('hex');
const previousToken = process.env.TENAOSHI_MCP_TOKEN;
const previousStateDir = process.env.TENAOSHI_ANNOTATION_STATE_DIR;
process.env.TENAOSHI_MCP_TOKEN = token;
process.env.TENAOSHI_ANNOTATION_STATE_DIR = join(root, '.annotation-state');
const filename = join(root, 'App.tsx');
const original = `function h(tag, attributes, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes || {})) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

function FixtureSection(){return <section><h1>Fixture heading</h1><small>Label</small></section>} document.body.append(FixtureSection());
document.body.append(<p style="color: red">First style</p>);
document.body.append(<p style="color: blue">Second style</p>);
`;
const replacement = original.replace(
  '<h1>Fixture heading</h1><small>Label</small>',
  '<small>Label</small><h1>Updated heading</h1>',
);
let vite;
let tenaoshi;
let browser;

try {
  await runAcceptance();
} catch (error) {
  await runDiagnostics.finish(error);
  throw error;
} finally {
  await runDiagnostics.finish();
  if (previousToken === undefined) delete process.env.TENAOSHI_MCP_TOKEN;
  else process.env.TENAOSHI_MCP_TOKEN = previousToken;
  if (previousStateDir === undefined) delete process.env.TENAOSHI_ANNOTATION_STATE_DIR;
  else process.env.TENAOSHI_ANNOTATION_STATE_DIR = previousStateDir;
  await browser?.close();
  await tenaoshi?.stop();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
}

async function runAcceptance() {
  await writeFile(
    join(root, 'index.html'),
    `<!doctype html><html><head><link rel="stylesheet" href="/tokens.css">
    </head><body>
    <script>
      if (innerWidth === 321 || innerWidth === 768) {
        fetch('/delayed-layout').then(response=>response.text()).then(width=>{
          if(innerWidth===321) document.body.style.minWidth=width;
        });
      }
      window.addEventListener('message', event => {
        if (event.data?.type !== 'tenaoshi:measure-overflow') return;
        if (innerWidth === 322) history.replaceState({}, '', '?redirected=1');
      }, true);
    </script><script type="module" src="/App.tsx"></script></body></html>`,
  );
  const tokensFile = join(root, 'tokens.css');
  const tokenCss =
    ':root { --accent: #123456; --canvas: #112233; --space:12px;--inset:12px; background-color: var(--canvas); } h1 { color: var(--accent); } small{padding:12px;margin:7px;margin:7px} .unused{color:red}.unused{color:red}' +
    Array.from({ length: 20 }, (_, i) => '\n.extra' + i + '{opacity:1;opacity:1}').join('');
  const repeatedFile = join(root, 'Repeated.tsx');
  const repeated =
    'export const Actions=()=> <><button className="action">Save</button><button className="action">Cancel</button></>;';
  await writeFile(repeatedFile, repeated);
  await writeFile(
    join(root, 'Portable.tsx'),
    'export function Portable(props){return <span className="portable" {...props}/>} export function ImpactLabel(props){return <span style={{color:"var(--action)"}} {...props}/>} export function ImpactPage(){return <ImpactLabel tone="danger"/>} export function PreviewBadge({tone}:{tone:"cool"|"warm"}){const colors={cool:"#123456",warm:"#aa3322"};return <span style={{color:colors[tone],backgroundColor:"var(--action)",padding:8}}/>}',
  );
  await writeFile(tokensFile, tokenCss);
  await writeFile(join(root, 'other-page.css'), ':root{--other-page:12px}');
  await writeFile(filename, original);
  vite = await createViteServer({
    root,
    cacheDir: '.vite',
    configFile: false,
    esbuild: { jsxFactory: 'h' },
    plugins: [
      tenaoshiSourceStamping({ editor: false }),
      {
        name: 'rewrite-jsx-after-stamping',
        enforce: 'pre',
        transform: {
          order: 'pre',
          handler(code, id) {
            if (id === filename) return code + '\nwindow.__fixtureTransform = true;';
          },
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } },
  });
  await vite.listen();
  tenaoshi = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await tenaoshi.start();
  const { port } = tenaoshi.server.address();
  const origin = `http://127.0.0.1:${port}`;

  async function rpc(method, params = {}, expectError = false) {
    const response = await fetch(origin + '/__tenaoshi/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    assert.ok(response.ok, `MCP returned HTTP ${response.status}`);
    const body = await response.text();
    const message = JSON.parse(
      response.headers.get('content-type')?.startsWith('text/event-stream')
        ? body
            .split('\n')
            .find((line) => line.startsWith('data:'))
            ?.slice(5)
        : body,
    );
    assert.equal(message.error, undefined, JSON.stringify(message.error));
    if (typeof expectError === 'string') {
      if (message.result?.isError && message.result.content[0]?.text === expectError) return null;
      expectError = false;
    }
    assert.equal(!!message.result?.isError, expectError, JSON.stringify(message.result));
    return message.result;
  }

  async function tool(name, args) {
    return (await rpc('tools/call', { name, arguments: args })).structuredContent;
  }

  browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: [
      '--auto-select-tab-capture-source-by-title=Tenaoshi Editor',
      '--auto-accept-this-tab-capture',
    ],
  });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1400, height: 950 } });
  runDiagnostics.step('editor connection and preview sharing');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  // Simulate the secure-context API missing on an allowed remote HTTP origin.
  runDiagnostics.step('preview without secure UUIDs');
  const insecure = await browser.newPage({ locale: 'en-US' });
  await runDiagnostics.observe(insecure);
  insecure.on('pageerror', (error) => pageErrors.push(error.message));
  await insecure.addInitScript(() =>
    Object.defineProperty(crypto, 'randomUUID', { value: undefined }),
  );
  await insecure.goto(origin);
  await insecure.getByRole('tab', { name: 'Annotations', exact: true }).click();
  await insecure
    .getByRole('button', { name: 'Add pin', disabled: false })
    .waitFor({ timeout: 10000 });
  assert.ok(await insecure.getByRole('checkbox', { name: 'Share with MCP' }).isDisabled());
  await insecure.locator('.annotation-activity summary').click();
  await insecure.getByText('No MCP tool calls since startup').waitFor();
  runDiagnostics.step('connect main annotation editor');
  await runDiagnostics.observe(page);
  await insecure.close();
  console.log('PASS: preview loads without secure UUIDs while sharing stays disabled');
  await page.bringToFront();
  await page.clock.install();
  await page.addInitScript(() => {
    window.addEventListener('message', (event) => {
      if (
        window.holdVerification &&
        event.data?.type === 'tenaoshi:verified-document' &&
        event.data.challenge !== window.releaseChallenge
      ) {
        event.stopImmediatePropagation();
        window.delayedVerification = event.data;
      }
    });
  });
  await page.goto(origin);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const heading = frame.getByRole('heading', { name: 'Fixture heading' });
  await heading.waitFor();
  const tokens = page.getByRole('dialog', { name: 'Design tokens' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await setPreference(page, 'Editor appearance', 'system');
  await page.locator('.workbench[data-appearance="dark"]').waitFor();
  await page.reload();
  await page.locator('.workbench[data-appearance="dark"]').waitFor();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.locator('.workbench[data-appearance="light"]').waitFor();
  await heading.waitFor();
  const rotate = page.getByRole('button', { name: 'Rotate viewport' });
  const board = page.locator('iframe[title="App preview"]');
  const width = await board.evaluate((el) => el.clientWidth);
  await rotate.click();
  assert.equal(await board.evaluate((el) => el.clientHeight), width);
  await rotate.click();
  console.log('PASS: system appearance survives reload and rotation swaps iframe dimensions');
  await chooseMenuItem(page, 'Design system');
  const navigation = tokens.getByRole('navigation', { name: 'Design system' });
  const visit = async (name) => {
    await navigation.getByRole('button', { name: 'Workspace · ' + name, exact: true }).click();
    await navigation.locator('[aria-current=page]').filter({ hasText: name }).waitFor();
  };
  await navigation.waitFor();
  await page.setViewportSize({ width: 600, height: 780 });
  assert.equal(await navigation.evaluate((el) => getComputedStyle(el).flexDirection), 'row');
  assert.ok(await tokens.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({ width: 1400, height: 950 });
  assert.equal(await navigation.evaluate((el) => getComputedStyle(el).flexDirection), 'column');
  const [systemFile] = await Promise.all([
    page.waitForEvent('download'),
    tokens.getByRole('button', { name: 'Download design system report (HTML)' }).click(),
  ]);
  assert.equal(systemFile.suggestedFilename(), 'design-system-report.html');
  const systemHtml = await readFile(await systemFile.path(), 'utf8');
  assert.match(systemHtml, /Design system report/);
  assert.doesNotMatch(systemHtml, /FixtureSection|App\.tsx/);
  console.log('PASS: download aggregate design system HTML without component names or file paths');
  await visit('Component catalog');
  await tokens.getByLabel('Find a component').waitFor();
  const projectPlan = tokens.locator('.migration-planner');
  const projectRules = tokens.locator('.component-governance');
  await projectRules.locator('summary').click();
  await projectRules.getByLabel('Rules JSON').fill('{"version":1,"pascalCase":true}');
  await projectPlan.locator('summary').first().click();
  await projectPlan.getByRole('checkbox').first().check();
  await projectPlan.getByRole('button', { name: 'Save workspace' }).click();
  await projectPlan.getByText(/Saved workspace ·/).waitFor();
  await visit('Dashboard');
  await visit('Component catalog');
  await projectPlan.locator('summary').first().click();
  assert.equal(await projectPlan.getByRole('checkbox').first().isChecked(), true);
  await projectRules.locator('summary').click();
  assert.deepEqual(JSON.parse(await projectRules.getByLabel('Rules JSON').inputValue()), {
    version: 1,
    pascalCase: true,
  });
  console.log('PASS: project workspace restores saved rules and reviewed tasks on reopening');
  const firstTask = projectPlan.getByRole('checkbox').first();
  await firstTask.uncheck();
  await projectPlan.getByRole('button', { name: 'Update workspace' }).click();
  const checkpoints = projectPlan.getByLabel('Workspace history');
  await checkpoints.selectOption({ index: 1 });
  await projectPlan.getByText(/Reviewed tasks ·/).waitFor();
  assert.equal(await firstTask.isChecked(), false);
  await projectPlan.getByRole('button', { name: 'Restore as latest workspace' }).click();
  await checkpoints.locator('option').nth(2).waitFor({ state: 'attached' });
  assert.equal(await firstTask.isChecked(), true);
  await visit('Dashboard');
  await visit('Component catalog');
  await projectPlan.locator('summary').first().click();
  await checkpoints.waitFor();
  assert.equal(await checkpoints.locator('option').count(), 3);
  assert.equal(await firstTask.isChecked(), true);
  console.log(
    'PASS: restore a previous workspace as a new checkpoint and retain the intervening version',
  );
  await visit('History');
  await tokens.getByLabel('Trend', { exact: true }).waitFor();
  await visit('Organize');
  await tokens.getByRole('button', { name: 'Visual explorer' }).click();
  const cards = tokens.locator('.token-explorer-card');
  await cards.filter({ hasText: '#123456' }).getByRole('checkbox').check();
  await cards.filter({ hasText: '#112233' }).getByRole('checkbox').check();
  await tokens.locator('.token-explorer-comparison').waitFor();
  await cards.filter({ hasText: '#123456' }).getByRole('button', { name: 'Add primitive' }).click();
  assert.equal(await tokens.getByLabel('Token name', { exact: true }).inputValue(), '--accent');
  page.once('dialog', (dialog) => dialog.dismiss());
  await navigation.getByRole('button', { name: /Dashboard/ }).click();
  assert.equal(await tokens.getByLabel('Token name', { exact: true }).inputValue(), '--accent');
  await tokens.getByRole('button', { name: 'Discard changes' }).click();
  await visit('Dashboard');
  await tokens.getByRole('button', { name: 'All tokens' }).click();
  console.log(
    'PASS: workspace navigation, history, component catalog, visual comparison and draft guard',
  );

  const dashboard = () => tokens.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await dashboard();
  await tokens.getByText('Save a draft in Organize to measure token coverage.').waitFor();
  const accessibility = tokens.locator('summary').filter({ hasText: 'Accessibility audit' });
  await accessibility.click();
  await tokens.getByText(/Contrast pairs checked:/).waitFor();
  await heading.evaluate((el) => {
    el.parentElement.style.backgroundColor = 'white';
    el.style.fontSize = '16px';
    el.style.color = '#888';
  });
  await tokens.getByRole('button', { name: 'Check current preview' }).click();
  await tokens
    .locator('.rendered-audit')
    .getByText(/Preview contrast pairs:/)
    .waitFor();
  await tokens
    .locator('.rendered-audit')
    .getByText(/Contrast 3.54/)
    .waitFor();
  await heading.evaluate((el) => {
    el.parentElement.style.removeProperty('background-color');
    el.style.removeProperty('font-size');
    el.style.removeProperty('color');
  });
  console.log('PASS: rendered contrast against ancestor background');
  await accessibility.click();
  const liveExplorer = tokens.locator('.component-explorer');
  await liveExplorer.locator('summary').first().click();
  await liveExplorer.getByLabel('Find a component').fill('FixtureSection');
  await liveExplorer.getByRole('button', { name: 'Preview on current page' }).click();
  await liveExplorer.getByText(/Visible matches: 1 /).waitFor();
  assert.ok(
    await frame
      .locator('section')
      .first()
      .evaluate((el) => el.getAnimations().length > 0),
  );
  await liveExplorer.getByRole('button', { name: 'Stop preview' }).click();
  await liveExplorer.locator('summary').first().click();
  console.log('PASS: live component source match and temporary highlight');
  await tokens.getByRole('button', { name: 'Refresh', exact: true }).click();
  await tokens.getByText('Design System History · 1', { exact: true }).waitFor();
  await tokens
    .locator('.token-dashboard')
    .getByRole('button', { name: /Discover/ })
    .click();

  await tokens.getByLabel('Token category').selectOption('spacing');
  const search = tokens.getByRole('searchbox');
  await search.fill('--inset');
  await tokens.getByRole('button', { name: '12px · Source locations' }).click();
  await tokens.getByText(':root · --space: 12px').waitFor();
  await tokens.getByText(':root · --inset: 12px').waitFor();
  await tokens.getByText('small · padding: 12px').waitFor();
  await search.fill('absent.css');
  await tokens.getByText('No matching candidates.').waitFor();
  await search.fill('small');
  await tokens.getByRole('button', { name: '7px · Source locations' }).click();
  assert.equal(await tokens.getByText('small · margin: 7px').count(), 2);
  const nextStep = tokens.getByLabel('Next step · 7px', { exact: true });
  const recommended = await nextStep.inputValue();
  await nextStep.selectOption(recommended === 'decide' ? 'ignore' : 'decide');
  await tokens.getByText('Changed by you').waitFor();
  await nextStep.selectOption(recommended);
  await tokens.getByText('Changed by you').waitFor({ state: 'hidden' });
  // A suggestion arrives while the list is open and changes nothing until it is accepted.
  const triaged = await tool('review_token_candidates', {});
  const suggested = triaged.candidates.find(
    (item) => item.category === 'spacing' && item.value === '7px',
  );
  const advised = recommended === 'ignore' ? 'decide' : 'ignore';
  await tool('propose_token_choices', {
    revision: triaged.revision,
    choices: [{ key: suggested.key, action: advised, reason: 'Used for one caption' }],
  });
  await tokens.getByText('Used for one caption').waitFor();
  assert.equal(await nextStep.inputValue(), recommended);
  await tokens.getByRole('button', { name: 'Accept', exact: true }).click();
  await tokens.getByText('Used for one caption').waitFor({ state: 'hidden' });
  assert.equal(await nextStep.inputValue(), advised);
  await nextStep.selectOption(recommended);
  await tokens.getByText('Changed by you').waitFor({ state: 'hidden' });
  assert.equal(await tokens.getByRole('button', { name: 'Review change' }).count(), 0);
  await tokens.getByRole('button', { name: 'All tokens' }).click();
  await tokens.getByRole('button', { name: 'Analyze' }).click();
  await tokens.getByRole('progressbar', { name: 'Variable usage' }).waitFor();
  await tokens.getByRole('button', { name: 'Highlight #123456' }).click();
  await tokens.getByText(/Visible matches: 1 /).waitFor();
  assert.ok(
    await heading.evaluate((el) =>
      el.getAnimations().some((a) => a.effect.getTiming().duration === 5000),
    ),
  );
  await tokens.getByRole('button', { name: 'Back to analysis' }).click();
  await tokens.getByRole('button', { name: /Duplicate values/ }).click();
  await tokens.locator('summary').filter({ hasText: '--inset' }).click();
  await tokens.getByText(':root · --space: 12px').waitFor();
  await tokens.getByRole('button', { name: /Spacing/ }).click();
  await tokens.getByRole('button', { name: 'Highlight 12px' }).click();
  await tokens.getByText(/Visible matches: 1 /).waitFor();
  const small = frame.locator('small');
  assert.ok(
    await small.evaluate((el) =>
      el.getAnimations().some((a) => a.effect.getTiming().duration === 5000),
    ),
  );
  await tokens.getByRole('button', { name: 'All tokens' }).click();
  await tokens.getByRole('button', { name: 'Discover' }).waitFor();
  assert.equal(await small.evaluate((el) => el.getAnimations().length), 0);
  console.log('PASS: variable analysis, active color and spacing highlights and cleanup');
  const organize = () => tokens.getByRole('button', { name: 'Organize' }).click();
  await organize();
  const starter = tokens.locator('.token-scaffold');
  await starter.locator('summary').click();
  await starter.getByLabel('Starter color').fill('#ab2345');
  assert.match(await starter.locator('pre').innerText(), /#ab2345/i);
  await starter.getByLabel('Starter file').selectOption('Button.tsx');
  assert.match(await starter.locator('pre').innerText(), /export function Button/);
  const [archive] = await Promise.all([
    page.waitForEvent('download'),
    starter.getByText('Download starter ZIP').click(),
  ]);
  assert.equal(archive.suggestedFilename(), 'design-system.zip');
  const zipBytes = await readFile(await archive.path());
  assert.equal(zipBytes.readUInt32LE(0), 0x04034b50);
  assert.ok(zipBytes.includes('design-system.json'));
  await starter.locator('summary').click();
  console.log('PASS: preview themed starter files and download React ZIP');
  const transfer = tokens.locator('.token-project');
  await transfer.locator('summary').first().click();
  const loadTokens = async (format, name, text) => {
    await transfer.getByLabel('Import format').selectOption(format);
    await transfer
      .getByLabel('Import file')
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    await transfer.getByRole('button', { name: 'Review import' }).click();
  };
  const figmaPalette = {
    meta: {
      variableCollections: {
        c: {
          id: 'c',
          name: 'Palette',
          defaultModeId: 'day',
          modes: [
            { modeId: 'day', name: 'Light' },
            { modeId: 'night', name: 'Dark' },
          ],
        },
      },
      variables: {
        ocean: {
          id: 'ocean',
          name: 'brand/ocean',
          variableCollectionId: 'c',
          resolvedType: 'COLOR',
          valuesByMode: { day: { r: 0, g: 0, b: 1, a: 1 }, night: { r: 1, g: 0, b: 0, a: 1 } },
        },
        link: {
          id: 'link',
          name: 'link',
          variableCollectionId: 'c',
          resolvedType: 'COLOR',
          valuesByMode: {
            day: { type: 'VARIABLE_ALIAS', id: 'ocean' },
            night: { type: 'VARIABLE_ALIAS', id: 'ocean' },
          },
        },
      },
    },
  };
  figmaPalette.meta.variables.sky = {
    ...figmaPalette.meta.variables.ocean,
    id: 'sky',
    name: 'sky',
  };
  await loadTokens('figma', 'variables.json', JSON.stringify(figmaPalette));
  const importedDiff = transfer.locator('.token-diff');
  await importedDiff
    .getByText(/--brand-ocean/)
    .first()
    .waitFor();
  await transfer.getByRole('button', { name: 'Add imported tokens' }).click();
  const getProject = async () => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      transfer.getByRole('button', { name: 'Download project' }).click(),
    ]);
    return JSON.parse(await readFile(await download.path(), 'utf8'));
  };
  const originalPalette = await getProject();
  const [ocean, sky, link] = originalPalette.tokens;
  assert.equal(ocean.light, 'custom:color:#0000ff');
  assert.equal(ocean.dark, 'custom:color:#ff0000');
  assert.equal(link.light, ocean.id);
  const registry = transfer.locator('.design-registry');
  const openRegistry = () => registry.locator('summary').first().click();
  await openRegistry();
  const registration = registry.getByLabel('Registry name');
  await registry.locator('fieldset:enabled').first().waitFor();
  await registration.fill('Ocean');
  await registry.getByRole('button', { name: 'Register draft' }).click();
  const registered = registry.getByLabel('Registered system', { exact: true });
  await registered.waitFor();
  assert.equal(await registered.inputValue(), 'Ocean');
  await registration.fill('Sun');
  const sun = structuredClone(originalPalette);
  sun.tokens[0].light = 'custom:color:#ffaa00';
  await registry.getByLabel('Register project file').setInputFiles({
    name: 'sun.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(sun)),
  });
  await registered.locator('option').nth(1).waitFor({ state: 'attached' });
  await registry.getByLabel('Compare from').selectOption('Ocean');
  assert.match(await registry.locator('.token-diff').innerText(), /#ffaa00/);
  await registry.getByRole('button', { name: 'Review registered system' }).click();
  await registry.getByRole('button', { name: 'Apply registered system to draft' }).click();
  assert.deepEqual(await getProject(), sun);
  await openRegistry();
  await openRegistry();
  await registered.selectOption('Ocean');
  await registry.getByRole('button', { name: 'Apply registered system to draft' }).click();
  assert.deepEqual(await getProject(), originalPalette);
  await registry.getByText('Share registry', { exact: true }).click();
  const [registryFile] = await Promise.all([
    page.waitForEvent('download'),
    registry.getByRole('button', { name: 'Download registry' }).click(),
  ]);
  assert.equal(registryFile.suggestedFilename(), 'design-registry.json');
  const registryBytes = await readFile(await registryFile.path());
  assert.deepEqual(
    JSON.parse(registryBytes).systems.map((row) => row.name),
    ['Sun', 'Ocean'],
  );
  const reviewRegistry = (buffer = registryBytes) =>
    registry.getByLabel('Review registry file').setInputFiles({
      name: 'design-registry.json',
      mimeType: 'application/json',
      buffer,
    });
  await reviewRegistry();
  const sunChoice = registry.getByRole('checkbox', { name: 'Sun', exact: true });
  await sunChoice.waitFor();
  assert.ok(await sunChoice.isDisabled());
  const registryUpdate = JSON.parse(registryBytes);
  registryUpdate.systems[0].project.tokens[0].light = 'custom:color:#332211';
  await reviewRegistry(Buffer.from(JSON.stringify(registryUpdate)));
  await registry.getByText('Registry update · Sun', { exact: true }).waitFor();
  assert.match(await registry.locator('.registry-update').innerText(), /#332211/);
  await sunChoice.check();
  await registry.getByRole('button', { name: 'Apply selected registry updates' }).click();
  await registry.locator('.registry-update').waitFor({ state: 'detached' });
  const [updatedFile] = await Promise.all([
    page.waitForEvent('download'),
    registry.getByRole('button', { name: 'Download registry' }).click(),
  ]);
  assert.deepEqual(JSON.parse(await readFile(await updatedFile.path(), 'utf8')), registryUpdate);
  assert.deepEqual(await getProject(), originalPalette);
  console.log('PASS: review and sync a changed registration without replacing the draft');
  for (const remaining of [1, 0]) {
    await registry.getByRole('button', { name: 'Remove registration' }).click();
    await registry.getByRole('button', { name: 'Confirm removal' }).click();
    await registered.locator('option').nth(remaining).waitFor({ state: 'detached' });
  }
  await reviewRegistry();
  await sunChoice.check();
  await registry.getByRole('button', { name: 'Import selected systems' }).click();
  await registered.waitFor();
  assert.equal(await registered.inputValue(), 'Sun');
  assert.equal(await registered.locator('option').count(), 1);
  assert.deepEqual(await getProject(), originalPalette);
  await registry.getByRole('button', { name: 'Remove registration' }).click();
  await registry.getByRole('button', { name: 'Confirm removal' }).click();
  await registered.waitFor({ state: 'detached' });
  console.log(
    'PASS: export registry, protect existing names and import a selection without changing the draft',
  );
  await openRegistry();
  console.log('PASS: register, compare, restore and remove browser-local design systems');
  console.log('PASS: offline Figma import retains light and dark values and aliases');
  const refactor = tokens.locator('.token-refactor');
  await refactor.locator('summary').first().click();
  await refactor.getByLabel('Source token').selectOption(ocean.id);
  await refactor.getByLabel('New token name').fill('--blue');
  await refactor.getByRole('button', { name: 'Apply to draft' }).click();
  const renamedPalette = await getProject();
  assert.equal(renamedPalette.tokens[0].name, '--blue');
  assert.equal(renamedPalette.tokens[2].light, renamedPalette.tokens[0].id);
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  console.log('PASS: rename keeps draft aliases intact and leaves source CSS untouched');
  await loadTokens('project', 'before.json', JSON.stringify(originalPalette));
  await importedDiff
    .locator('[data-breaking="true"]')
    .filter({ hasText: '--blue' })
    .first()
    .waitFor();
  await transfer.getByRole('button', { name: 'Replace draft with project' }).click();
  assert.deepEqual(await getProject(), originalPalette);
  await transfer.getByText('Sync token projects', { exact: true }).click();
  for (const [label, value] of [
    ['Common base project', '#112233'],
    ['Incoming project', '#abcdef'],
  ]) {
    const project = structuredClone(originalPalette);
    project.tokens[0].light = 'custom:color:' + value;
    await transfer.getByLabel(label).setInputFiles({
      name: 'tokens.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(project)),
    });
  }
  await transfer.getByRole('button', { name: 'Compare projects' }).click();
  const conflict = transfer.getByLabel(ocean.name, { exact: true });
  await conflict.waitFor();
  const applySync = transfer.getByRole('button', { name: 'Apply sync to draft' });
  assert.equal(await applySync.count(), 0);
  await conflict.selectOption('draft');
  await applySync.waitFor();
  assert.equal(await applySync.isDisabled(), true);
  await conflict.selectOption('incoming');
  await applySync.click();
  assert.equal((await getProject()).tokens[0].light, 'custom:color:#abcdef');
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  await transfer.getByText('Sync token projects', { exact: true }).click();
  await loadTokens('project', 'original.json', JSON.stringify(originalPalette));
  await transfer.getByRole('button', { name: 'Replace draft with project' }).click();
  console.log('PASS: resolve a three-way token conflict and apply to draft only');
  for (const [action, source, target] of [
    ['redirect', ocean, sky],
    ['merge', sky, ocean],
  ]) {
    await refactor.getByLabel('Source token').selectOption(source.id);
    await refactor.getByLabel('Refactor action').selectOption(action);
    await refactor.getByLabel('Target token').selectOption(target.id);
    await refactor.getByRole('button', { name: 'Apply to draft' }).click();
    const updated = await getProject();
    assert.equal(updated.tokens.find((row) => row.id === link.id).light, target.id);
    assert.equal(
      updated.tokens.some((row) => row.id === source.id),
      action === 'redirect',
    );
  }
  console.log('PASS: redirect preserves both tokens and merge retires the source');
  await tokens.getByRole('button', { name: 'Discard changes' }).click();
  console.log('PASS: review a breaking project change and restore the original palette');
  await loadTokens(
    'css',
    'palette.css',
    ':root{--accent:#123123;--action:var(--accent)}.dark{--accent:#abcdef}',
  );
  await transfer.getByRole('button', { name: 'Add imported tokens' }).click();
  const checkColor = async (value) =>
    assert.equal(
      await pollPreview(
        () => heading.evaluate((el) => getComputedStyle(el).color),
        (c) => c === value,
      ),
      value,
    );
  const themeButton = (name) => tokens.getByRole('button', { name, exact: true }).click();
  await themeButton('Preview dark');
  await checkColor('rgb(171, 205, 239)');
  await themeButton('Preview light');
  await checkColor('rgb(18, 49, 35)');
  await tokens.getByLabel('Custom value · Light').fill('#aabbcc');
  await tokens.getByRole('button', { name: 'Use value' }).first().click();
  await checkColor('rgb(170, 187, 204)');
  const brands = tokens.locator('.token-brands');
  await brands.locator('summary').click();
  await brands.getByLabel('New brand name').fill('Ocean');
  await themeButton('Duplicate brand');
  await tokens.getByLabel('Custom value · Light').fill('#003366');
  await tokens.getByRole('button', { name: 'Use value' }).first().click();
  await checkColor('rgb(0, 51, 102)');
  await brands.getByLabel('Active brand').selectOption('Default');
  await checkColor('rgb(170, 187, 204)');

  const brandComparison = tokens.locator('.brand-comparison');
  await brandComparison.locator('summary').first().click();
  assert.equal(await brandComparison.getByLabel('Base brand').inputValue(), 'Default');
  assert.match(await brandComparison.innerText(), /Different tokens · 2/);
  await brandComparison.getByLabel('Base brand').selectOption('Ocean');
  assert.equal(await brandComparison.getByLabel('Comparison brand').inputValue(), 'Default');
  await brandComparison.getByLabel('Brand differences').selectOption('missing');
  await brandComparison.getByText('No matching differences').waitFor();
  await brandComparison.getByLabel('Brand differences').selectOption('changed');
  await brandComparison.getByText('--action', { exact: true }).waitFor();
  assert.equal(await brands.getByLabel('Active brand').inputValue(), 'Default');
  await checkColor('rgb(170, 187, 204)');
  console.log('PASS: compare unsaved brands and aliases without switching the preview');
  await themeButton('Stop theme preview');
  await checkColor('rgb(18, 52, 86)');
  const [projectFile] = await Promise.all([
    page.waitForEvent('download'),
    themeButton('Download project'),
  ]);
  const project = JSON.parse(await readFile(await projectFile.path(), 'utf8'));
  assert.equal(project.version, 2);
  assert.equal(project.brands.others[0].tokens[0].light, 'custom:color:#003366');
  assert.equal(project.tokens.length, 2);
  assert.equal(project.tokens[0].light, 'custom:color:#aabbcc');
  await themeButton('Discard changes');
  await loadTokens('project', 'design-system.json', JSON.stringify(project));
  await themeButton('Replace draft with project');
  await brands.getByLabel('Active brand').selectOption('Ocean');
  await themeButton('Preview light');
  await checkColor('rgb(0, 51, 102)');
  console.log('PASS: brand isolation, live switching and multi-brand project round trip');

  await themeButton('Preview dark');
  await checkColor('rgb(171, 205, 239)');
  page.once('dialog', (dialog) => dialog.accept());
  await themeButton('All tokens');
  await checkColor('rgb(18, 52, 86)');
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  console.log(
    'PASS: CSS import, project round trip, live theme edits, stop and navigation cleanup',
  );
  await organize();
  await tokens.getByRole('button', { name: 'Setup wizard' }).click();
  await tokens.getByLabel('Minimum uses').selectOption('1');
  await tokens.getByRole('button', { name: 'Generate suggestions' }).click();
  await tokens.getByRole('button', { name: /Add to draft/ }).click();
  await tokens.getByRole('button', { name: 'Discard changes' }).click();
  await tokens.getByRole('button', { name: 'Theme builder' }).click();
  await tokens.getByRole('button', { name: 'Add to draft (8)' }).click();
  await tokens.getByLabel('Custom value · Light').fill('#ff1122');
  await tokens.getByRole('button', { name: 'Use value' }).first().click();
  assert.equal(
    await tokens.getByLabel('Light', { exact: true }).inputValue(),
    'custom:color:#ff1122',
  );
  await tokens.getByRole('button', { name: 'Discard changes' }).click();
  await tokens.getByRole('button', { name: /Scales/ }).click();
  console.log('PASS: setup wizard, theme generation, custom value and discard');
  await tokens.getByRole('button', { name: /Add all matching values/ }).click();
  await tokens.getByRole('button', { name: 'Discard changes' }).click();
  await tokens.getByRole('button', { name: /Scales/ }).click();
  await tokens.locator('.scale-line').filter({ hasText: '#123456' }).getByRole('button').click();
  const nameField = tokens.getByLabel('Token name', { exact: true });
  assert.equal(await nameField.inputValue(), '--accent');
  await tokens.getByLabel('Dark', { exact: true }).selectOption('color:#112233');
  await tokens.getByRole('button', { name: /--color-text-primary/ }).click();
  assert.equal(await nameField.inputValue(), '--color-text-primary');
  await nameField.fill('--action');
  await tokens.getByRole('button', { name: 'Add component token' }).click();
  await nameField.fill('--button-fill-old');
  const exportDraft = tokens.getByRole('button', { name: 'Export', exact: true });
  assert.ok(await exportDraft.isDisabled());
  await tokens.getByRole('button', { name: 'Save draft' }).click();
  await tokens.getByRole('button', { name: 'Saved', exact: true }).waitFor();
  await transfer.locator('summary').first().click();
  const versions = tokens.locator('.token-versions');
  await versions.locator('summary').first().click();
  await themeButton('Use suggested version');
  assert.equal(await versions.getByLabel('Version number').inputValue(), '1.0.0');
  await themeButton('Create snapshot');
  await versions.getByLabel('Snapshot', { exact: true }).waitFor();
  const [apiFile] = await Promise.all([
    page.waitForEvent('download'),
    themeButton('Download component API'),
  ]);
  assert.equal(apiFile.suggestedFilename(), 'component-api.json');
  const apiSnapshot = JSON.parse(await readFile(await apiFile.path(), 'utf8'));
  await versions.getByText('Using saved component API · 1.0.0', { exact: true }).waitFor();
  await versions.getByText(/^Saved component API · /).click();
  const [savedApi] = await Promise.all([
    page.waitForEvent('download'),
    themeButton('Download saved component API'),
  ]);
  assert.deepEqual(JSON.parse(await readFile(await savedApi.path(), 'utf8')), apiSnapshot);
  console.log(
    'PASS: automatically retain component contracts with a release and compare against them',
  );
  const badgeApi = apiSnapshot.components.find((c) => c.component === 'PreviewBadge');
  badgeApi.props.find((p) => p.name === 'tone').values.push('retired');
  await versions.getByLabel('Compare component API', { exact: true }).setInputFiles({
    name: 'component-api.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(apiSnapshot)),
  });
  await versions.getByText('Component API breaks · 1', { exact: true }).waitFor();
  assert.match(await versions.innerText(), /Removed variant.*retired/);
  await themeButton('Plan component upgrades');
  const [upgradeDownload] = await Promise.all([
    page.waitForEvent('download'),
    themeButton('Download component upgrade plan'),
  ]);
  assert.equal(upgradeDownload.suggestedFilename(), 'component-upgrades.json');
  const upgradeTask = JSON.parse(await readFile(await upgradeDownload.path(), 'utf8')).tasks[0];
  assert.equal(upgradeTask.component, 'PreviewBadge');
  assert.equal(upgradeTask.reason, 'removed-variant');
  assert.deepEqual(upgradeTask.values, ['retired']);
  assert.deepEqual(upgradeTask.target.values, ['cool', 'warm']);
  console.log('PASS: review and download an upgrade plan for a removed variant');
  await themeButton('Use suggested version');
  assert.equal(await versions.getByLabel('Version number').inputValue(), '2.0.0');
  await themeButton('Clear component comparison');
  assert.equal(await versions.getByText('Use suggested version').count(), 0);
  console.log('PASS: removed component variant suggests major with unchanged token draft');
  const [notesFile] = await Promise.all([
    page.waitForEvent('download'),
    themeButton('Download release notes'),
  ]);
  assert.equal(notesFile.suggestedFilename(), 'release-1.0.0.md');
  assert.match(await readFile(await notesFile.path(), 'utf8'), /--button-fill/);
  await transfer.locator('summary').first().click();
  await nameField.fill('--button-fill');
  await tokens.getByRole('button', { name: 'Save draft' }).click();
  await tokens.getByRole('button', { name: 'Saved', exact: true }).waitFor();
  await transfer.locator('summary').first().click();
  if (!(await versions.evaluate((el) => el.open)))
    await versions.locator('summary').first().click();
  await themeButton('Use suggested version');
  assert.equal(await versions.getByLabel('Version number').inputValue(), '2.0.0');
  await versions.getByLabel('Version number').fill('1.1.0');
  await themeButton('Create snapshot');
  await versions.getByLabel('Compare with', { exact: true }).waitFor();
  const [bundle] = await Promise.all([
    page.waitForEvent('download'),
    themeButton('Download release ZIP'),
  ]);
  assert.equal(bundle.suggestedFilename(), 'design-system-1.1.0.zip');
  const bundleBytes = await readFile(await bundle.path());
  for (const filename of [
    'release-1.1.0.md',
    'component-api.json',
    'component-changes.json',
    'CHANGELOG.md',
    'design-system.json',
    'migration-1.0.0-to-1.1.0.md',
  ])
    assert.ok(bundleBytes.includes(filename));
  console.log('PASS: release suggestions, manual override and selected release ZIP');
  const compat = versions.locator('.token-compatibility');
  await compat.locator('summary').click();
  const downloadCompatibility = compat.getByRole('button', { name: 'Download compatibility CSS' });
  assert.ok(await downloadCompatibility.isDisabled());
  const replacementsButton = compat.getByRole('button', { name: 'Download CLI replacements' });
  assert.ok(await replacementsButton.isDisabled());
  await compat.getByLabel('Replacement for --button-fill-old').selectOption('--button-fill');
  const [shim] = await Promise.all([page.waitForEvent('download'), downloadCompatibility.click()]);
  assert.equal(shim.suggestedFilename(), 'token-compatibility.css');
  const [replacementsFile] = await Promise.all([
    page.waitForEvent('download'),
    replacementsButton.click(),
  ]);
  assert.equal(replacementsFile.suggestedFilename(), 'replacements.json');
  assert.deepEqual(JSON.parse(await readFile(await replacementsFile.path(), 'utf8')), {
    '--button-fill-old': '--button-fill',
  });
  console.log('PASS: download reviewed CLI migration mappings from version comparison');
  assert.equal(
    (await readFile(await shim.path(), 'utf8')).split('--button-fill-old: var(--button-fill);')
      .length,
    3,
  );
  console.log('PASS: review and download light and dark compatibility CSS for a removed name');
  for (const [label, filename] of [
    ['Download changelog', 'CHANGELOG.md'],
    ['Download migration guide', 'migration-1.0.0-to-1.1.0.md'],
  ]) {
    const [doc] = await Promise.all([page.waitForEvent('download'), themeButton(label)]);
    assert.equal(doc.suggestedFilename(), filename);
    const content = await readFile(await doc.path(), 'utf8');
    assert.ok(content.includes('1.0.0') && content.includes('1.1.0'));
  }
  console.log('PASS: download changelog and migration guide between selected snapshots');
  const reconcile = tokens.locator('.figma-reconcile');
  await reconcile.locator('summary').click();
  const remotePalette = {
    meta: {
      variableCollections: {
        c: {
          id: 'c',
          name: 'Tenaoshi',
          modes: [
            { modeId: 'l', name: 'Light' },
            { modeId: 'd', name: 'Dark' },
          ],
        },
      },
      variables: {
        a: {
          id: 'a',
          name: 'primitive/accent',
          variableCollectionId: 'c',
          resolvedType: 'COLOR',
          valuesByMode: { l: { r: 0, g: 1, b: 0, a: 1 }, d: { r: 0, g: 0, b: 1, a: 1 } },
        },
      },
    },
  };
  await reconcile.getByLabel('Figma local variables').setInputFiles({
    name: 'local.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(remotePalette)),
  });
  await themeButton('Compare variables');
  await reconcile.getByLabel('--accent:light').selectOption('figma');
  const outputSync = reconcile.getByRole('button', { name: 'Download sync export' });
  assert.ok(await outputSync.isDisabled());
  await reconcile.getByLabel('--accent:dark').selectOption('draft');
  const [syncFile] = await Promise.all([page.waitForEvent('download'), outputSync.click()]);
  assert.equal(
    JSON.parse(await readFile(await syncFile.path(), 'utf8')).variables[0].valuesByMode.light.g,
    1,
  );
  await reconcile.getByRole('button', { name: 'Apply to draft' }).click();
  assert.equal((await getProject()).tokens[0].light, 'custom:color:#00ff00');
  console.log('PASS: Figma conflict resolution and reviewed export with mixed mode choices');
  await themeButton('Review restore');
  await themeButton('Restore to draft');
  assert.equal((await getProject()).tokens[0].light, 'color:#123456');
  console.log('PASS: saved snapshot, Markdown release notes and review before restore');
  await exportDraft.click();
  const format = tokens.getByLabel('Format', { exact: true });
  const preview = tokens.getByLabel('Export preview');
  await format.selectOption('library');
  await tokens.locator('.token-export strong').filter({ hasText: 'package.json' }).waitFor();
  assert.equal(JSON.parse(await preview.inputValue()).private, true);
  await tokens.getByLabel('File', { exact: true }).selectOption({ label: 'tokens.css' });
  assert.match(await preview.inputValue(), /--button-fill: var\(--action\)/);
  const [libraryArchive] = await Promise.all([
    page.waitForEvent('download'),
    tokens.getByRole('button', { name: 'Download library ZIP' }).click(),
  ]);
  assert.equal(libraryArchive.suggestedFilename(), 'design-library.zip');
  assert.ok((await readFile(await libraryArchive.path())).includes('components.json'));
  console.log('PASS: export saved tokens into a private React library ZIP');
  await format.selectOption('package');
  const packageName = tokens.getByLabel('npm package name');
  await packageName.fill('../invalid');
  await tokens.getByText('Use a lowercase npm package name.').waitFor();
  assert.equal(await tokens.getByRole('button', { name: 'Download npm package ZIP' }).count(), 0);
  await packageName.fill('@example/tokens');
  await tokens.getByLabel('Package version', { exact: true }).fill('2.1.0');
  const manifest = JSON.parse(await preview.inputValue());
  assert.equal(manifest.name, '@example/tokens');
  assert.equal(manifest.version, '2.1.0');
  assert.equal(manifest.private, true);
  const [tokenPackage] = await Promise.all([
    page.waitForEvent('download'),
    tokens.getByRole('button', { name: 'Download npm package ZIP' }).click(),
  ]);
  assert.equal(tokenPackage.suggestedFilename(), 'design-tokens.zip');
  const packageBytes = await readFile(await tokenPackage.path());
  for (const name of ['index.js', 'index.d.ts', 'tokens.css', 'package.json'])
    assert.ok(packageBytes.includes(name));
  console.log('PASS: validate npm metadata and download a typed token package');
  await format.selectOption('react-package');
  await tokens.locator('.token-export strong').filter({ hasText: 'package.json' }).waitFor();
  assert.equal(JSON.parse(await preview.inputValue()).peerDependencies.react, '>=18');
  await tokens.getByLabel('File', { exact: true }).selectOption({ label: 'index.js' });
  assert.match(await preview.inputValue(), /export function ImpactLabel/);
  await tokens.getByRole('button', { name: 'Clear component selection' }).click();
  await tokens.getByText('Select components to build a package.').waitFor();
  assert.equal(await tokens.getByRole('button', { name: 'Download npm package ZIP' }).count(), 0);
  await tokens.getByLabel('Include Portable', { exact: true }).check();
  await tokens.locator('.token-export strong').filter({ hasText: 'index.js' }).waitFor();
  assert.match(await preview.inputValue(), /export function Portable/);
  assert.doesNotMatch(await preview.inputValue(), /ImpactLabel|ImpactPage/);
  console.log('PASS: review eligible exports and package only the selected React component');
  const [reactArchive] = await Promise.all([
    page.waitForEvent('download'),
    tokens.getByRole('button', { name: 'Download npm package ZIP' }).click(),
  ]);
  assert.equal(reactArchive.suggestedFilename(), 'react-components.zip');
  assert.ok((await readFile(await reactArchive.path())).includes('tokens.d.ts'));
  console.log('PASS: download reviewed native React wrappers with token subpaths');
  for (const framework of ['vue', 'svelte']) {
    await format.selectOption(framework + '-package');
    await tokens.locator('.token-export strong').filter({ hasText: 'package.json' }).waitFor();
    assert.ok(JSON.parse(await preview.inputValue()).peerDependencies[framework]);
    await tokens.getByLabel('Include ImpactLabel', { exact: true }).uncheck();
    await tokens.getByLabel('File', { exact: true }).selectOption({ label: 'index.js' });
    assert.match(await preview.inputValue(), /default as Portable/);
    assert.doesNotMatch(await preview.inputValue(), /ImpactLabel/);
    const [archive] = await Promise.all([
      page.waitForEvent('download'),
      tokens.getByRole('button', { name: 'Download npm package ZIP' }).click(),
    ]);
    assert.equal(archive.suggestedFilename(), framework + '-components.zip');
    const bytes = await readFile(await archive.path());
    assert.ok(bytes.includes('components/0.' + (framework === 'vue' ? 'js' : 'svelte')));
    assert.ok(bytes.includes('tokens.css'));
    console.log('PASS: reviewed component package for ' + framework);
  }
  await format.selectOption('public-site');
  await tokens.locator('.token-export strong').filter({ hasText: 'index.html' }).waitFor();
  const publicHtml = await preview.inputValue();
  assert.match(publicHtml, /Portable/);
  assert.doesNotMatch(publicHtml, /FixtureSection|Portable\.tsx/);
  const publicPage = await browser.newPage();
  try {
    await publicPage.setContent(publicHtml);
    await publicPage.getByLabel('PreviewBadge · tone', { exact: true }).selectOption('warm');
    assert.equal(
      await publicPage
        .locator('.variant-preview .light [data-sample]')
        .first()
        .evaluate((el) => getComputedStyle(el).color),
      'rgb(170, 51, 34)',
    );
    console.log('PASS: switch the public component variant without loading project code');
  } finally {
    await publicPage.close();
  }
  const [siteArchive] = await Promise.all([
    page.waitForEvent('download'),
    tokens.getByRole('button', { name: 'Download public site ZIP' }).click(),
  ]);
  assert.equal(siteArchive.suggestedFilename(), 'design-system-site.zip');
  const siteBytes = await readFile(await siteArchive.path());
  assert.ok(siteBytes.includes('index.html') && siteBytes.includes('tokens.css'));
  console.log('PASS: export public documentation without internal source locations');

  for (const [kind, filename, expected] of [
    ['css', 'tokens.css', '--button-fill: var(--action)'],
    ['tailwind', 'theme.css', '@theme inline'],
    ['tailwind3', 'tailwind.preset.json', 'var(--accent)'],
    ['tailwind3', 'tokens.css', '.dark'],
    ['shadcn', 'shadcn.css', '--tn-source-accent: #123456'],
    ['site', 'design-system.html', 'FixtureSection'],
    ['dtcg', 'light.tokens.json', '{semantic.--action}'],
    ['dtcg', 'dark.tokens.json', '{semantic.--action}'],
    ['typescript', 'tokens.ts', 'export const dark'],
    ['figma', 'figma-variables.json', 'VARIABLE_ALIAS'],
    ['html', 'tokens.html', 'background-color:#123456'],
    ['catalog', 'tokens.md', '--button-fill'],
    ['audit', 'token-audit.json', '--action'],
  ]) {
    // Split the batch to avoid Chromium dropping downloads during a rapid burst.
    if (filename === 'tokens.css' || filename === 'light.tokens.json')
      await new Promise((resolve) => setTimeout(resolve, 1100));
    if (filename === 'dark.tokens.json' || (kind === 'tailwind3' && filename === 'tokens.css'))
      await tokens.getByLabel('File', { exact: true }).selectOption('1');
    else await format.selectOption(kind);
    await tokens.locator('.token-export strong').filter({ hasText: filename }).waitFor();
    const output = await preview.inputValue();
    assert.ok(output.includes(expected), filename);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      tokens.getByRole('button', { name: 'Download file' }).click(),
    ]);
    assert.equal(download.suggestedFilename(), filename);
    assert.equal(await readFile(await download.path(), 'utf8'), output);
    if (kind === 'site') {
      const site = await browser.newPage();
      try {
        await site.setContent(output);
        const input = site.getByRole('searchbox');
        await input.fill('FixtureSection');
        assert.equal(await site.locator('#tokens').isVisible(), false);
        assert.ok(await site.locator('#components article:visible').count());
        await input.fill('--button-fill');
        assert.ok(await site.locator('#tokens article:visible').count());
        await site.getByLabel('Preview mode').selectOption('light');
        assert.equal(await site.locator('#tokens .pair .dark:visible').count(), 0);
        await site.locator('#tokens a[href="#token-action"]:visible').first().click();
        assert.equal(await input.inputValue(), '');
        await site.locator('#token-action').waitFor();
        await site.getByLabel('Token category').selectOption('color');
        await site.getByLabel('Preview mode').selectOption('dark');
        assert.ok(await site.locator('#tokens .pair .dark:visible').count());
        await site.setViewportSize({ width: 360, height: 720 });
        assert.ok(await site.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        console.log('PASS: offline site mode, category, alias navigation and mobile width');
      } finally {
        await site.close();
        await page.bringToFront();
      }
    }
    if (kind === 'audit') {
      await tokens.getByText('Governance rules', { exact: true }).click();
      await tokens.getByLabel('Naming convention').selectOption('kebab-case');
      await tokens.getByLabel('Deprecated token', { exact: true }).selectOption('--accent');
      await tokens.getByLabel('Replacement token', { exact: true }).selectOption('--action');
      await tokens.getByRole('button', { name: 'Mark deprecated' }).click();
      assert.equal(
        JSON.parse(await preview.inputValue()).policy.deprecated['--accent'],
        '--action',
      );
      await tokens.getByText('Temporary exceptions', { exact: true }).click();
      await tokens.getByLabel('Relative file path').fill('tokens.css');
      await tokens.getByLabel('CSS property').fill('color');
      await tokens.getByLabel('Exception reason').fill('Legacy header');
      await tokens.getByLabel('Valid through (UTC)').fill('2099-01-01');
      await tokens.getByRole('button', { name: 'Allow --accent' }).click();
      assert.equal(JSON.parse(await preview.inputValue()).policy.exceptions[0].property, 'color');
      await tokens.getByLabel('Policy JSON').fill('{');
      await tokens.getByText(/Invalid policy/).waitFor();
      assert.equal(await tokens.getByRole('button', { name: 'Download file' }).count(), 0);
      await tokens.getByLabel('Policy JSON').fill('');
    }
    if (kind === 'figma') {
      await tokens.getByText('Compare Figma variables', { exact: true }).click();
      await tokens.getByLabel('Local variables API response (JSON)').setInputFiles({
        name: 'local.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ meta: { variables: {}, variableCollections: {} } })),
      });
      await tokens.getByText('Mode value changes · 6', { exact: true }).waitFor();
    }
    if (kind === 'dtcg')
      assert.deepEqual(
        JSON.parse(output).primitive['--accent'].$value.components,
        (filename === 'light.tokens.json' ? [18, 52, 86] : [17, 34, 51]).map((n) => n / 255),
      );
    if (kind === 'css') {
      await frame.locator('body').evaluate((body, css) => {
        const style = document.createElement('style');
        style.textContent = css;
        const sample = document.createElement('div');
        sample.style.color = 'var(--button-fill)';
        body.append(style, sample);
        try {
          if (getComputedStyle(sample).color !== 'rgb(18, 52, 86)')
            throw Error('Light token failed');
          sample.dataset.theme = 'dark';
          if (getComputedStyle(sample).color !== 'rgb(17, 34, 51)')
            throw Error('Dark token failed');
        } finally {
          sample.remove();
          style.remove();
        }
      }, output);
    }
  }
  await tokens.getByLabel('Policy JSON').fill(
    JSON.stringify({
      naming: 'kebab-case',
      deprecated: { '--accent': '--action' },
      exceptions: [],
    }),
  );
  await themeButton('Use policy in draft');
  await themeButton('Save draft');
  await themeButton('Audit');
  await tokens.getByText('Policy violations: 1 · waived: 0').waitFor();
  await themeButton('Back to Organize');
  await transfer.locator('summary').first().click();
  const [savedProject] = await Promise.all([
    page.waitForEvent('download'),
    themeButton('Download project'),
  ]);
  assert.equal(
    JSON.parse(await readFile(await savedProject.path(), 'utf8')).policy.deprecated['--accent'],
    '--action',
  );
  await themeButton('Remove policy from draft');
  await themeButton('Save draft');
  await tokens.getByRole('button', { name: 'Saved', exact: true }).waitFor();
  console.log('PASS: saved policy, project export, in-editor audit and policy removal');
  console.log(
    'PASS: all 13 downloads match previews, site search, policy editing and light/dark CSS resolves',
  );
  await tokens.getByRole('button', { name: 'All tokens' }).click();
  const saved = await tool('analyze_design_tokens', {});
  assert.equal(saved.draft.length, 3);
  assert.equal(saved.draft[0].dark, 'color:#112233');
  const proposed = saved.draft.map((row, i) => (i === 2 ? { ...row, name: '--button-bg' } : row));
  await tool('propose_design_tokens', { revision: saved.revision, tokens: proposed });
  await organize();
  await tokens.getByRole('button', { name: 'Review proposal' }).click();
  await tokens.getByRole('button', { name: '--button-bg', exact: true }).click();
  assert.equal(await nameField.inputValue(), '--button-bg');
  await tokens.getByRole('button', { name: 'Discard changes' }).click();
  await tokens.getByRole('button', { name: 'Reject proposal' }).click();
  await tokens.getByRole('button', { name: 'Reject proposal' }).waitFor({ state: 'hidden' });
  await tokens.getByRole('button', { name: '--button-fill', exact: true }).click();
  assert.equal(await nameField.inputValue(), '--button-fill');
  assert.equal((await tool('analyze_design_tokens', {})).pending, false);
  console.log(
    'PASS: Organize scales, three levels, dark overrides, draft persistence and MCP rejection',
  );
  await tokens.getByRole('button', { name: 'Close' }).click();
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  console.log('PASS: read-only CSS token discovery, filtering and source locations');
  await chooseMenuItem(page, 'Design tokens');
  await organize();
  await refactor.locator('summary').first().click();
  await refactor.getByLabel('New token name').fill('--accent-renamed');
  await themeButton('Review CSS changes');
  await refactor.getByLabel('Diff for tokens.css').waitFor();
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  await themeButton('Apply CSS and stage draft');
  await tokens.getByRole('button', { name: '--accent-renamed', exact: true }).waitFor();
  assert.equal(
    await readFile(tokensFile, 'utf8'),
    tokenCss.replaceAll('--accent', '--accent-renamed'),
  );
  await themeButton('Discard changes');
  await themeButton('Close');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(
    await pollPreview(
      () => readFile(tokensFile, 'utf8'),
      (s) => s === tokenCss,
    ),
    tokenCss,
  );
  console.log('PASS: review CSS writeback, stage a draft, discard and undo source changes');
  const direct = {
    name: 'apply_permitted_token',
    arguments: { label: '--accent · tokens.css:1', value: '#abcdef' },
  };
  await rpc('tools/call', direct, true);
  async function grantToken() {
    await chooseMenuItem(page, 'Design tokens');
    await tokens.getByRole('button', { name: /--accent/ }).click();
    await tokens.getByText(/MCP permission/).click();
    await tokens.getByRole('button', { name: /Allow for 60/ }).click();
    await page.getByRole('button', { name: /Revoke MCP/ }).waitFor();
  }
  await grantToken();
  await page.getByRole('button', { name: /Revoke MCP/ }).click();
  await page.getByRole('button', { name: /Revoke MCP/ }).waitFor({ state: 'hidden' });
  await rpc('tools/call', direct, true);
  await grantToken();
  await page.reload();
  await heading.waitFor();
  await rpc('tools/call', direct, true);
  await grantToken();
  await rpc(
    'tools/call',
    { ...direct, arguments: { ...direct.arguments, label: '--other · tokens.css:1' } },
    true,
  );
  await writeFile(tokensFile, tokenCss + ' /* external */');
  await rpc('tools/call', direct, true);
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss + ' /* external */');
  await writeFile(tokensFile, tokenCss);
  await rpc('tools/call', direct, true);
  await grantToken();
  await rpc('tools/call', direct);
  await rpc('tools/call', direct, true);
  assert.match(await readFile(tokensFile, 'utf8'), /#abcdef/);
  await page.locator('.session-history summary').click();
  const historyPanel = page.getByLabel('Session history');
  await historyPanel.locator('pre').filter({ hasText: '#abcdef' }).waitFor();
  await historyPanel.getByRole('button', { name: /Start of available history/ }).click();
  await historyPanel.getByRole('button', { name: 'Restore selected point' }).click();
  await historyPanel
    .locator('[aria-current=step]')
    .filter({ hasText: 'Start of available history' })
    .waitFor();
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  await page.locator('.session-history summary').click();
  console.log('PASS: one-shot MCP write, saved diff and history jump');
  // The only consumer is the root itself. Inheriting --canvas must not
  // count body descendants as changed when their backgrounds stay clear.
  await chooseMenuItem(page, 'Design tokens');
  const canvasToken = tokens.getByRole('button', { name: /--canvas/ });
  const canvasRow = await canvasToken.elementHandle();
  await tokens.getByLabel('Filter tokens').fill('--canvas');
  await tokens.getByRole('button', { name: /--accent/ }).waitFor({ state: 'hidden' });
  assert.ok(await canvasToken.evaluate((row, original) => row === original, canvasRow));
  await canvasRow.dispose();
  await tokens.getByRole('button', { name: /--canvas/ }).click();
  await tokens.getByLabel('New value').fill('#443322');
  await tokens.getByRole('button', { name: 'Review change' }).click();
  const applyToken = tokens.getByRole('button', { name: 'Apply change', exact: true });
  const tokenDiff = tokens.getByLabel('Diff for tokens.css');
  await applyToken.waitFor();
  await tokenDiff.waitFor();
  assert.match(await tokenDiff.innerText(), /#443322/);
  await tokens.getByLabel('New value').fill('#445566');
  await applyToken.waitFor({ state: 'hidden' });
  await tokenDiff.waitFor({ state: 'hidden' });
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  await tokens.getByRole('button', { name: 'Review change' }).click();
  await tokenDiff.waitFor();
  assert.match(await tokenDiff.innerText(), /#445566/);
  await tokens.getByRole('button', { name: 'Compare page', exact: true }).click();
  const impact = tokens.locator('.impact-page');
  await impact.locator('.css-pair').waitFor();
  for (const [index, color] of ['rgb(17, 34, 51)', 'rgb(68, 85, 102)'].entries()) {
    assert.equal(
      await impact
        .locator('iframe')
        .nth(index)
        .contentFrame()
        .locator('html')
        .evaluate((el) => getComputedStyle(el).backgroundColor),
      color,
    );
  }
  assert.match(await impact.innerText(), /1 changed among/);
  assert.match(
    await impact.locator('li').innerText(),
    /html.*background-color.*rgb\(17, 34, 51\).*rgb\(68, 85, 102\)/,
  );
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  await tokens.getByRole('button', { name: 'Close', exact: true }).click();
  console.log('PASS: token used only by the root background');
  await heading.evaluate((el) => {
    const extra = document.createElement('aside');
    extra.style.cssText = '--accent: #ff0000; color: var(--accent)';
    extra.id = 'override';
    el.after(extra);
    const child = document.createElement('span');
    child.dataset.overflowFixture = '';
    child.hidden = true;
    child.style.cssText = 'position:absolute;top:0;left:0;width:160px;height:160px';
    el.append(child);
  });
  await page.getByRole('button', { name: 'Fixture heading', exact: true }).click();
  await frame.locator('h1[data-tenaoshi-selected]').waitFor();
  await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
  const shareMeasurements = page.getByRole('checkbox', { name: 'Share with MCP' });
  const activity = page.locator('.annotation-activity');
  const toggleActivity = activity.locator('summary');
  await toggleActivity.click();
  await activity.getByText('No submitted requests').waitFor();
  await activity.getByText(/Last MCP tool call:/).waitFor();
  await activity.getByText('Preview sharing off').waitFor();
  await shareMeasurements.check();
  await activity.getByText('One tab sharing').waitFor();
  await toggleActivity.click();
  async function targetArgs() {
    const { revision, instanceId } = await tool('get_selection', {});
    return { revision, instanceId };
  }
  const baseline = await tool('measure_selection', {
    ...(await targetArgs()),
    properties: ['color'],
  });
  assert.equal(baseline.values.color, 'rgb(18, 52, 86)');
  assert.ok(parseFloat(baseline.values['rect-width']) > 0);
  assert.doesNotMatch(JSON.stringify(baseline), /localhost|127\.0\.0\.1|App\.tsx/);
  const verifyColor = async (expected) =>
    tool('verify_selection', {
      ...(await targetArgs()),
      baselineId: baseline.baselineId,
      expected,
    });
  runDiagnostics.step('verify advisory visual changes');
  const originalHeadingStyle = await heading.getAttribute('style');
  await heading.evaluate((el) => {
    el.style.cssText +=
      ';width:100px;height:100px;position:relative;overflow:hidden;background-color:white;color:oklch(20% 0 0)';
    el.querySelector('[data-overflow-fixture]').hidden = false;
  });
  // The bridge refreshes the selected element on the next frame after a mutation.
  const settleVisualPreview = () =>
    heading.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
  const measureVisual = async () => {
    await settleVisualPreview();
    return tool('measure_selection', await targetArgs());
  };
  const verifyVisual = async (baselineId) => {
    await settleVisualPreview();
    return tool('verify_selection', { ...(await targetArgs()), baselineId });
  };
  const hidden = await measureVisual();
  await heading.evaluate((el) => {
    el.style.overflow = 'visible';
    el.style.color = 'oklch(98% 0 0)';
  });
  const exposed = await measureVisual();
  const visual = await verifyVisual(hidden.baselineId);
  assert.equal(visual.passed, true);
  const contrast = visual.visualChanges.find((row) => row.metric === 'contrastRatio');
  assert.ok(contrast.before > 4.5);
  assert.ok(contrast.after >= 1 && contrast.after < 1.2);
  assert.equal(contrast.status, 'regressed');
  await heading.evaluate((el) => {
    el.style.overflow = 'hidden';
  });
  const reclipped = await verifyVisual(exposed.baselineId);
  assert.equal(reclipped.passed, true);
  for (const metric of ['overflowX', 'overflowY']) {
    assert.deepEqual(
      visual.visualChanges.find((row) => row.metric === metric),
      {
        metric,
        before: 0,
        after: 60,
        delta: 60,
        status: 'regressed',
      },
    );
    assert.deepEqual(
      reclipped.visualChanges.find((row) => row.metric === metric),
      {
        metric,
        before: 60,
        after: 0,
        delta: -60,
        status: 'improved',
      },
    );
  }
  await heading.evaluate((el) => {
    el.style.color = 'rgb(255, 0, 0)';
  });
  const srgbRed = await measureVisual();
  await heading.evaluate((el) => {
    el.style.color = 'color(display-p3 1 0 0)';
  });
  const wideGamut = await verifyVisual(srgbRed.baselineId);
  const clippedContrast = wideGamut.visualChanges.find((row) => row.metric === 'contrastRatio');
  assert.equal(wideGamut.passed, true);
  assert.ok(Math.abs(clippedContrast.before - 4) < 0.01);
  assert.equal(clippedContrast.after, clippedContrast.before);
  assert.equal(clippedContrast.status, 'unchanged');
  await heading.evaluate((el, style) => {
    el.querySelector('[data-overflow-fixture]').hidden = true;
    if (style === null) el.removeAttribute('style');
    else el.setAttribute('style', style);
  }, originalHeadingStyle);
  for (const index of [0, 1]) {
    await chooseMenuItem(page, 'Design tokens');
    await tokens.getByRole('button', { name: /--accent/ }).click();
    await tokens.getByRole('combobox', { name: 'Apply to' }).selectOption({ index });
    await tokens.getByLabel('New value').fill('#abcdef');
    await tokens.getByRole('button', { name: 'Review change' }).click();
    await tokens.getByLabel('Diff for tokens.css').waitFor();
    if (index) await tokens.getByText(/Preview impact unverified/).waitFor();
    if (!index) {
      await tokens.getByRole('button', { name: 'Compare page', exact: true }).click();
      await tokens
        .locator('.impact-page li')
        .filter({ hasText: /h1.*color.*rgb\(18, 52, 86\).*rgb\(171, 205, 239\)/ })
        .waitFor();
      assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
      await tokens.getByRole('button', { name: 'Close comparison' }).click();
      assert.equal(await tokens.locator('iframe').count(), 0);
    }
    await tokens.getByText(/Source candidates at scan time · 1 name/).waitFor();
    assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
    assert.equal((await verifyColor()).passed, true);
    await tokens.getByRole('button', { name: 'Apply change' }).click();
    await tokens.waitFor({ state: 'hidden' });
    assert.equal(
      await readFile(tokensFile, 'utf8'),
      tokenCss.replace(index ? 'var(--accent)' : '#123456', '#abcdef'),
    );
    const activeApp = await (
      await page.locator('iframe[title="App preview"]').elementHandle()
    ).contentFrame();
    await activeApp.waitForFunction(
      () => getComputedStyle(document.querySelector('h1')).color === 'rgb(171, 205, 239)',
    );
    assert.equal(
      await frame.locator('#override').evaluate((el) => getComputedStyle(el).color),
      'rgb(255, 0, 0)',
    );
    assert.equal((await verifyColor()).passed, false);
    assert.equal((await verifyColor({ color: 'rgb(171, 205, 239)' })).passed, true);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await activeApp.waitForFunction(
      () => getComputedStyle(document.querySelector('h1')).color === 'rgb(18, 52, 86)',
    );
    assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
    // Undo clears the editor selection. Select the same live node again.
    await page.getByRole('button', { name: 'Fixture heading', exact: true }).click();
    await frame.locator('h1[data-tenaoshi-selected]').waitFor();
    assert.equal((await verifyColor()).passed, true);
  }
  await shareMeasurements.uncheck();
  await shareMeasurements.check();
  await assert.rejects(verifyColor(), /Baseline expired/);
  await shareMeasurements.uncheck();
  await page.getByRole('tab', { name: 'Properties', exact: true }).click();
  console.log(
    'PASS: MCP selection measurements before approval, after apply, Undo and sharing reset',
  );
  await frame.locator('#override').evaluate((el) => el.remove());
  console.log('PASS: shared and local token diff, live CSS and Undo');
  const padding = () => frame.locator('small').evaluate((el) => getComputedStyle(el).paddingTop);
  assert.equal(await padding(), '12px');
  for (const apply of [false, true]) {
    await chooseMenuItem(page, 'Design tokens');
    await tokens.getByRole('button', { name: /Replace CSS literals/ }).click();
    await tokens.getByLabel('CSS declaration').selectOption({ index: 1 });
    const review = tokens.getByRole('button', { name: 'Review change' });
    assert.ok(await review.isDisabled());
    assert.equal(
      await tokens
        .getByLabel('Existing token')
        .locator('option')
        .filter({ hasText: '--other-page' })
        .count(),
      0,
    );
    await tokens.getByLabel('Existing token').selectOption({ index: 2 });
    await review.click();
    await tokens.getByLabel('Diff for tokens.css').waitFor();
    await tokens
      .getByRole('button', { name: apply ? 'Apply change' : 'Close', exact: true })
      .click();
    await tokens.waitFor({ state: 'hidden' });
    assert.equal(
      await readFile(tokensFile, 'utf8'),
      apply ? tokenCss.replace('padding:12px', 'padding:var(--inset)') : tokenCss,
    );
  }
  await page.reload();
  await heading.waitFor();
  assert.equal(await padding(), '12px');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(
    await pollPreview(
      () => readFile(tokensFile, 'utf8'),
      (css) => css === tokenCss,
    ),
    tokenCss,
  );
  console.log('PASS: literal choice, cancellation, computed padding after reload and Undo');
  const margin = () => frame.locator('small').evaluate((el) => getComputedStyle(el).marginTop);
  assert.equal(await margin(), '7px');
  for (const apply of [false, true]) {
    await chooseMenuItem(page, 'Design tokens');
    await tokens.getByRole('button', { name: 'Find duplicate CSS' }).click();
    await tokens.getByText(/Read only ·/).waitFor();
    assert.ok(await tokens.getByRole('radio', { name: /unused/ }).isDisabled());
    const candidates = tokens.getByRole('radio');
    assert.equal(await candidates.count(), 22);
    assert.ok(
      await tokens.locator('.staged-review').evaluate((el) => el.scrollHeight > el.clientHeight),
    );
    await candidates.first().check();
    await tokens.getByRole('button', { name: 'Review change' }).click();
    const diff = tokens.getByLabel('Diff for tokens.css');
    await diff.waitFor();
    assert.ok(
      await diff.evaluate((el) => {
        const panel = el.closest('.staged-review').getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        return rect.top >= panel.top && rect.top < Math.min(panel.bottom, innerHeight);
      }),
      'The selected diff should be visible without scrolling',
    );
    assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
    await tokens
      .getByRole('button', { name: apply ? 'Apply change' : 'Close', exact: true })
      .click();
    await tokens.waitFor({ state: 'hidden' });
    assert.equal(
      await readFile(tokensFile, 'utf8'),
      apply ? tokenCss.replace('margin:7px;', '') : tokenCss,
    );
  }
  await page.reload();
  await heading.waitFor();
  assert.equal(await margin(), '7px');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(
    await pollPreview(
      () => readFile(tokensFile, 'utf8'),
      (css) => css === tokenCss,
    ),
    tokenCss,
  );
  console.log('PASS: CSS duplicate selection, cancellation, computed margin after reload and Undo');
  await chooseMenuItem(page, 'Design tokens');
  await organize();
  await tokens.getByRole('button', { name: /Scales/ }).click();
  await tokens.getByLabel('Token category').selectOption('spacing');
  await tokens
    .locator('.scale-line')
    .filter({ hasText: '12px' })
    .first()
    .getByRole('button')
    .click();
  await nameField.fill('--new-inset');
  await tokens.getByRole('button', { name: 'Save draft' }).click();
  await tokens.getByRole('button', { name: 'All tokens' }).click();
  await dashboard();
  await tokens.getByRole('heading', { name: 'Design System Dashboard' }).waitFor();
  const drift = tokens.locator('.token-drift');
  await drift.locator('summary').click();
  const [baselineDownload] = await Promise.all([
    page.waitForEvent('download'),
    drift.getByRole('button', { name: 'Download current baseline' }).click(),
  ]);
  await baselineDownload.saveAs(join(root, 'token-baseline.json'));
  await drift.locator('summary').click();
  const graph = tokens.locator('.token-graph');
  await graph.locator('summary').first().click();
  await graph.locator('select').selectOption('--accent');
  await graph.getByRole('button', { name: '--accent → --action → --button-fill' }).click();
  await graph.getByRole('checkbox').check();
  await graph.getByText(/--accent → --action → --button-fill · #112233/i).waitFor();
  const tokenTree = graph.locator('.token-graph-tree');
  await tokenTree.locator('[aria-current=step]').filter({ hasText: '--button-fill' }).waitFor();
  await tokenTree.getByRole('button', { name: '--accent', exact: true }).press('Enter');
  await tokenTree.locator('[aria-current=step]').filter({ hasText: '--accent' }).waitFor();
  await graph.locator('.token-impact-counts').waitFor();
  const impactPanel = graph.locator('.token-impact-components');
  await impactPanel.locator('summary').click();
  assert.match(await impactPanel.innerText(), /ImpactLabel → ImpactPage/);
  await impactPanel
    .getByRole('button', { name: 'Inspect impact · ImpactPage · Portable.tsx' })
    .click();
  const impactDetail = await impactPanel.locator('.impact-detail').innerText();
  assert.match(impactDetail, /ImpactLabel/);
  assert.match(impactDetail, /Portable\.tsx/);
  const [dependencyDownload] = await Promise.all([
    page.waitForEvent('download'),
    impactPanel.getByRole('button', { name: 'Download dependency graph' }).click(),
  ]);
  assert.equal(dependencyDownload.suggestedFilename(), 'design-dependencies.json');
  const dependencies = JSON.parse(await readFile(await dependencyDownload.path(), 'utf8'));
  assert.match(JSON.stringify(dependencies), /ImpactPage/);
  console.log('PASS: inspect consuming components and export dependency paths');
  console.log('PASS: trace the selected token through a JSX component to its consumer');
  console.log('PASS: dependency graph keyboard traversal and usage counts');
  await tokens.getByText(/Health score · [0-9]+ \/ 100/).waitFor();
  await graph.locator('summary').first().click();
  const quality = tokens.locator('.token-quality');
  await quality.locator('summary').click();
  assert.match(await quality.getByRole('button').first().innerText(), /points/);

  const tokenHistoryPanel = tokens.locator('.token-history');
  await tokenHistoryPanel.getByText('Design System History · 2', { exact: true }).click();
  await tokenHistoryPanel.getByLabel('Trend', { exact: true }).selectOption('health');
  await tokenHistoryPanel.getByRole('img', { name: 'Trend by snapshot · Health score' }).waitFor();
  await tokenHistoryPanel.getByLabel('Trend', { exact: true }).selectOption('adoption');
  await tokenHistoryPanel
    .getByRole('img', { name: 'Trend by snapshot · Component adoption' })
    .waitFor();
  console.log('PASS: component adoption chart in dashboard history');
  await tokenHistoryPanel.getByLabel('Trend', { exact: true }).selectOption('tokens');
  await tokenHistoryPanel.getByRole('img', { name: 'Trend by snapshot · Saved tokens' }).waitFor();
  assert.equal(
    await tokenHistoryPanel
      .getByRole('row', { name: /Saved tokens/ })
      .last()
      .locator('td')
      .last()
      .innerText(),
    '+4',
  );
  await tokenHistoryPanel.getByText('All records', { exact: true }).click();
  assert.equal(await tokenHistoryPanel.locator('.history-records tbody tr').count(), 2);
  console.log('PASS: dashboard history, unchanged refresh, trend selection and draft delta');
  const priority = quality.getByRole('button').first();
  const location = await priority.locator('small').innerText();
  const issueLabel = (await priority.innerText()).split(' · ')[0];
  await priority.click();
  const fileFilter = tokens.getByLabel('File', { exact: true });
  await fileFilter.waitFor();
  assert.equal(await fileFilter.inputValue(), location.replace(/:\d+:\d+$/, ''));
  assert.equal(
    await tokens
      .locator('.analysis-group strong')
      .filter({ hasText: issueLabel })
      .first()
      .innerText(),
    issueLabel,
  );
  assert.ok(await tokens.getByLabel(/^Findings ·/).inputValue());
  console.log('PASS: open ranked quality improvements in Audit with matching file and rule');
  await visit('Component catalog');
  await projectPlan.locator('summary').first().click();
  const [workspaceUpdate] = await Promise.all([
    page.waitForResponse(
      (response) => response.request().postData()?.includes('"save-design-workspace"') === true,
    ),
    projectPlan.getByRole('button', { name: 'Update workspace' }).click(),
  ]);
  assert.equal(workspaceUpdate.ok(), true);
  await visit('Organize');
  await transfer.locator('summary').first().click();
  const checkpoint = await getProject();
  await refactor.locator('summary').first().click();
  await refactor
    .getByLabel('Source token')
    .selectOption(checkpoint.tokens.find((t) => t.name === '--new-inset').id);
  await refactor.getByLabel('New token name').fill('--changed-inset');
  await refactor.getByRole('button', { name: 'Apply to draft' }).click();
  await transfer.getByRole('button', { name: 'Review workspace tokens' }).click();
  await importedDiff
    .getByText(/--changed-inset/)
    .first()
    .waitFor();
  assert.ok((await getProject()).tokens.some((t) => t.name === '--changed-inset'));
  // Downloading the draft closes the review.
  await transfer.getByRole('button', { name: 'Review workspace tokens' }).click();
  await transfer.getByRole('button', { name: 'Replace draft with project' }).click();
  assert.deepEqual(await getProject(), checkpoint);
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  console.log('PASS: review and restore workspace tokens without changing CSS');
  await dashboard();
  await tokens.getByRole('button', { name: /tokens.css/ }).click();
  assert.equal(await tokens.getByLabel('File', { exact: true }).inputValue(), 'tokens.css');
  await dashboard();
  await tokens.getByRole('button', { name: /Use a token/ }).click();
  await tokens.getByRole('option', { name: /Use a token/ }).waitFor({ state: 'attached' });
  assert.equal(await tokens.locator('.token-analysis select').first().inputValue(), 'literal');
  console.log('PASS: Dashboard before and after save, refresh, file and rule drill-down');
  await tokens.getByRole('progressbar', { name: 'Token coverage', exact: true }).waitFor();
  await tokens.getByText('--new-inset', { exact: false }).last().waitFor();
  await tokens.getByRole('button', { name: /Component candidates/ }).click();
  await tokens.getByText('Matching JSX elements and variants').waitFor();
  await tokens.getByRole('button', { name: 'Back to Organize' }).click();
  await tokens.getByRole('button', { name: 'Migrate', exact: true }).click();
  const migrationType = tokens.getByLabel('Migration type', { exact: true });
  await migrationType.selectOption('variable');
  await tokens.getByLabel('Old CSS variable').fill('--action');
  await tokens.getByLabel('Saved replacement').selectOption('--accent');
  await themeButton('Review reference edits');
  await tokens
    .getByLabel('Diff for Portable.tsx')
    .waitFor()
    .catch(async (error) => {
      throw Error(error.message + ' ' + (await tokens.innerText()).slice(-1000));
    });
  await tokens.getByLabel('Include JSX and TSX inline styles').uncheck();
  assert.equal(await tokens.getByRole('button', { name: 'Apply reference edits' }).count(), 0);
  await migrationType.selectOption('prop');
  await tokens
    .getByRole('combobox', { name: 'Public component', exact: true })
    .selectOption({ label: 'ImpactLabel · Portable.tsx' });
  await tokens.getByLabel('Current prop', { exact: true }).fill('tone');
  await tokens.getByLabel('New prop', { exact: true }).fill('intent');
  await tokens.getByLabel('Current variant', { exact: true }).fill('danger');
  await tokens.getByLabel('New variant', { exact: true }).fill('critical');
  await themeButton('Review reference edits');
  await tokens
    .getByLabel('Diff for Portable.tsx')
    .waitFor()
    .catch(async (error) => {
      throw Error(error.message + ' ' + (await tokens.innerText()).slice(-1000));
    });
  assert.match(await readFile(join(root, 'Portable.tsx'), 'utf8'), /tone="danger"/);
  console.log('PASS: review JSX reference and prop migrations and invalidate stale choices');
  // Exercise both ambiguous and empty results without changing the saved fixture draft.
  let showAdvice = false;
  let emptyScan = false;
  const migrationFixture = async (route) => {
    if (!route.request().postData()?.includes('"scan-token-migration"')) return route.fallback();
    const site = {
      file: 'choices.css',
      line: 1,
      selector: '.card',
      property: 'gap',
      before: '8px',
      important: false,
      options: ['--space'],
    };
    const light = { value: '8px' };
    const dark = { value: '12px' };
    return route.fulfill({
      json: {
        snapshot: 'fixture',
        advice: showAdvice ? [{ index: 1, name: '--inset', reason: 'Panel padding' }] : [],
        destinations: ['choices.css'],
        sites: emptyScan ? [] : [site, { ...site, line: 2, options: ['--space', '--inset'] }],
        targets: [
          { name: '--space', level: 'primitive', light, dark },
          {
            name: '--inset',
            level: 'semantic',
            light: { ...light, ref: '--space' },
            dark: { ...dark, ref: '--space' },
          },
        ],
        excluded: { duplicate: 2, unmatched: 1, dynamic: 0, context: 0, modules: 0 },
      },
    });
  };
  await page.route('**/*', migrationFixture);
  await migrationType.selectOption('literal');
  const choices = tokens.locator('.token-migration fieldset').filter({ hasText: 'choices.css' });
  const inputs = choices.locator('select');
  // Unambiguous matches start selected. The list stays closed until someone needs it.
  await inputs.first().waitFor({ state: 'attached' });
  assert.equal(await inputs.first().isVisible(), false);
  await tokens.getByText('Choose what to replace · 1 of 2').click();
  assert.ok(await choices.getByRole('checkbox').isChecked());
  assert.equal(await inputs.first().inputValue(), '0');
  assert.equal(await inputs.last().inputValue(), '-1');
  await choices.getByText('Compare 2 targets').click();
  await choices.getByText('--space → 12px', { exact: true }).waitFor();
  showAdvice = true;
  await tokens.getByText('Refresh AI suggestions').click();
  await choices.getByText(/Panel padding/).waitFor();
  assert.equal(await inputs.last().inputValue(), '-1');
  await choices.getByRole('button', { name: 'Use --inset' }).click();
  showAdvice = false;
  await choices.getByRole('checkbox').uncheck();
  assert.equal(await inputs.last().inputValue(), '1');
  await migrationType.selectOption('variable');
  emptyScan = true;
  await migrationType.selectOption('literal');
  await tokens.getByText('Why some styles were skipped').click();
  await tokens.getByText('Duplicate declaration · 2').waitFor();
  await migrationType.selectOption('variable');
  await page.unroute('**/*', migrationFixture);
  console.log(
    'PASS: choose ambiguous migration targets individually and inspect empty scan reasons',
  );
  await migrationType.selectOption('literal');
  await tokens.getByLabel('Diff for tokens.css').waitFor();
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  const coverage = async (name) =>
    Number(await tokens.getByRole('progressbar', { name, exact: true }).getAttribute('value'));
  assert.equal(await coverage('After'), (await coverage('Before')) + 1);
  await tokens.getByRole('button', { name: 'Compare CSS' }).click();
  await tokens.locator('iframe[title="After CSS"]').waitFor();
  for (const [label, expected] of [
    ['Before', ''],
    ['After', '12px'],
  ]) {
    const sample = tokens
      .frameLocator('iframe[title="' + label + ' CSS"]')
      .locator('small')
      .first();
    assert.equal(
      await sample.evaluate((el) => getComputedStyle(el).getPropertyValue('--new-inset').trim()),
      expected,
    );
  }
  await tokens.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await tokens.waitFor({ state: 'hidden' });
  assert.match(await readFile(tokensFile, 'utf8'), /padding:var\(--new-inset, 12px\)/);
  await chooseMenuItem(page, 'Design tokens');
  await dashboard();
  await drift.locator('summary').first().click();
  await drift.getByText(/Resolved findings · [1-9]/).waitFor();
  const [adoption] = await Promise.all([
    page.waitForEvent('download'),
    tokens.getByRole('button', { name: 'Download adoption report (HTML)' }).click(),
  ]);
  const reportHtml = await readFile(await adoption.path(), 'utf8');
  assert.match(reportHtml, /Recorded progress/);
  assert.match(reportHtml, /Change from baseline/);
  await rm(join(root, 'token-baseline.json'));
  await tokenHistoryPanel.getByText('Design System History · 3', { exact: true }).click();
  const compareHistory = tokenHistoryPanel.getByLabel('Compare latest with');
  assert.equal(await compareHistory.inputValue(), '1');
  const findingDelta = tokenHistoryPanel
    .getByRole('row', { name: /Findings/ })
    .locator('td')
    .last();
  assert.equal(await findingDelta.innerText(), '-1');
  await compareHistory.selectOption('0');
  assert.equal(await findingDelta.innerText(), '—');
  await tokens.getByRole('button', { name: 'Close', exact: true }).click();
  await tokens.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(
    await pollPreview(
      () => readFile(tokensFile, 'utf8'),
      (css) => css === tokenCss,
    ),
    tokenCss,
  );
  console.log('PASS: draft migration, isolated CSS comparison, apply and Undo');

  await chooseMenuItem(page, 'Design tokens');
  await dashboard();
  await tokens.getByRole('button', { name: /Component candidates/ }).click();
  await tokens.locator('summary').filter({ hasText: 'class=action' }).click();
  const checks = tokens.getByRole('checkbox', { name: /Repeated.tsx/ });
  await checks.nth(0).check();
  await checks.nth(1).check();
  await tokens.getByLabel('React component name').fill('ActionButton');
  await tokens.getByRole('button', { name: 'Review extraction' }).click();
  await tokens.getByLabel('Diff for Repeated.tsx').waitFor();
  assert.equal(await readFile(repeatedFile, 'utf8'), repeated);
  await tokens.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await tokens.waitFor({ state: 'hidden' });
  assert.ok(
    (await readFile(repeatedFile, 'utf8')).includes(
      '<ActionButton>Save</ActionButton><ActionButton>Cancel</ActionButton>',
    ),
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(
    await pollPreview(
      () => readFile(repeatedFile, 'utf8'),
      (v) => v === repeated,
    ),
    repeated,
  );
  console.log('PASS: Dashboard component extraction, source review and Undo');

  const variantFile = join(root, 'Variants.tsx');
  const variantSource =
    'export const Demo=()=> <><button style={{color:"red",padding:8,gap:4}}>Delete</button><button style={{color:"blue",padding:8,gap:4}}>Save</button></>';
  await writeFile(variantFile, variantSource);
  await chooseMenuItem(page, 'Design tokens');
  await dashboard();
  await tokens.getByRole('button', { name: /Component candidates/ }).click();
  const group = tokens.locator('details').filter({ hasText: 'color=…' }).first();
  await group.locator('summary').click();
  await group.getByRole('checkbox').nth(0).check();
  await group.getByRole('checkbox').nth(1).check();
  await group.getByLabel('React component name').fill('ChoiceButton');
  await group.getByLabel('Variant prop').selectOption('tone');
  await group.getByLabel('Variant name for red').fill('danger');
  await group.getByLabel('Variant name for blue').fill('danger');
  const reviewVariant = group.getByRole('button', { name: 'Review extraction' });
  assert.ok(await reviewVariant.isDisabled());
  await group.getByLabel('Variant name for blue').fill('primary');
  await reviewVariant.click();
  await group.getByLabel('Diff for Variants.tsx').waitFor();
  assert.equal(await readFile(variantFile, 'utf8'), variantSource);
  await group.getByRole('button', { name: 'Apply changes' }).click();
  await tokens.waitFor({ state: 'hidden' });
  assert.ok(
    (await readFile(variantFile, 'utf8')).includes(
      '<ChoiceButton tone="danger">Delete</ChoiceButton><ChoiceButton tone="primary">Save</ChoiceButton>',
    ),
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(
    await pollPreview(
      () => readFile(variantFile, 'utf8'),
      (v) => v === variantSource,
    ),
    variantSource,
  );
  await rm(variantFile);
  console.log('PASS: named component variants, duplicate names, diff, apply and Undo');

  const matrix =
    '"use client";\nexport const Demo=()=> <>' +
    ['red', 'blue']
      .flatMap((c) =>
        [8, 16].map(
          (x) => '<button style={{color:"' + c + '",padding:' + x + ',gap:4}}>Go</button>',
        ),
      )
      .join('') +
    '</>';
  await writeFile(variantFile, matrix);
  await chooseMenuItem(page, 'Design tokens');
  await dashboard();
  await tokens.getByRole('button', { name: /Component candidates/ }).click();
  const pair = tokens.locator('details').filter({ hasText: 'color=… · padding=…' }).first();
  await pair.locator('summary').click();
  for (let i = 0; i < 4; i++)
    await pair
      .getByRole('checkbox', { name: /Variants.tsx/ })
      .nth(i)
      .check();
  await pair.getByLabel('React component name').fill('LibraryButton');
  await pair.getByLabel('Variant prop', { exact: true }).selectOption('tone');
  for (const [value, label] of [
    ['red', 'danger'],
    ['blue', 'primary'],
    ['8px', 'sm'],
    ['16px', 'lg'],
  ])
    await pair.getByLabel('Variant name for ' + value).fill(label);
  await pair.getByLabel('Export to a separate file').check();
  await pair.getByRole('button', { name: 'Review extraction' }).click();
  await pair.getByLabel('Diff for LibraryButton.tsx').waitFor();
  await pair.getByRole('button', { name: 'Apply changes' }).click();
  await tokens.waitFor({ state: 'hidden' });
  const libraryFile = join(root, 'LibraryButton.tsx');
  assert.ok((await readFile(libraryFile, 'utf8')).includes('export function LibraryButton'));
  assert.ok(
    (await readFile(variantFile, 'utf8')).includes('<LibraryButton tone="primary" size="lg">'),
  );
  await writeFile(
    join(root, 'Pair.tsx'),
    'function PairOne(){return <i>ok</i>} function PairTwo(){return <i>ok</i>} export function PairParent(){return <><PairOne/><PairTwo/></>}',
  );
  await writeFile(
    join(root, 'Legacy.tsx'),
    'export const Legacy=()=> <><button style={{color:"blue",padding:16,gap:4}}>Legacy</button></>',
  );
  await chooseMenuItem(page, 'Design tokens');
  await dashboard();
  const explorer = tokens.locator('.component-explorer');
  await explorer.locator('summary').first().click();
  await explorer.getByLabel('Find a component').fill('FixtureSection');
  const pixelPanel = explorer.locator('.visual-regression-review');
  await pixelPanel.locator('summary').click();
  for (const label of ['Before PNG', 'After PNG']) {
    const data = await page.evaluate((after) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 2;
      const ctx = canvas.getContext('2d');
      ctx.fillRect(0, 0, 2, 2);
      if (after) {
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, 1, 1);
      }
      return canvas.toDataURL().split(',')[1];
    }, label === 'After PNG');
    await pixelPanel.locator('input[aria-label="' + label + '"]').setInputFiles({
      name: 'capture.png',
      mimeType: 'image/png',
      buffer: Buffer.from(data, 'base64'),
    });
  }
  await pixelPanel.getByText('Changed pixels · 1/4 (25%)', { exact: true }).waitFor();
  await pixelPanel.getByRole('img', { name: 'Pixel differences' }).waitFor();
  await pixelPanel.getByRole('button', { name: 'Clear images' }).click();
  await pixelPanel.locator('summary').click();
  console.log('PASS: local PNG comparison identifies one changed pixel out of four');
  const suggestions = explorer.locator('.component-standardization');
  await suggestions.locator('summary').first().click();
  await suggestions.getByText('PairOne ↔ PairTwo').click();
  assert.match(await suggestions.innerText(), /Identical function bodies/);
  const pairFile = join(root, 'Pair.tsx');
  const originalPair = await readFile(pairFile, 'utf8');
  await suggestions.getByLabel('Shared component name').fill('SharedPair');
  await suggestions.getByRole('button', { name: 'Review consolidation diff' }).click();
  await suggestions.getByLabel('Diff for Pair.tsx').waitFor();
  assert.equal(await readFile(pairFile, 'utf8'), originalPair);
  await suggestions.getByRole('button', { name: 'Apply consolidation' }).click();
  await tokens.waitFor({ state: 'hidden' });
  assert.match(await readFile(pairFile, 'utf8'), /<SharedPair\/><SharedPair\/>/);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(
    await pollPreview(
      () => readFile(pairFile, 'utf8'),
      (v) => v === originalPair,
    ),
    originalPair,
  );
  console.log('PASS: review, apply and undo local component consolidation');
  const variantsSource =
    'function BluePill(){return <span className="pill" style={{color:"blue"}}>Info</span>} function RedPill(){return <span className="pill" style={{color:"red"}}>Info</span>} export function Pills(){return <><BluePill/><RedPill/></>}';
  const crossSource = 'export function OldBadge(){return <em>Hi</em>}';
  const consumerSource =
    'import {OldBadge} from "./OldBadge"; export function UsesBadge(){return <OldBadge/>}';
  await writeFile(join(root, 'NewBadge.tsx'), 'export function NewBadge(){return <em>Hi</em>}');
  await writeFile(join(root, 'OldBadge.tsx'), crossSource);
  await writeFile(join(root, 'UsesBadge.tsx'), consumerSource);
  await writeFile(join(root, 'Pills.tsx'), variantsSource);
  const gridNames = ['BlueSmall', 'BlueLarge', 'RedSmall', 'RedLarge'];
  const gridSource =
    gridNames
      .map(
        (name, i) =>
          'function ' +
          name +
          '(){return <span className="pill" style={{color:"' +
          (i < 2 ? 'blue' : 'red') +
          '",padding:' +
          (i % 2 ? 8 : 4) +
          ',gap:2}}>Info</span>}',
      )
      .join(' ') +
    ' export function GridPage(){return <><BlueSmall/><BlueLarge/><RedSmall/><RedLarge/></>}';
  await writeFile(join(root, 'GridPills.tsx'), gridSource);
  for (const [label, file, originalText, match] of [
    ['NewBadge ↔ OldBadge', 'OldBadge.tsx', crossSource, /NewBadge as OldBadge/],
    ['BluePill ↔ RedPill', 'Pills.tsx', variantsSource, /SharedPill intent="danger"/],
    ['Two-axis variant', 'GridPills.tsx', gridSource, /GridPill tone="blue" size="sm"/],
  ]) {
    await chooseMenuItem(page, 'Design tokens');
    await dashboard();
    await explorer.locator('summary').first().click();
    await suggestions.locator('summary').first().click();
    const entry = suggestions.locator('details').filter({ hasText: label });
    await entry.locator('summary').first().click();
    if (file === 'Pills.tsx') {
      await entry.getByLabel('Variant component name').fill('SharedPill');
      assert.equal(await entry.getByLabel('Axis 1', { exact: true }).inputValue(), 'tone');
      await entry.getByLabel('Axis 1', { exact: true }).fill('intent');
      await entry.getByLabel('Axis 1 value 2').fill('danger');
    }
    if (file === 'GridPills.tsx') await entry.getByLabel('Variant component name').fill('GridPill');
    await entry.getByRole('button', { name: 'Review consolidation diff' }).click();
    await entry.getByLabel('Diff for ' + file).waitFor();
    await entry.getByRole('button', { name: 'Apply consolidation' }).click();
    await tokens.waitFor({ state: 'hidden' });
    assert.match(await readFile(join(root, file), 'utf8'), match);
    if (file === 'OldBadge.tsx')
      assert.match(await readFile(join(root, 'UsesBadge.tsx'), 'utf8'), /NewBadge as OldBadge/);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.equal(
      await pollPreview(
        () => readFile(join(root, file), 'utf8'),
        (value) => value === originalText,
      ),
      originalText,
    );
    assert.equal(await readFile(join(root, 'UsesBadge.tsx'), 'utf8'), consumerSource);
    console.log('PASS: review, apply and undo ' + label);
  }
  for (const file of [
    'NewBadge.tsx',
    'OldBadge.tsx',
    'UsesBadge.tsx',
    'Pills.tsx',
    'GridPills.tsx',
  ])
    await rm(join(root, file));
  await chooseMenuItem(page, 'Design tokens');
  await dashboard();
  await explorer.locator('summary').first().click();
  await explorer.getByLabel('Find a component').fill('PairOne');
  const dependencyPanel = explorer.locator('.component-graph');
  await dependencyPanel.locator('summary').click();
  await dependencyPanel.getByRole('button', { name: 'PairParent' }).click();
  await dependencyPanel.getByRole('button', { name: 'PairTwo' }).waitFor();
  await dependencyPanel.locator('summary').click();
  await explorer.getByLabel('Find a component').fill('FixtureSection');
  console.log('PASS: navigate from child to parent and inspect sibling dependencies');
  const rulesPanel = explorer.locator('.component-governance');
  await rulesPanel.locator('summary').click();
  await rulesPanel
    .getByLabel('Rules JSON')
    .fill(JSON.stringify({ version: 1, deprecated: { LibraryButton: 'Button' } }));
  assert.equal(await rulesPanel.locator('li').count(), 4);
  assert.match(await rulesPanel.innerText(), /LibraryButton → Button/);
  const planner = explorer.locator('.migration-planner');
  await planner.locator('summary').first().click();
  await planner.getByRole('checkbox').first().check();
  const [planFile] = await Promise.all([
    page.waitForEvent('download'),
    planner.getByRole('button', { name: 'Download migration plan' }).click(),
  ]);
  const planData = JSON.parse(await readFile(await planFile.path(), 'utf8'));
  assert.equal(planData.tasks[0].component.name, 'LibraryButton');
  assert.equal(planData.tasks[0].reviewed, true);
  await planner.getByRole('checkbox').first().uncheck();
  await rulesPanel.getByLabel('Rules JSON').fill('{"version":1,"pascalCase":true}');
  await planner.getByLabel('Restore migration plan').setInputFiles({
    name: 'migration-plan.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(planData)),
  });
  await planner.getByText('Restored migration plan', { exact: true }).waitFor();
  assert.equal(await planner.getByRole('checkbox').first().isChecked(), true);
  assert.match(await rulesPanel.getByLabel('Rules JSON').inputValue(), /LibraryButton/);
  console.log('PASS: restore migration rules and review state');
  await planner.locator('summary').first().click();
  console.log('PASS: review a prioritized deprecation and export the migration plan');
  await rulesPanel.locator('summary').click();
  console.log('PASS: inspect consolidation candidates and deprecated references');
  const actualSection = frame.locator('section').first();
  const initialBackground = await actualSection.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  await explorer.getByLabel('backgroundColor', { exact: true }).selectOption('--accent');
  await explorer.getByRole('button', { name: 'Preview on current page' }).click();
  await explorer.getByText(/Visible matches: 1 /).waitFor();
  assert.equal(
    await actualSection.evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgb(18, 52, 86)',
  );
  await explorer.getByRole('button', { name: 'Stop preview' }).click();
  assert.equal(
    await pollPreview(
      () => actualSection.evaluate((el) => getComputedStyle(el).backgroundColor),
      (v) => v === initialBackground,
    ),
    initialBackground,
  );
  await explorer.getByLabel('Find a component').fill('LibraryButton');
  await explorer.getByText('Template references · 4', { exact: true }).waitFor();
  await explorer.getByLabel('Usage filter').selectOption('candidates');
  const apiPanel = explorer.locator('.component-api');
  await apiPanel.locator('summary').click();
  assert.match(await apiPanel.innerText(), /tone/);
  assert.match(await apiPanel.innerText(), /size/);
  await apiPanel.locator('summary').click();
  console.log('PASS: component API exposes both extracted variant props');
  const adoptionPanel = explorer.locator('.component-adoption');
  await adoptionPanel.locator('summary').first().click();
  assert.match(await adoptionPanel.innerText(), /80%/);
  assert.match(await adoptionPanel.innerText(), /Legacy\.tsx:1/);
  await explorer.getByLabel('Usage filter').selectOption('all');
  console.log('PASS: component adoption includes four uses and one native candidate');
  const [storyDownload] = await Promise.all([
    page.waitForEvent('download'),
    explorer.getByRole('button', { name: 'Download Storybook stories' }).click(),
  ]);
  assert.equal(storyDownload.suggestedFilename(), 'LibraryButton.stories.tsx');
  const story = await readFile(await storyDownload.path(), 'utf8');
  for (const marker of [
    'import { LibraryButton as Component } from "./LibraryButton"',
    'export const Default',
    '"tone"',
    '"size"',
  ])
    assert.ok(story.includes(marker), marker);
  console.log('PASS: Storybook CSF download for extracted two-axis component');

  await explorer.getByLabel('tone', { exact: true }).selectOption('primary');
  await explorer.getByLabel('size', { exact: true }).selectOption('lg');
  const playground = explorer.locator('.component-playground');
  const example = playground.locator('code').first();
  assert.match(await example.innerText(), /tone="primary"/);
  assert.match(await example.innerText(), /size="lg"/);
  await playground.getByText('Matching variant uses · 1', { exact: true }).waitFor();
  await playground.getByRole('button', { name: 'Reset playground' }).click();
  await explorer.getByLabel('tone', { exact: true }).selectOption('primary');
  await explorer.getByLabel('size', { exact: true }).selectOption('lg');
  console.log('PASS: JSX playground matches selected variant combination and resets controls');
  const sample = explorer.locator('.component-sample span');
  assert.equal(await sample.evaluate((el) => el.style.padding), '16px');
  assert.equal(await sample.evaluate((el) => el.style.color), 'blue');
  await explorer.getByLabel('color', { exact: true }).selectOption('--accent');
  await explorer.getByLabel('Dark', { exact: true }).check();
  assert.equal(await sample.evaluate((el) => getComputedStyle(el).color), 'rgb(17, 34, 51)');
  const [docDownload] = await Promise.all([
    page.waitForEvent('download'),
    explorer.getByRole('button', { name: 'Download component documentation' }).click(),
  ]);
  assert.match(await readFile(await docDownload.path(), 'utf8'), /## LibraryButton/);
  console.log('PASS: catalog, JSX usage map, variant and token playground, Markdown download');
  const legacyFile = join(root, 'Legacy.tsx');
  const legacySource = await readFile(legacyFile, 'utf8');
  await explorer.getByLabel('Find a component').fill('PreviewBadge');
  const addSample = explorer.getByRole('button', { name: 'Add to composition' });
  await addSample.click();
  await addSample.click();
  const composition = explorer.locator('.playground-composition');
  await composition.getByLabel('Composition · tone', { exact: true }).selectOption('warm');
  const colors = () =>
    composition
      .locator('.component-sample > span')
      .evaluateAll((nodes) => nodes.map((n) => getComputedStyle(n).color));
  assert.deepEqual(await colors(), ['rgb(18, 52, 86)', 'rgb(170, 51, 34)']);
  await composition.getByRole('button', { name: 'Move earlier' }).click();
  assert.deepEqual(await colors(), ['rgb(170, 51, 34)', 'rgb(18, 52, 86)']);
  async function cancelDiscard(action) {
    let prompt;
    page.once('dialog', async (dialog) => {
      prompt = dialog.message();
      await dialog.dismiss();
    });
    await action();
    await composition.waitFor();
    assert.equal(prompt, 'Discard unsaved composition changes?');
  }
  await cancelDiscard(() =>
    navigation.getByRole('button', { name: 'Workspace · History' }).click(),
  );
  await cancelDiscard(() => page.keyboard.press('Escape'));
  await cancelDiscard(() =>
    tokens.getByRole('button', { name: 'Close', exact: true }).first().click(),
  );
  assert.deepEqual(await colors(), ['rgb(170, 51, 34)', 'rgb(18, 52, 86)']);
  const [savedComposition] = await Promise.all([
    page.waitForEvent('download'),
    explorer.getByRole('button', { name: 'Save composition' }).click(),
  ]);
  const [htmlComposition] = await Promise.all([
    page.waitForEvent('download'),
    explorer.getByRole('button', { name: 'Export composition HTML' }).click(),
  ]);
  assert.equal(savedComposition.suggestedFilename(), 'composition.json');
  assert.equal(htmlComposition.suggestedFilename(), 'composition.html');
  const staticPreview = await readFile(await htmlComposition.path(), 'utf8');
  assert.doesNotMatch(staticPreview, /Portable\.tsx|<script/i);
  assert.match(staticPreview, /#aa3322[\s\S]*#123456/);
  const removeSample = composition.getByRole('button', { name: 'Remove from composition' });
  const restoreSample = async () =>
    explorer.getByLabel('Restore composition').setInputFiles({
      name: 'composition.json',
      mimeType: 'application/json',
      buffer: await readFile(await savedComposition.path()),
    });
  const restoreAndWait = async () => {
    await restoreSample();
    await explorer.getByRole('button', { name: 'Save composition' }).click({ trial: true });
  };
  let promptedAfterSave = false;
  const unexpectedPrompt = async (dialog) => {
    promptedAfterSave = true;
    await dialog.dismiss();
  };
  page.on('dialog', unexpectedPrompt);
  await restoreAndWait();
  page.off('dialog', unexpectedPrompt);
  assert.equal(promptedAfterSave, false);
  await removeSample.click();
  await cancelDiscard(restoreAndWait);
  assert.equal((await colors()).length, 1);
  await explorer.getByLabel('Restore composition').setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{}'),
  });
  await explorer.getByText(/Check the composition file/).waitFor();
  assert.equal((await colors()).length, 1);
  console.log(
    'PASS: retain unsaved compositions on canceled navigation, close, Escape and restore',
  );
  await removeSample.click();
  await composition.waitFor({ state: 'detached' });
  await restoreSample();
  await composition.waitFor();
  assert.deepEqual(await colors(), ['rgb(170, 51, 34)', 'rgb(18, 52, 86)']);
  await removeSample.click();
  await removeSample.click();
  await composition.waitFor({ state: 'detached' });
  console.log('PASS: save, restore and export an isolated static composition');
  await explorer.getByLabel('Find a component').fill('LibraryButton');
  console.log('PASS: compose independent samples, change variants, reorder and remove');
  const legacySite = adoptionPanel.getByRole('checkbox', { name: /Legacy\.tsx:1/ });
  assert.equal(await adoptionPanel.count(), 1);
  if (!(await adoptionPanel.evaluate((el) => el.open)))
    await adoptionPanel.locator('summary').first().click();
  await legacySite.check();
  await adoptionPanel.getByRole('button', { name: 'Review component migration' }).click();
  await adoptionPanel.getByLabel('Diff for Legacy.tsx').waitFor();
  assert.equal(await readFile(legacyFile, 'utf8'), legacySource);
  await legacySite.uncheck();
  assert.equal(await adoptionPanel.getByLabel('Diff for Legacy.tsx').count(), 0);
  await legacySite.check();
  await adoptionPanel.getByRole('button', { name: 'Review component migration' }).click();
  await adoptionPanel.getByRole('button', { name: 'Apply component migration' }).click();
  await tokens.waitFor({ state: 'hidden' });
  const migratedLegacy = await readFile(legacyFile, 'utf8');
  assert.match(migratedLegacy, /import \{ LibraryButton \} from ["']\.\/LibraryButton["']/);
  assert.match(migratedLegacy, /<LibraryButton tone="primary" size="lg">Legacy<\/LibraryButton>/);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(
    await pollPreview(
      () => readFile(legacyFile, 'utf8'),
      (s) => s === legacySource,
    ),
    legacySource,
  );
  console.log('PASS: migrate native JSX to a two-axis component, invalidate review and undo');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(
    await pollPreview(
      () => readFile(variantFile, 'utf8'),
      (v) => v === matrix,
    ),
    matrix,
  );
  assert.equal(await readFile(libraryFile, 'utf8'), '');
  await rm(join(root, 'Pair.tsx'));
  await rm(libraryFile);
  await rm(join(root, 'Legacy.tsx'));
  await rm(variantFile);
  await rm(join(root, 'Portable.tsx'));
  console.log('PASS: two axes, separate component file, auto import and Undo');
  const renderedModule = (await vite.transformRequest('/App.tsx')).code;
  await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
  await page.getByRole('button', { name: 'Add pin', exact: true }).click();
  await page
    .getByRole('button', { name: 'Place annotation on canvas', exact: true })
    .click({ position: { x: 90, y: 120 } });
  const focusedComposer = page
    .getByRole('textbox', { name: /^Annotation/ })
    .and(page.locator(':focus'));
  await focusedComposer.waitFor();
  await focusedComposer.fill('Could this section animate in?');
  await setPreference(page, 'Editor language', 'ja');
  assert.equal(
    await page.getByRole('textbox', { name: /^注釈/ }).inputValue(),
    'Could this section animate in?',
  );
  await page.getByRole('button', { name: '注釈を追加', exact: true }).click();
  await page.getByRole('button', { name: '依頼文をコピー（1件）' }).waitFor();
  await setPreference(page, '表示言語', 'en');
  await page.getByRole('button', { name: 'Annotation 1, Draft', exact: true }).waitFor();

  // The switch preserves properties and lets an existing element selection anchor the next draft.
  await page.getByRole('tab', { name: 'Properties', exact: true }).click();
  await heading.click();
  await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
  await page.getByRole('button', { name: 'Annotate layer', exact: true }).click();
  await focusedComposer.waitFor();
  await focusedComposer.fill('Replace this heading.');
  await page.getByRole('button', { name: 'Add annotation', exact: true }).click();
  await page.getByRole('button', { name: 'Annotation 2, Draft', exact: true }).waitFor();

  const hello = await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'tenaoshi-annotation-acceptance', version: '1.0.0' },
  });
  assert.equal(hello.capabilities.events, undefined);
  assert.equal((await tool('list_annotation_batches', {})).batches.length, 0);
  const sharing = page.getByRole('checkbox', { name: 'Share with MCP' });
  const failure = async (name, args = {}) =>
    (await rpc('tools/call', { name, arguments: args }, true)).content[0].text;
  assert.equal((await fetch(origin + '/__tenaoshi/mcp', { method: 'POST' })).status, 401);
  assert.match(await failure('get_selection'), /No shared preview/);
  // Playwright scrolls the selected heading into view, sometimes leaving only
  // the top strip of its iframe visible. Center the whole board for review.
  await page
    .locator('iframe[title="App preview"]')
    .evaluate((frame) => frame.scrollIntoView({ block: 'center', inline: 'center' }));
  await sharing.check();
  {
    const originalSelection = await tool('get_selection', {});
    const diagnosticArgs = { revision: originalSelection.revision, widths: [321, 768, 322] };
    const scroll = () =>
      heading.evaluate((el) => [
        el.ownerDocument.defaultView.scrollX,
        el.ownerDocument.defaultView.scrollY,
      ]);
    const initialScroll = await scroll();
    await page.route('**/delayed-layout', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.fulfill({ body: '480px', contentType: 'text/plain' });
    });
    const diagnostics = await tool('diagnose_responsive', diagnosticArgs);
    await page.unroute('**/delayed-layout');
    for (const row of diagnostics.results.slice(0, 2))
      assert.ok(row.measuredAtMs >= 700, JSON.stringify(diagnostics));
    assert.ok(diagnostics.results[0].overflowPx >= 159, JSON.stringify(diagnostics));
    assert.deepEqual(diagnostics.results.slice(1), [
      {
        width: 768,
        overflowPx: 0,
        measuredAtMs: diagnostics.results[1].measuredAtMs,
        reason: null,
      },
      { width: 322, overflowPx: null, measuredAtMs: null, reason: 'navigation' },
    ]);
    assert.deepEqual(await tool('get_selection', {}), originalSelection);
    assert.deepEqual(await scroll(), initialScroll);
    assert.equal(await readFile(filename, 'utf8'), original);
    // Hold one reply in the editor until the user revokes sharing.
    await page.evaluate(() => {
      window.addEventListener(
        'message',
        (event) => {
          if (event.data?.type === 'tenaoshi:overflow-result' && event.data.width === 323)
            event.stopImmediatePropagation();
        },
        true,
      );
    });
    const pendingCheck = failure('diagnose_responsive', { ...diagnosticArgs, widths: [323, 768] });
    const measuring = page.locator('iframe[title="Responsive measurement"]');
    await measuring.first().waitFor({ state: 'attached' });
    await sharing.uncheck();
    assert.match(await pendingCheck, /disconnected|changed|shared/);
    await measuring.first().waitFor({ state: 'detached', timeout: 2000 });
    assert.match(await failure('diagnose_responsive', diagnosticArgs), /No shared preview/);
    await sharing.check();
    assert.match(await failure('diagnose_responsive', diagnosticArgs), /Stale/);
    console.log('PASS: MCP multi-width overflow, navigation and in-flight revocation');
  }
  const selection = await tool('get_selection', {});
  const { revision, instanceId } = selection;
  assert.ok(instanceId);
  assert.ok(selection.viewport.width > 0);
  const tree = await tool('get_tree', {});
  assert.ok(tree.nodes.some((node) => node.instanceId === instanceId));
  assert.ok(!JSON.stringify(tree).includes('Fixture heading'));
  const inspected = await tool('inspect_element', { revision, instanceId });
  const context = await tool('get_editor_context', {});
  assert.equal(context.sharing, 'shared');
  assert.deepEqual(context.preview, { ...selection, primary: inspected });
  assert.deepEqual(context.batches, []);
  assert.match(await failure('compare_selected_styles', { revision }), /Select 2/);
  assert.match(inspected.source, /App\.tsx:/);
  assert.equal(inspected.tag.toLowerCase(), 'h1');
  assert.match(await failure('capture_screenshot', { revision }), /No current screenshot/);
  const reviewedImage = page
    .getByRole('dialog', { name: 'Review board image' })
    .getByRole('img', { name: 'Board to share' });
  async function captureForReview() {
    // Headless Chromium may skip frames if only the editor outside the crop repaints.
    const repaint = await heading.evaluateHandle(async (el) => {
      const animation = el.animate([{ opacity: 1 }, { opacity: 0.8 }], {
        duration: 500,
        iterations: Infinity,
      });
      await animation.ready;
      return animation;
    });
    try {
      await page.getByRole('button', { name: 'Capture board' }).click();
      await reviewedImage.or(page.getByText(/Capture unavailable/)).waitFor();
      assert.ok(await reviewedImage.isVisible(), await page.locator('.preview-access').innerText());
    } finally {
      await repaint.evaluate((animation) => animation.cancel());
      await repaint.dispose();
    }
  }
  await page.bringToFront();
  await captureForReview();
  const reviewed = await reviewedImage.evaluate(async (img) => {
    await img.decode();
    return {
      actual: [img.clientWidth, img.clientHeight],
      natural: [img.naturalWidth, img.naturalHeight],
      data: img.src.split(',')[1],
    };
  });
  assert.deepEqual(reviewed.actual, reviewed.natural);
  assert.ok(reviewed.actual[1] > 140);
  assert.match(await failure('capture_screenshot', { revision }), /No current screenshot/);
  await page.getByRole('button', { name: 'Share image' }).click();
  const shot = await rpc('tools/call', { name: 'capture_screenshot', arguments: { revision } });
  assert.equal(shot.content[1].mimeType, 'image/jpeg');
  assert.ok(shot.content[1].data.startsWith('/9j/'));
  assert.ok(shot.content[1].data === reviewed.data, 'MCP must return the exact reviewed JPEG');
  const activeFrame = await (
    await page.locator('iframe[title="App preview"]').elementHandle()
  ).contentFrame();
  // Hold both real replies. During the second read, deliver only the
  // first read's expired challenge from the actual preview window.
  await page.evaluate(() => {
    window.holdVerification = true;
  });
  assert.match(await failure('capture_screenshot', { revision }), /disconnected/);
  const delayed = await page.evaluate(() => window.delayedVerification);
  assert.ok(delayed?.challenge);
  // Freeze the probe deadline until the editor has processed the expired
  // reply. Message delivery and the MCP transport continue on real time.
  // Leave room for a slow CI round trip between sampling the clock and
  // pausing it, well within the approved image's 60-second lifetime.
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 5000));
  const [staleError] = await Promise.all([
    failure('capture_screenshot', { revision }),
    (async () => {
      const held = () => page.evaluate(() => window.delayedVerification.challenge);
      assert.notEqual(await pollPreview(held, (id) => id !== delayed.challenge), delayed.challenge);
      await page.evaluate((old) => {
        window.releaseChallenge = old;
        function received(event) {
          if (event.data?.type !== 'tenaoshi:verified-document' || event.data.challenge !== old)
            return;
          window.removeEventListener('message', received);
          window.replayed = true;
        }
        window.addEventListener('message', received);
      }, delayed.challenge);
      await activeFrame.evaluate((reply) => window.parent.postMessage(reply, '*'), delayed);
      assert.ok(await pollPreview(() => page.evaluate(() => window.replayed), Boolean));
      await page.clock.runFor(1001);
      await page.clock.resume();
    })(),
  ]);
  assert.match(staleError, /Preview disconnected or changed/);
  await page.evaluate(() => {
    window.holdVerification = false;
  });
  const retried = await rpc('tools/call', { name: 'capture_screenshot', arguments: { revision } });
  assert.ok(retried.content[1].data === reviewed.data, 'Retry must return the same approved JPEG');
  console.log(
    'PASS: a stale reply cannot authorize a retry, and a fresh reply recovers the approved JPEG',
  );
  // A style or selection update can change the revision during document verification.
  // Retry only this response. Each read must pass its own document challenge.
  async function readChangingPreview(name) {
    const result = await rpc(
      'tools/call',
      { name, arguments: {} },
      'Preview disconnected or changed. Retry with the current selection.',
    );
    return result?.structuredContent;
  }
  async function changePreviewColor(previous, color) {
    await activeFrame.evaluate((color) => {
      const style = document.createElement('style');
      style.textContent = 'h1 { color: ' + color + ' !important }';
      document.head.append(style);
    }, color);
    const next = await pollPreview(
      () => readChangingPreview('get_selection'),
      (current) => current && current.revision !== previous,
    );
    assert.notEqual(next.revision, previous);
    assert.equal(next.instanceId, instanceId);
    return next.revision;
  }
  const afterSharing = await changePreviewColor(revision, 'teal');
  assert.match(await failure('capture_screenshot', { revision }), /Stale preview/);
  assert.match(
    await failure('capture_screenshot', { revision: afterSharing }),
    /No current screenshot/,
  );
  await captureForReview();
  const afterCapture = await changePreviewColor(afterSharing, 'purple');
  await page.getByRole('button', { name: 'Share image' }).click();
  await page.getByText('Preview changed or expired. Capture again.').waitFor();
  assert.match(
    await failure('capture_screenshot', { revision: afterCapture }),
    /No current screenshot/,
  );
  console.log('PASS: style-only changes invalidate shared and pending board images');
  const appURL = activeFrame.url();
  async function expectDisconnected() {
    for (const [name, args] of [
      ['get_selection', {}],
      ['get_tree', {}],
      ['inspect_element', { revision, instanceId }],
      ['capture_screenshot', { revision }],
    ])
      assert.match(await failure(name, args), /disconnected/);
  }
  const slowURL = new URL('/without-bridge.html', appURL).href;
  const assetURL = new URL('/pending-image.png', appURL).href;
  let releaseAsset;
  const waiting = new Promise((resolve) => {
    releaseAsset = resolve;
  });
  await page.route(slowURL, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<img src="/pending-image.png">' }),
  );
  await page.route(assetURL, async (route) => {
    await waiting;
    await route.abort();
  });
  await activeFrame.goto(slowURL, { waitUntil: 'domcontentloaded' });
  try {
    assert.equal(await activeFrame.evaluate(() => document.readyState), 'interactive');
    await expectDisconnected();
  } finally {
    releaseAsset();
  }
  await activeFrame.waitForLoadState('load');
  await expectDisconnected();
  await activeFrame.goto('about:blank');
  await expectDisconnected();
  await activeFrame.goto(appURL);
  await heading.waitFor();
  const prioritySheet = await activeFrame.addStyleTag({
    content: [
      'p { opacity: 0.8 !important; max-width: 222px; min-height: revert }',
      'p { opacity: 0.4; max-width: 223px }',
      '@media (max-width: 1px) { p { max-width: 20px } }',
    ].join('\n'),
  });
  await page.getByRole('button', { name: 'First style', exact: true }).click();
  await page
    .locator('iframe[title="App preview"]')
    .contentFrame()
    .locator('p[data-tenaoshi-selected]')
    .waitFor();
  assert.match(await failure('inspect_element', { revision, instanceId }), /Stale/);
  const restored = await tool('get_selection', {});
  assert.notEqual(restored.revision, revision);
  assert.ok(restored.instanceId);
  const cssArgs = {
    revision: restored.revision,
    instanceId: restored.instanceId,
    property: 'opacity',
  };
  const css = await tool('inspect_css_property', cssArgs);
  assert.equal(css.computed, '0.8');
  assert.equal(css.candidates[css.winnerIndex].reason, 'Importance');
  assert.equal(css.candidates[css.winnerIndex].important, true);
  await prioritySheet.evaluate((style) => style.sheet.cssRules[0].style.removeProperty('opacity'));
  const animated = activeFrame.locator('p[data-tenaoshi-selected]');
  await animated.evaluate(async (el) => {
    el.style.opacity = '0.8';
    await el.animate([{ opacity: 0.2 }, { opacity: 0.2 }], { duration: 1000, iterations: Infinity })
      .ready;
  });
  const motion = await tool('inspect_css_property', cssArgs);
  assert.equal(motion.computed, '0.2');
  assert.equal(motion.uncertain, true);
  assert.equal(motion.winnerIndex, null);
  assert.ok(!motion.candidates.some((c) => c.status === 'Applied'));
  const tracedWidth = await tool('inspect_css_property', { ...cssArgs, property: 'max-width' });
  assert.equal(tracedWidth.computed, '223px');
  assert.equal(tracedWidth.candidates[tracedWidth.winnerIndex].reason, 'Source order');
  assert.ok(tracedWidth.candidates.some((c) => c.status === 'Inactive' && c.value === '20px'));
  await animated.evaluate((el) => el.getAnimations().forEach((a) => a.cancel()));
  const stopped = await tool('inspect_css_property', cssArgs);
  assert.equal(stopped.computed, '0.8');
  assert.equal(stopped.uncertain, false);
  await animated.evaluate((el) => el.style.removeProperty('opacity'));
  await prioritySheet.evaluate((style) =>
    style.sheet.cssRules[0].style.setProperty('opacity', '0.8', 'important'),
  );
  const uncertain = await tool('inspect_css_property', { ...cssArgs, property: 'min-height' });
  assert.equal(uncertain.uncertain, true);
  assert.equal(uncertain.winnerIndex, null);
  assert.match(await failure('inspect_css_property', { ...cssArgs, instanceId: 'other' }), /Stale/);
  console.log('PASS: MCP CSS priority, inactive media and unknown winner');
  assert.match(
    await failure('capture_screenshot', { revision: restored.revision }),
    /No current screenshot/,
  );
  await page
    .getByRole('button', { name: 'Second style', exact: true })
    .click({ modifiers: ['Shift'] });
  const multi = await pollPreview(
    async () => (await readChangingPreview('get_editor_context'))?.preview,
    (current) => current?.count === 2,
  );
  assert.ok(multi, 'Expected a verified preview after extending the selection');
  assert.equal(multi.count, 2);
  assert.match(await failure('inspect_css_property', cssArgs), /Stale/);
  assert.match(await failure('compare_selected_styles', { revision: restored.revision }), /Stale/);
  const comparison = await tool('compare_selected_styles', { revision: multi.revision });
  assert.deepEqual(comparison.selectedIds, multi.selectedIds);
  assert.equal(comparison.baselineId, multi.selectedIds[0]);
  assert.deepEqual(comparison.differences, [
    { property: 'color', values: ['rgb(255, 0, 0)', 'rgb(0, 0, 255)'] },
  ]);
  assert.doesNotMatch(JSON.stringify(comparison), /First style|Second style|App\.tsx|trace/);
  await sharing.uncheck();
  assert.match(
    await failure('compare_selected_styles', { revision: multi.revision }),
    /No shared preview/,
  );
  assert.match(await failure('inspect_css_property', cssArgs), /No shared preview/);
  assert.match(await failure('get_tree'), /No shared preview/);
  console.log(
    'PASS: MCP opt-in, selected layer, tree, approved region capture, stale selection and revocation',
  );
  runDiagnostics.step('submit synthetic agent proposal');
  // One click records the selection as a batch and copies the prompt that names it.
  await page.getByRole('button', { name: 'Copy agent prompt (2)', exact: true }).click();
  await page.getByRole('button', { name: 'Annotation 2, Queued', exact: true }).waitFor();
  await page.getByRole('status').filter({ hasText: 'Prompt copied.' }).waitFor();
  const { batches } = await tool('list_annotation_batches', {});
  const offline = await tool('get_editor_context', {});
  assert.equal(offline.sharing, 'off');
  assert.equal(offline.preview, null);
  assert.deepEqual(offline.batches, batches);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].annotationCount, 2);
  const { batchId } = batches[0];
  await toggleActivity.click();
  await activity.getByText(/Last MCP tool call:/).waitFor();
  const requestRow = activity
    .locator('.annotation-request')
    .filter({ hasText: batchId.slice(0, 8) });
  await requestRow.getByText('Queued × 2').waitFor();
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())).includes(batchId));
  const { annotations } = await tool('get_annotation_batch', { batchId });
  assert.deepEqual(
    annotations.map((note) => note.text),
    ['Could this section animate in?', 'Replace this heading.'],
  );
  assert.equal(annotations[0].anchor.url, '/');
  assert.match(annotations[1].sourceDigest, /^[a-f0-9]{64}$/);
  assert.match(annotations[1].anchor.source, /^App\.tsx:\d+:\d+/);

  await tool('begin_annotation_batch', { batchId });
  await page.getByRole('button', { name: 'Annotation 2, In progress', exact: true }).waitFor();
  await requestRow.getByText('In progress × 2').waitFor();
  assert.equal(await requestRow.getByRole('button').count(), 0);
  await toggleActivity.click();
  const source = await tool('read_annotation_source', { batchId, file: 'App.tsx' });
  assert.equal(source.content, original);
  assert.equal(
    await heading.evaluate((el) => el.ownerDocument.defaultView.__fixtureTransform),
    true,
  );
  assert.equal(annotations[1].sourceDigest, source.expectedDigest);
  await tool('read_annotation_styles', { batchId, annotationId: annotations[1].id });
  await tool('report_annotation_results', {
    batchId,
    changes: [
      { file: 'App.tsx', content: replacement, expectedDigest: source.expectedDigest },
      {
        ...(await tool('read_annotation_source', { batchId, file: 'tokens.css' })),
        content: tokenCss.replace('#123456', '#abcdef'),
      },
    ],
    results: [
      { id: annotations[0].id, status: 'needs_review', message: 'Which easing should this use?' },
      { id: annotations[1].id, status: 'done', message: 'Updated the heading.' },
    ],
  });
  await page.getByRole('button', { name: 'Annotation 2, Done', exact: true }).waitFor();
  const blockedNote = page
    .getByRole('article')
    .filter({ hasText: 'Which easing should this use?' });
  await blockedNote.getByRole('button', { name: 'Create follow-up', exact: true }).click();
  assert.equal(
    await page.getByRole('textbox', { name: /^Annotation/ }).inputValue(),
    'Could this section animate in?',
  );
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  runDiagnostics.step('open pending proposal');
  await setPreference(page, 'Editor language', 'ja');
  await toggleActivity.click();
  await activity.getByText('MCP の利用状況').waitFor();
  await requestRow.getByRole('button', { name: '承認待ちの提案を確認' }).click();
  const jaReview = page.getByRole('dialog', { name: '注釈への変更案' });
  await jaReview.getByRole('button', { name: '変更を適用' }).waitFor();
  await jaReview.getByRole('button', { name: '閉じる' }).click();
  await toggleActivity.click();
  if (visualAcceptance) {
    // Open the same proposal with the activity feed (request ID and time) collapsed.
    await activity.locator('summary').waitFor();
    await page.getByRole('button', { name: '変更を確認', exact: true }).click();
    await jaReview.locator('pre').filter({ hasText: 'Updated heading' }).waitFor();
    await captureAcceptance(page, 'proposal-ja');
    await jaReview.getByRole('button', { name: '閉じる' }).click();
  }
  await setPreference(page, '表示言語', 'en');
  await page.getByRole('button', { name: 'Review changes', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Annotation changes' });
  await review
    .getByText(/Updated heading/)
    .first()
    .waitFor();
  await heading.evaluate(() => history.replaceState({}, '', '?item=detail#section'));
  // At tablet width only, mount two lookalikes before the matching Next.js
  // stamp arrives. Neither the wrong Vite file nor a stale hash may win.
  const nodeHash = createHash('sha1')
    .update(original.match(/<section>.*<\/section>/)[0])
    .digest('hex')
    .slice(0, 8);
  await page.addInitScript((hash) => {
    // Non-loopback HTTP has no SubtleCrypto. Exercise both a genuine Vite
    // stamp and the same-suffix lookalike without that API.
    if (window !== top && innerWidth !== 390)
      Object.defineProperty(crypto, 'subtle', { value: undefined });
    let attempts = 0;
    window.addEventListener(
      'message',
      (event) => {
        if (
          event.source !== parent ||
          event.data?.type !== 'tenaoshi:compare-css' ||
          !event.data.jsx ||
          innerWidth !== 768
        )
          return;
        const section = document.querySelector('section[data-source]');
        if (!section) return;
        const stamp = section.getAttribute('data-source');
        const relative = stamp
          .slice(stamp.lastIndexOf('/') + 1)
          .split(':')
          .slice(0, 3)
          .join(':');
        attempts++;
        section.dataset.attempts = String(attempts);
        section.setAttribute(
          'data-source',
          attempts === 1
            ? stamp.replace('App.tsx:', 'widgets/App.tsx:')
            : relative + ':' + (attempts === 2 ? '00000000' : hash),
        );
      },
      true,
    );
  }, nodeHash);
  runDiagnostics.step('render proposal comparison');
  await review.getByRole('button', { name: 'Compare JSX' }).click();
  const inspectHeading = (el) => [
    el.textContent,
    el.parentElement.firstElementChild.localName,
    getComputedStyle(el).color,
  ];
  const beforeHeading = ['Fixture heading', 'h1', 'rgb(18, 52, 86)'];
  const afterHeading = ['Updated heading', 'small', 'rgb(171, 205, 239)'];
  for (const width of [390, 768, 1280]) {
    await review.getByLabel('Preview width').selectOption(String(width));
    await review.locator('.css-pair').waitFor({ timeout: 17000 });
    for (const label of ['Before', 'After']) {
      const item = page.frameLocator('iframe[title="' + label + ' JSX"]').locator('h1');
      if (width !== 390) assert.equal(await item.evaluate(() => typeof crypto.subtle), 'undefined');
      if (width === 768)
        assert.equal(await item.evaluate((el) => el.parentElement.dataset.attempts), '3');
      assert.deepEqual(
        await item.evaluate(inspectHeading),
        label === 'Before' ? beforeHeading : afterHeading,
      );
      assert.deepEqual(
        await item.evaluate(() => [innerWidth, location.pathname, location.search, location.hash]),
        [width, new URL(appURL).pathname, '?item=detail', '#section'],
      );
    }
  }
  await review.getByRole('button', { name: 'Close comparison' }).click();
  assert.deepEqual(await heading.evaluate(inspectHeading), beforeHeading);
  await heading.evaluate((_, url) => history.replaceState({}, '', url), appURL);
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  assert.equal(await readFile(filename, 'utf8'), original);
  runDiagnostics.step('apply proposal and verify saved files');
  await review.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await frame.getByRole('heading', { name: 'Updated heading' }).waitFor();
  await page.getByRole('button', { name: 'Annotation 2, Applied', exact: true }).waitFor();
  await toggleActivity.click();
  await requestRow.getByText(/Applied × 1/).waitFor();
  assert.equal(await requestRow.getByRole('button').count(), 0);
  await toggleActivity.click();
  assert.equal(await readFile(filename, 'utf8'), replacement);
  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss.replace('#123456', '#abcdef'));
  assert.deepEqual(await frame.locator('h1').evaluate(inspectHeading), afterHeading);
  // The proposal replaced the source file and shifted the previous selection's stamp.
  await page
    .getByRole('main', { name: 'Canvas' })
    .getByText('The previous selection could not be matched.', { exact: false })
    .waitFor();
  await frame.locator('[data-tenaoshi-selected]').waitFor({ state: 'detached' });
  assert.ok(await page.getByRole('button', { name: 'Annotate layer', exact: true }).isDisabled());
  await captureAcceptance(page, 'proposal-applied');
  runDiagnostics.step('Undo proposal and verify restored files');
  const undoButton = page.getByRole('button', { name: 'Undo', exact: true });
  const undoPosition = await undoButton.boundingBox();
  await undoButton.click();
  await heading.waitFor();
  assert.equal(await readFile(filename, 'utf8'), original);

  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  assert.deepEqual(await heading.evaluate(inspectHeading), beforeHeading);
  if (visualAcceptance) {
    await page.getByRole('button', { name: 'Annotation 2, Done', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Review changes', exact: true }).waitFor();
  }
  await page.locator('.agent-trigger[data-waiting="true"]').waitFor();
  // A second click at the same place must not hit Redo.
  assert.deepEqual(await undoButton.boundingBox(), undoPosition);
  await captureAcceptance(page, 'proposal-undone');
  console.log('PASS: static JSX order, text and CSS comparison, close, apply and Undo');
  if (visualAcceptance) {
    assert.deepEqual(pageErrors, []);
    return;
  }
  runDiagnostics.step('remaining proposal and sharing regressions');
  // A fresh editor finds the waiting proposal without opening Annotations first.
  await page.reload();
  await heading.waitFor();
  await page.getByRole('button', { name: 'Work with AI', exact: true }).click();
  const agentHub = page.getByRole('dialog', { name: 'Work with AI', exact: true });
  await agentHub.getByText('1 annotation proposals to review', { exact: true }).waitFor();
  await agentHub.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Annotation 2, Done', exact: true }).waitFor();
  const extra = join(root, 'Whitespace.tsx');
  const jsx = `const view = <p style={{background:'${'x'.repeat(161)}',background:'red','--label':'visible','--label':' ','--label':'" "','--label':''}} />`;
  await writeFile(extra, jsx);
  await page.getByRole('button', { name: 'Find inline styles…', exact: true }).click();
  const inline = page.getByRole('dialog', { name: 'Inline styles', exact: true });
  await inline.getByRole('button', { name: 'Diagnostics (4)' }).click();
  await inline.getByText('Hardcoded color · background: red', { exact: true }).waitFor();
  await inline
    .getByText(
      String.raw`Repeated property (source order) · --label: "visible" → " " → "\" \"" → ""`,
      { exact: true },
    )
    .waitFor();
  await inline.getByRole('button', { name: 'Close', exact: true }).click();
  await inline.waitFor({ state: 'hidden' });
  assert.equal(await readFile(extra, 'utf8'), jsx);
  await rm(extra);
  await page.getByRole('button', { name: 'Find inline styles…', exact: true }).click();
  const rows = inline.getByRole('group', { name: 'Inline style locations' }).locator('label');
  const first = rows.filter({ hasText: 'style="color: red"' }).getByRole('checkbox');
  const second = rows.filter({ hasText: 'style="color: blue"' }).getByRole('checkbox');
  await first.waitFor();
  assert.equal(await rows.count(), 2);
  assert.ok(
    await inline.getByRole('button', { name: 'Copy agent prompt (0)', exact: true }).isDisabled(),
  );
  const selectAll = inline.getByRole('button', { name: 'Select all', exact: true });
  const clearSelection = inline.getByRole('button', { name: 'Clear selection', exact: true });
  await inline.getByRole('button', { name: 'Diagnostics (2)' }).click();
  const diagnostics = inline.getByRole('group', { name: 'Style diagnostics' });
  await selectAll.click();
  assert.equal(await diagnostics.getByRole('checkbox', { checked: true }).count(), 2);
  await diagnostics.getByRole('checkbox', { name: /Hardcoded color · color: blue/ }).uncheck();
  assert.ok(await inline.getByRole('button', { name: 'Copy agent prompt (1)' }).isEnabled());
  await inline.getByRole('button', { name: 'Rescan', exact: true }).click();
  await diagnostics.getByRole('checkbox', { name: /Hardcoded color · color: blue/ }).waitFor();
  assert.equal(await diagnostics.getByRole('checkbox', { checked: true }).count(), 0);
  await selectAll.click();
  await page.keyboard.press('Escape');
  await inline.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Find inline styles…', exact: true }).click();
  await first.waitFor();
  assert.equal(await rows.getByRole('checkbox', { checked: true }).count(), 0);
  await inline.getByRole('button', { name: 'Diagnostics (2)' }).click();
  await selectAll.click();
  await inline.getByRole('button', { name: 'Show all inline styles' }).click();
  assert.equal(await rows.getByRole('checkbox', { checked: true }).count(), 0);
  await selectAll.click();
  assert.ok((await first.isChecked()) && (await second.isChecked()));
  assert.ok(
    await inline.getByRole('button', { name: 'Copy agent prompt (2)', exact: true }).isEnabled(),
  );
  await clearSelection.click();
  assert.ok(!(await first.isChecked()) && !(await second.isChecked()));
  await selectAll.click();
  await second.uncheck();
  assert.ok(!(await second.isChecked()));
  assert.equal((await tool('list_annotation_batches', {})).batches.length, 0);
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await inline.getByRole('button', { name: 'Copy agent prompt (1)', exact: true }).click();
  await inline.waitFor({ state: 'hidden' });
  const [inlineBatch] = (await tool('list_annotation_batches', {})).batches;
  assert.equal(inlineBatch.annotationCount, 1);
  await page.getByRole('status').filter({ hasText: 'Prompt copied.' }).waitFor();
  let agentPrompt = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(agentPrompt.includes(inlineBatch.batchId));
  assert.match(agentPrompt, /SCSS is inspection-only.*needs_review/);
  assert.match(agentPrompt, /return proposed changes to Tenaoshi for my review/);
  // The waiting request can be copied again, for example after the clipboard changed.
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.getByRole('button', { name: 'Copy again', exact: true }).click();
  await page.waitForFunction(() => navigator.clipboard.readText().then((text) => text.length > 0));
  agentPrompt = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(agentPrompt.includes(inlineBatch.batchId));
  const {
    annotations: [style],
  } = await tool('get_annotation_batch', { batchId: inlineBatch.batchId });
  assert.equal(style.anchor.kind, 'source');
  assert.match(style.anchor.source, /^App\.tsx:\d+:\d+$/);
  assert.match(style.text, /style="color: red"/);
  assert.doesNotMatch(style.text, /color: blue/);
  assert.equal(await readFile(filename, 'utf8'), original);
  await page
    .getByRole('article')
    .filter({ hasText: 'style="color: red"' })
    .getByText('Queued', { exact: true })
    .waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Annotation 3, Queued', exact: true }).count(),
    0,
  );
  const inlineSource = await tool('read_annotation_source', {
    batchId: inlineBatch.batchId,
    file: 'App.tsx',
  });
  await tool('report_annotation_results', {
    batchId: inlineBatch.batchId,
    changes: [
      {
        file: 'App.tsx',
        content: original.replace(' style="color: red"', ''),
        expectedDigest: inlineSource.expectedDigest,
      },
    ],
    results: [{ id: style.id, status: 'done', message: 'Removed the selected inline style.' }],
  });
  await page
    .getByRole('article')
    .filter({ hasText: 'Removed the selected inline style.' })
    .getByRole('button', { name: 'Review changes', exact: true })
    .click();
  await review.getByLabel('Diff for App.tsx', { exact: true }).waitFor();
  await review.getByRole('button', { name: 'Close', exact: true }).click();
  assert.equal(await readFile(filename, 'utf8'), original);
  await writeFile(
    join(root, 'Additional.tsx'),
    `export const extra = <>${'<div style="display: none" />\n'.repeat(99)}</>;`,
  );
  await page.getByRole('button', { name: 'Find inline styles…', exact: true }).click();
  await selectAll.click();
  assert.equal(await rows.getByRole('checkbox', { checked: true }).count(), 101);
  await inline
    .getByRole('status')
    .filter({ hasText: 'Select up to 100 locations per request.' })
    .waitFor();
  assert.ok(
    await inline.getByRole('button', { name: 'Copy agent prompt (101)', exact: true }).isDisabled(),
  );
  await rows.getByRole('checkbox', { checked: true }).first().uncheck();
  assert.ok(
    await inline.getByRole('button', { name: 'Copy agent prompt (100)', exact: true }).isEnabled(),
  );
  await clearSelection.click();
  await first.check();
  await second.check();
  await rows.filter({ hasText: 'Additional.tsx' }).getByRole('checkbox').first().check();
  await inline.getByRole('button', { name: 'Copy agent prompt (3)', exact: true }).click();
  await inline.waitFor({ state: 'hidden' });
  const [pending] = (await tool('list_annotation_batches', {})).batches;
  const { annotations: chosen } = await tool('begin_annotation_batch', {
    batchId: pending.batchId,
  });
  const changes = [];
  const results = [];
  for (const note of chosen) {
    const file = note.anchor.source.split(':')[0];
    const current = await tool('read_annotation_source', { batchId: pending.batchId, file });
    const red = note.text.includes('color: red');
    changes.push({
      ...current,
      annotationId: note.id,
      content: current.content.replace(
        file === 'App.tsx'
          ? red
            ? ' style="color: red"'
            : ' style="color: blue"'
          : ' style="display: none"',
        '',
      ),
    });
    results.push({
      id: note.id,
      status: 'done',
      message: 'Updated',
    });
  }
  await tool('report_annotation_results', { batchId: pending.batchId, changes, results });
  const pendingReview = page
    .getByRole('article')
    .filter({ hasText: 'Additional.tsx' })
    .getByRole('button', { name: 'Review changes' });
  await pendingReview.click();
  const redRequest = review
    .locator('.annotation-review-group')
    .filter({ has: page.getByRole('checkbox', { name: /color: red/ }) });
  const redLabel = redRequest.locator('.annotation-approval-label > span').first();
  await redRequest.getByRole('button', { name: /Show full request/ }).click();
  assert.ok(
    await redLabel.evaluate(
      (el) => el.scrollHeight <= el.clientHeight && el.innerText.includes('color: red'),
    ),
  );
  assert.ok(await redRequest.getByRole('checkbox').isChecked());
  await redRequest.getByRole('button', { name: /Collapse request/ }).click();
  assert.ok(await redRequest.getByRole('checkbox').isChecked());

  await review.getByRole('checkbox', { name: /Additional\.tsx/ }).uncheck();
  await review.getByRole('checkbox', { name: /color: red.*Updated/ }).uncheck();
  assert.ok(await review.getByRole('checkbox', { name: /color: blue.*Updated/ }).isChecked());
  await review.getByRole('button', { name: 'Apply selected (1)' }).click();
  await review.waitFor({ state: 'hidden' });
  assert.equal(await readFile(filename, 'utf8'), original.replace(' style="color: blue"', ''));
  assert.equal((await readFile(join(root, 'Additional.tsx'), 'utf8')).match(/ style=/g).length, 99);
  const blueReview = page
    .getByRole('article')
    .filter({ hasText: 'color: blue' })
    .getByRole('button', { name: 'Review changes' });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await blueReview.waitFor();
  assert.equal(await readFile(filename, 'utf8'), original);
  await pendingReview.click();
  await review.getByRole('checkbox', { name: /color: red.*Updated/ }).waitFor();
  assert.equal(await review.getByLabel('Diff for App.tsx').count(), 2);
  await review.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await blueReview.waitFor({ state: 'hidden' });
  assert.equal(await readFile(filename, 'utf8'), original.replace(' style="color: blue"', ''));
  console.log('PASS: undo and redo restore shared-file approval state');
  await pendingReview.click();
  await review.getByLabel('Diff for Additional.tsx').waitFor();
  await review.getByLabel('Diff for App.tsx').waitFor();
  await review.getByRole('checkbox', { name: /Additional\.tsx/ }).uncheck();
  await review.getByRole('button', { name: 'Apply selected (1)' }).click();
  await review.waitFor({ state: 'hidden' });
  assert.equal(
    await readFile(filename, 'utf8'),
    original.replace(' style="color: blue"', '').replace(' style="color: red"', ''),
  );
  await pendingReview.click();
  await review.getByLabel('Diff for Additional.tsx').waitFor();
  assert.equal(await review.getByLabel('Diff for App.tsx').count(), 0);
  assert.equal(await review.getByRole('checkbox').count(), 0);
  await review.getByRole('button', { name: /Show full request/ }).click();
  const lastRequest = review.locator('.annotation-approval-label');
  assert.ok(await lastRequest.getByText('Updated', { exact: true }).isVisible());
  const remainingNote = chosen.find((note) => note.anchor.source.startsWith('Additional.tsx:'));
  assert.ok((await lastRequest.innerText()).includes(remainingNote.text));
  assert.ok(await review.getByRole('button', { name: 'Apply changes', exact: true }).isEnabled());
  await review.getByRole('button', { name: 'Close', exact: true }).click();
  console.log('PASS: approve one independent change and reopen the remaining diff');
  console.log('PASS: select all, clear selection, and respect the send limit');
  console.log(
    'PASS: JSX style list, opt-in selection, selected locations via MCP, and proposal review',
  );
  const beforeJsx = await readFile(filename, 'utf8');
  for (const decision of ['reject', 'approve']) {
    await page.getByRole('tab', { name: 'Properties', exact: true }).click();
    await page.getByRole('button', { name: 'Fixture heading', exact: true }).click();
    await frame.locator('h1[data-tenaoshi-selected]').waitFor();
    await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
    await page.getByRole('button', { name: 'Annotate layer', exact: true }).click();
    const request = 'Duplicate this heading for ' + decision;
    await page.getByRole('textbox', { name: /^Annotation/ }).fill(request);
    await page.getByRole('button', { name: 'Add annotation', exact: true }).click();
    await page.getByRole('button', { name: 'Copy agent prompt (1)', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Prompt copied.' }).waitFor();
    const [job] = (await tool('list_annotation_batches', {})).batches;
    const {
      annotations: [note],
    } = await tool('get_annotation_batch', { batchId: job.batchId });
    const [, line, column] = note.anchor.source.split(':');
    const diff = await tool('propose_jsx_edit', {
      batchId: job.batchId,
      annotationId: note.id,
      file: 'App.tsx',
      line: Number(line),
      column: Number(column),
      expectedDigest: note.sourceDigest,
      operation: 'duplicate',
      parent: { line: Number(line), column: Number(column) - '<section>'.length },
      index: 1,
    });
    assert.ok(diff.files[0].hunks.length);
    const openReview = page
      .getByRole('article')
      .filter({ hasText: request })
      .getByRole('button', { name: 'Review changes' });
    await openReview.click();
    await review.getByLabel('Diff for App.tsx').waitFor();
    assert.equal(await readFile(filename, 'utf8'), beforeJsx);
    if (decision === 'reject') {
      await review.getByRole('button', { name: 'Reject JSX proposal' }).click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Reject', exact: true })
        .click();
      await openReview.waitFor({ state: 'hidden' });
      await toggleActivity.click();
      const rejected = activity
        .locator('.annotation-request')
        .filter({ hasText: job.batchId.slice(0, 8) });
      await rejected.waitFor();
      assert.equal(await rejected.getByRole('button').count(), 0);
      await toggleActivity.click();
    } else {
      await review.getByRole('button', { name: 'Apply changes' }).click();
      await frame.locator('h1').nth(1).waitFor();
      assert.equal(
        await readFile(filename, 'utf8'),
        beforeJsx.replace('</h1>', '</h1><h1>Fixture heading</h1>'),
      );
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await frame.locator('h1').nth(1).waitFor({ state: 'detached' });
    }
    await review.waitFor({ state: 'hidden' });
    await heading.waitFor();
    assert.equal(await readFile(filename, 'utf8'), beforeJsx);
  }
  console.log('PASS: pinned MCP JSX diff, reject, approve and Undo');
  {
    await page.getByRole('tab', { name: 'Properties', exact: true }).click();
    await page.getByRole('button', { name: 'Fixture heading', exact: true }).click();
    await frame.locator('h1[data-tenaoshi-selected]').waitFor();
    await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
    await page.getByRole('button', { name: 'Annotate layer', exact: true }).click();
    const request = 'Change spacing and text color';
    await page.getByRole('textbox', { name: /^Annotation/ }).fill(request);
    await page.getByRole('button', { name: 'Add annotation', exact: true }).click();
    await page.getByRole('button', { name: 'Copy agent prompt (1)', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Prompt copied.' }).waitFor();
    const [job] = (await tool('list_annotation_batches', {})).batches;
    const {
      annotations: [note],
    } = await tool('get_annotation_batch', { batchId: job.batchId });

    const file = join(root, 'partial.css');
    const originalCss = '.card { color: red; padding: 8px; }';
    await writeFile(file, originalCss);
    const batchId = job.batchId;
    await tool('begin_annotation_batch', { batchId });
    const base = await tool('read_annotation_source', { batchId, file: 'partial.css' });
    await tool('report_annotation_results', {
      batchId,
      changes: [{ ...base, content: '.card { color: blue; padding: 16px; }' }],
      results: [{ id: note.id, status: 'done', message: 'Two CSS values' }],
    });
    const article = page.getByRole('article').filter({ hasText: request });
    const open = article.getByRole('button', { name: 'Review changes' });
    await open.click();
    await review.getByRole('checkbox', { name: /padding/ }).uncheck();
    const partialDiff = review.getByLabel('Diff for partial.css');
    assert.match(await partialDiff.innerText(), /blue/);
    assert.doesNotMatch(await partialDiff.innerText(), /16px/);
    await review.getByRole('button', { name: 'Apply selected (1)' }).click();
    await review.waitFor({ state: 'hidden' });
    const applied = originalCss.replace('red', 'blue');
    assert.equal(await readFile(file, 'utf8'), applied);
    await open.click();
    assert.match(await partialDiff.innerText(), /16px/);
    assert.doesNotMatch(await partialDiff.innerText(), /red/);
    await review.getByRole('button', { name: 'Reject this CSS change' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Reject', exact: true })
      .click();
    await review.waitFor({ state: 'hidden' });
    await article.getByText(/1 of 2 applied · 1 rejected/).waitFor();
    assert.equal(await readFile(file, 'utf8'), applied);
    console.log('PASS: pick one CSS value, review only its diff and reject the remainder');
  }
  // Serve the previous JSX revision to a new preview while the editor sees
  // the replacement at the same source coordinates, as with disconnected HMR.
  await writeFile(join(root, 'heading.css'), '.second {color:blue}');
  await writeFile(
    filename,
    original.replace('<h1>Fixture heading', '<h1 className="second">Replacement') +
      "\nimport './heading.css';\n",
  );
  await frame.getByRole('heading', { name: 'Replacement' }).waitFor();
  await page.route(/\/App\.tsx(?:\?.*)?$/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: renderedModule }),
  );
  await page.reload();
  await heading.waitFor();
  await page.getByRole('tab', { name: 'Properties', exact: true }).click();
  // The heading can paint before the reloaded editor has enabled selection.
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await heading.evaluate(() => history.replaceState({}, '', '?item=detail#section'));
  await page.getByRole('button', { name: 'Fixture heading', exact: true }).click();
  await frame.locator('h1[data-tenaoshi-selected]').waitFor();
  await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
  await page.getByRole('button', { name: 'Annotate layer', exact: true }).click();
  await page.getByRole('textbox', { name: /^Annotation/ }).fill('Inspect the stale heading');
  await page.getByRole('button', { name: 'Add annotation', exact: true }).click();
  await page.getByRole('button', { name: 'Copy agent prompt (1)', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Prompt copied.' }).waitFor();
  const [stale] = (await tool('list_annotation_batches', {})).batches;
  const {
    annotations: [stalePin],
  } = await tool('get_annotation_batch', { batchId: stale.batchId });
  assert.equal(stalePin.sourceDigest, source.expectedDigest);
  assert.equal(stalePin.anchor.url, '/');
  assert.doesNotMatch(JSON.stringify(stalePin), /item=detail|#section/);
  const lookup = await rpc(
    'tools/call',
    {
      name: 'read_annotation_styles',
      arguments: { batchId: stale.batchId, annotationId: stalePin.id },
    },
    true,
  );
  assert.match(lookup.content[0].text, /STALE_DIGEST.*tenaoshiSourceStamping.*needs_review/);
  console.log('PASS: a stale preview pin cannot read replacement CSS at the same coordinates');
  // The source pin moves below the fold at different offsets on each device.
  const comparisonCss =
    'section>h1,h2 { color: #123456; margin-top: 1400px; } body::after {content:"";display:block;height:1600px} @media(min-width:700px){html{overflow:hidden} body{margin:0;height:100vh;overflow:auto} section>h1{margin-top:2400px}}';
  await writeFile(tokensFile, comparisonCss);
  const cssSource = await tool('read_annotation_source', {
    batchId: stale.batchId,
    file: 'tokens.css',
  });
  await tool('begin_annotation_batch', { batchId: stale.batchId });
  await tool('report_annotation_results', {
    batchId: stale.batchId,
    changes: [{ ...cssSource, content: comparisonCss.replace('#123456', '#abcdef') }],
    results: [{ id: stalePin.id, status: 'done', message: 'Compare the accent' }],
  });
  const cssReview = page
    .getByRole('article')
    .filter({ hasText: 'Compare the accent' })
    .getByRole('button', { name: 'Review changes' });
  await cssReview.click({ timeout: 8000 });
  const compareCss = review.getByRole('button', { name: 'Compare CSS' });
  // Simulate a delayed app mount deterministically. The heading is absent
  // during the first centering request and appears on the next frame.
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.body.dataset.view = new URLSearchParams(location.search).get('item') ?? 'index';
    });
    function delayHeading(event) {
      if (event.source !== parent || event.data?.type !== 'tenaoshi:comparison-scroll') return;
      window.removeEventListener('message', delayHeading, true);
      const heading = document.querySelector('h1');
      window.__delayedPin = true;
      if (!heading) return; // The app itself has not mounted yet.
      const placeholder = document.createComment('loading heading');
      heading.replaceWith(placeholder);
      requestAnimationFrame(() => {
        placeholder.replaceWith(heading);
      });
    }
    window.addEventListener('message', delayHeading, true);
  });
  await compareCss.click({ timeout: 5000 });
  const cssView = (label) => page.frameLocator('iframe[title="' + label + ' CSS"]').locator('h1');
  const paint = (el) => [el.ownerDocument.defaultView.innerWidth, getComputedStyle(el).color];
  async function expectVisibleControls() {
    // Inspect before Playwright can scroll a clipped button back into view.
    const controls = review.locator(
      '.css-comparison select, .css-comparison [role="group"] button',
    );
    const visible = await controls.evaluateAll((nodes) =>
      nodes.map((node) => {
        const panel = node.closest('.staged-review').getBoundingClientRect();
        const box = node.getBoundingClientRect();
        return box.top >= panel.top && box.bottom <= panel.bottom;
      }),
    );
    assert.deepEqual(visible, [true, true, true, true]);
  }
  for (const w of [390, 768, 1280]) {
    await review.getByLabel('Preview width').selectOption(String(w));
    await review.locator('.css-pair').waitFor({ timeout: 6000 });
    for (const label of ['Before', 'After']) {
      assert.deepEqual(
        await cssView(label).evaluate(() => [document.body.dataset.view, location.hash]),
        ['detail', '#section'],
      );
    }
    assert.deepEqual(await cssView('Before').evaluate(paint), [w, 'rgb(18, 52, 86)']);
    assert.deepEqual(await cssView('After').evaluate(paint), [w, 'rgb(171, 205, 239)']);
    for (const label of ['Before', 'After']) {
      assert.equal(
        await pollPreview(
          () =>
            cssView(label).evaluate((el) => {
              const r = el.getBoundingClientRect();
              return window.__delayedPin === true && r.top >= 0 && r.bottom <= innerHeight;
            }),
          Boolean,
        ),
        true,
      );
    }
    await expectVisibleControls();
    if (w >= 768)
      assert.ok(await cssView('After').evaluate((el) => el.ownerDocument.body.scrollTop > 0));
    await review.getByRole('button', { name: 'Page down', exact: true }).click();
    for (const label of ['Before', 'After']) {
      assert.equal(
        await pollPreview(
          () => cssView(label).evaluate((el) => el.getBoundingClientRect().bottom < 0),
          Boolean,
        ),
        true,
      );
    }
    await review.getByRole('button', { name: 'Show annotation' }).click();
    assert.equal(
      await pollPreview(
        () => cssView('After').evaluate((el) => el.getBoundingClientRect().top > 0),
        Boolean,
      ),
      true,
    );
    await expectVisibleControls();
    // Move the annotation outside both axes. The panel must stay put even
    // when the frame's own scroll container clips or scales the heading.
    for (const [overflow, transform] of [
      ['hidden', 'none'],
      ['auto', 'scale(.5)'],
      ['hidden', 'scale(.75,.5)'],
    ]) {
      for (const label of ['Before', 'After']) {
        await cssView(label).evaluate(
          (el, [overflow, transform]) => {
            document.documentElement.style.overflow = 'hidden';
            const pane = document.body;
            Object.assign(pane.style, {
              overflow,
              transform,
              transformOrigin: 'top left',
              height: '300px',
              width: '300px',
              margin: '0',
              border: '4px solid',
            });
            el.style.marginLeft = '1250px';
            el.style.width = '180px';
            const spacer = document.createElement('div');
            spacer.style.width = '2200px';
            pane.append(spacer);
            pane.scrollTo(0, 0);
          },
          [overflow, transform],
        );
      }
      const show = review.getByRole('button', { name: 'Show annotation' });
      const position = await show.boundingBox();
      await show.click();
      for (const label of ['Before', 'After']) {
        assert.equal(
          await pollPreview(
            () =>
              cssView(label).evaluate((el) => {
                const box = el.getBoundingClientRect();
                const pane = document.body.getBoundingClientRect();
                return (
                  box.top >= pane.top &&
                  box.bottom <= pane.bottom &&
                  box.left >= pane.left &&
                  box.right <= pane.right &&
                  document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) ===
                    el
                );
              }),
            Boolean,
            { timeout: 3000 },
          ),
          true,
          [w, label, overflow, transform].join(' '),
        );
      }
      assert.deepEqual(await show.boundingBox(), position);
      await expectVisibleControls();
      if (overflow === 'hidden' && transform === 'none') {
        // Paging should bypass the clipped pane, even when it has room to scroll.
        for (const label of ['Before', 'After']) {
          await cssView(label).evaluate(() => {
            document.documentElement.style.minHeight = '3000px';
            window.scrollTo(0, 0);
            document.body.scrollTop = 0;
          });
        }
        await review.getByRole('button', { name: 'Page down', exact: true }).click();
        for (const label of ['Before', 'After']) {
          assert.equal(
            await pollPreview(() => cssView(label).evaluate(() => window.scrollY > 0), Boolean, {
              timeout: 2000,
            }),
            true,
            `Page down should move the ${label} page at ${w}px`,
          );
          await cssView(label).evaluate(() => {
            if (document.body.scrollTop !== 0) throw new Error('Page down moved the clipped pane');
            window.scrollTo(0, 0);
            document.documentElement.style.minHeight = '';
          });
        }
      }
    }
    assert.equal(await readFile(tokensFile, 'utf8'), comparisonCss);
  }
  // Changing the active route must reload both frames at the annotation's
  // original path, without forwarding the other page's query or fragment.
  await heading.evaluate(() => history.replaceState({}, '', 'other?item=private#other'));
  for (const label of ['Before', 'After']) {
    const preview = page.frameLocator('iframe[title="' + label + ' CSS"]');
    await preview.locator('body[data-view=index] h1').waitFor();
    assert.equal(await cssView(label).evaluate(() => location.search + location.hash), '');
  }
  assert.deepEqual(await cssView('After').evaluate(paint), [1280, 'rgb(171, 205, 239)']);
  await review.getByRole('button', { name: 'Close comparison' }).click();
  assert.equal(await review.locator('iframe').count(), 0);
  await heading.evaluate((_, url) => history.replaceState({}, '', url), appURL);
  console.log(
    'PASS: same-path query, cross-path isolation and clipped or scaled annotation centering',
  );
  // Start with a bare shell. Hold the Vite entry until the bridge has
  // actually requested comparison, without depending on machine speed.
  await page.route(appURL, async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    await route.fulfill({ response, body: html.replace(/<link[^>]+tokens\.css[^>]*>/, '') });
  });
  await page.route('**/delayed-entry.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: "import '/tokens.css';",
    }),
  );
  await page.addInitScript(() => {
    function loadEntry(event) {
      if (event.source !== parent || event.data?.type !== 'tenaoshi:compare-css') return;
      window.removeEventListener('message', loadEntry);
      const entry = document.createElement('script');
      entry.type = 'module';
      entry.src = '/delayed-entry.js';
      document.head.append(entry);
    }
    window.addEventListener('message', loadEntry);
  });
  await compareCss.click();
  await review.locator('.css-pair').waitFor({ timeout: 8000 });
  assert.deepEqual(await cssView('Before').evaluate(paint), [390, 'rgb(18, 52, 86)']);
  assert.deepEqual(await cssView('After').evaluate(paint), [390, 'rgb(171, 205, 239)']);
  assert.equal(await readFile(tokensFile, 'utf8'), comparisonCss);
  await review.getByRole('button', { name: 'Close comparison' }).click();
  console.log('PASS: delayed Vite stylesheet changes only the After frame');
  await writeFile(tokensFile, comparisonCss + ' /* external */');
  await compareCss.click();
  await review.getByText(/Cannot verify this route/).waitFor({ timeout: 5000 });
  assert.equal(await review.locator('iframe').count(), 0);
  await review.getByRole('button', { name: 'Apply changes' }).click();
  await review
    .getByText(/STALE_DIGEST/)
    .first()
    .waitFor({ timeout: 5000 });
  assert.equal(await readFile(tokensFile, 'utf8'), comparisonCss + ' /* external */');
  console.log('PASS: isolated multi-width CSS review, discard and stale rejection');
  assert.deepEqual(pageErrors, []);
  console.log(
    'PASS: annotations, explicit MCP batch, independent outcomes, diff review, apply, and source undo',
  );
}
