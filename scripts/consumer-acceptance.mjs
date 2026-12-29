// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import assert from 'node:assert/strict';
import { pollPreview } from './acceptance-poll.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-consumer-')));
// The fixture installs the tarball the way an npm user would, even though this repository uses pnpm.
const npmCli = [
  process.env.npm_execpath?.endsWith('npm-cli.js') ? process.env.npm_execpath : undefined,
  path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
  path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
].find((candidate) => candidate && fs.existsSync(candidate));
assert.ok(npmCli, 'npm must be installed next to Node.js to run this test.');
// Package scripts export the developer's own settings as npm_config_* variables. A user-level
// "allow-scripts" setting makes the nested project install fail, so it is not passed on.
const npmEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^npm_config_allow[-_]scripts$/i.test(key)),
);
const runNpm = (args, cwd) =>
  execFileSync(process.execPath, [npmCli, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 180000,
    env: npmEnv,
  });
let cli, browser, vite, production;
const packageVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version;
async function waitForSource(project, predicate, file = 'App.tsx') {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (predicate(fs.readFileSync(path.join(project, file), 'utf8'))) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for the browser mutation to persist.');
}
try {
  // Pack with the repository's package manager, which rewrites workspace: ranges, and skip
  // `prepare` so its output stays out of the JSON.
  const packed = JSON.parse(
    execFileSync(
      'vp',
      ['pm', 'pack', '--json', '--pack-destination', temp, '--', '--ignore-scripts'],
      { cwd: root, encoding: 'utf8', timeout: 180000 },
    ),
  );
  fs.writeFileSync(
    path.join(temp, 'package.json'),
    JSON.stringify({ name: 'tenaoshi-isolated-consumer', private: true, type: 'module' }),
  );
  runNpm(
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--registry=https://registry.npmjs.org',
      packed.filename,
    ],
    temp,
  );
  const requireConsumer = createRequire(path.join(temp, 'package.json'));
  const entry = requireConsumer.resolve('tenaoshi');
  assert.ok(entry.startsWith(temp), 'Consumer must resolve the installed tarball');
  assert.equal(fs.lstatSync(path.dirname(entry)).isSymbolicLink(), false);
  const cliPath = path.join(path.dirname(entry), 'cli.js');
  const empty = path.join(temp, 'empty');
  fs.mkdirSync(empty);
  fs.writeFileSync(
    path.join(empty, 'tenaoshi.config.js'),
    'throw new Error("Help must not load config");',
  );
  const before = fs.readdirSync(empty);
  for (const flag of ['--help', '-h', '--version', '-v']) {
    const output = execFileSync(process.execPath, [cliPath, flag], {
      cwd: empty,
      encoding: 'utf8',
      timeout: 10000,
    });
    if (flag.includes('help') || flag === '-h') assert.match(output, /Usage: tenaoshi/);
    else assert.equal(output.trim(), packageVersion);
    assert.deepEqual(fs.readdirSync(empty), before, 'Informational flags must not write files');
  }
  console.log('PASS: isolated install and side-effect-free CLI flags');
  const { VERSION, transformJSXBatch } = await import(pathToFileURL(entry));
  assert.equal(VERSION, JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version);
  const source =
    'enum Mode { Active }\n' +
    'const App = () => <button className={cn("p-2", mode === Mode.Active && "underline")} />;\n';
  const edited = transformJSXBatch(source, [
    {
      line: 2,
      column: source.split('\n')[1].indexOf('<button') + 1,
      change: { type: 'class', property: 'padding', value: 16 },
    },
  ]);
  assert.equal(edited.code, source.replace('"p-2"', '"p-4"'));
  console.log('PASS: packed JSX writer loads Babel and preserves unrelated source');
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(path.dirname(entry), '../package.json')),
  );
  assert.equal(Object.hasOwn(manifest.dependencies, '@babel/core'), false);
  const { default: babelPlugin } = await import(
    pathToFileURL(requireConsumer.resolve('tenaoshi/babel-plugin'))
  );
  assert.equal(
    babelPlugin({ types: requireConsumer('@babel/types') }).name,
    'tenaoshi-source-stamping',
  );

  const project = path.join(temp, 'project');
  fs.mkdirSync(project);
  fs.writeFileSync(
    path.join(project, 'index.html'),
    '<html><head><style>@keyframes entrance { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } } main { animation: entrance 20s ease; }</style></head><body><script type="module" src="/App.tsx"></script></body></html>',
  );
  fs.writeFileSync(path.join(project, 'fixture.css'), '/* Acceptance fixture */\n');
  fs.writeFileSync(
    path.join(project, 'App.tsx'),
    `import './fixture.css';
function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (key === 'style') Object.assign(el.style, value);
      else el.setAttribute(key === 'className' ? 'class' : key, value);
    }
    el.append(...children.filter(child => child !== false && child !== null)); return el;
  }
  document.body.style.minHeight = '1400px';
  document.body.append(<button title="Fixture title" style={{ width: '160px', height: '60px' }}>Consumer button</button>);
  document.body.append(<main style={{ position: 'relative', width: '600px', height: '300px', marginTop: '140px' }}></main>);
`,
  );
  const { createServer, build, preview } = await import(
    pathToFileURL(requireConsumer.resolve('vite'))
  );
  const { tenaoshiSourceStamping } = await import(
    pathToFileURL(requireConsumer.resolve('tenaoshi/vite-plugin'))
  );
  // Exercise the tarball entry without installing app compilers next to it.
  for (const [name, runtime, filename, code] of [
    ['react', 'react', 'Card.jsx', 'export const Card = () => <p>Hi</p>'],
    ['solid', 'solid-js', 'Card.tsx', 'export const Card = () => <p class="card">Hi</p>'],
    ['vue', 'vue', 'Card.vue', '<template><p>Hi</p></template>'],
    ['svelte', 'svelte', 'Card.svelte', '<p>Hi</p>'],
    ['astro', 'astro', 'Card.astro', '---\nconst title = "Hi";\n---\n<p>{title}</p>'],
    ['html', 'vite', 'index.html', '<p>Hi</p>'],
  ]) {
    const dir = path.join(temp, name);
    fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ dependencies: { [runtime]: '*' } }),
    );
    const stamp = tenaoshiSourceStamping({ editor: false });
    await stamp.configResolved({ command: 'serve', root: dir });
    const id = path.join(dir, filename);
    const output =
      name === 'html'
        ? stamp.transformIndexHtml.handler(code, { filename: id })
        : stamp.transform.handler(code, id)?.code;
    assert.match(output, /<p[^>]* data-source="/, name);
    console.log('PASS: packaged Vite plugin stamps', filename);
  }
  // Serve one page without Vite's HTML transform to exercise Tenaoshi's standalone bridge.
  const standalonePage = {
    name: 'standalone-selection-fixture',
    configureServer(server) {
      server.middlewares.use('/linked-preview', (_request, answer) => {
        answer.setHeader('Content-Type', 'text/html');
        answer.end(
          '<!doctype html><html><head></head><body><a href="/">Return to app</a></body></html>',
        );
      });
      server.middlewares.use('/standalone-layout', (_request, answer) => {
        answer.setHeader('Content-Type', 'text/html');
        answer.end(
          '<!doctype html><html><head><script type="module" src="/@vite/client"></script></head><body><script type="module" src="/App.tsx"></script></body></html>',
        );
      });
    },
  };
  vite = await createServer({
    root: project,
    configFile: false,
    esbuild: { jsxFactory: 'h' },
    plugins: [standalonePage, tenaoshiSourceStamping()],
    server: { host: '127.0.0.1', port: 0, watch: { usePolling: true } },
  });
  await vite.listen();
  const targetPort = vite.httpServer.address().port;
  fs.writeFileSync(
    path.join(project, 'tenaoshi.config.json'),
    JSON.stringify({ port: 0, targetPort, defaultViewport: { width: 800, height: 600 } }),
  );
  cli = spawn(process.execPath, [cliPath, '--no-skills'], {
    cwd: project,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  cli.stdout.on('data', (data) => {
    logs += data;
  });
  cli.stderr.on('data', (data) => {
    logs += data;
  });
  // The installed CLI binds port zero and reports the OS-assigned port.
  const origin = await new Promise((resolve, reject) => {
    const deadline = Date.now() + 20000;
    const poll = setInterval(() => {
      const match = logs.match(/server listening on ws:\/\/127\.0\.0\.1:(\d+)\r?\n/);
      if (match && Number(match[1]) > 0) {
        clearInterval(poll);
        resolve(`http://127.0.0.1:${match[1]}`);
      } else if (Date.now() > deadline || cli.exitCode !== null) {
        clearInterval(poll);
        reject(new Error(logs));
      }
    }, 100);
  });
  console.log(`PASS: installed CLI reported its OS-assigned listening port (${origin})`);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1600, height: 1000 } });
  const outbound = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
      outbound.push(url.href);
      return route.abort();
    }
    return route.continue();
  });
  // Vite's HMR client connects to the preview origin; the proxy hands it to Vite.
  const hmrConnected = new Promise((resolve) =>
    page.on('websocket', (socket) => {
      if (!socket.url().includes('token=')) return;
      socket.on('framereceived', ({ payload }) => {
        if (String(payload).includes('"type":"connected"')) resolve(true);
      });
    }),
  );
  await page.goto(origin);
  await page.locator('.connection-label[data-state="ready"]').waitFor();
  const frame = page.frameLocator('iframe[title="App preview"]');
  await frame.locator('main').waitFor();
  const previewIsolation = await frame.locator('main').evaluate(() => {
    let canReadEditor = false;
    try {
      canReadEditor = !!window.parent.document;
    } catch {}
    return { origin: window.location.origin, canReadEditor };
  });
  assert.equal(previewIsolation.origin, origin.replace('127.0.0.1', 'localhost'));
  assert.equal(
    previewIsolation.canReadEditor,
    false,
    'The preview cannot read the editor document',
  );
  assert.equal(
    await Promise.race([hmrConnected, new Promise((resolve) => setTimeout(resolve, 10000, false))]),
    true,
    'Preview HMR socket must reach the dev server through the proxy',
  );
  assert.equal(
    await frame.locator('main').evaluate((el) => getComputedStyle(el).opacity),
    '1',
    'Design mode must not freeze entrance animations at opacity zero',
  );
  assert.equal(
    await frame.locator('main').evaluate((el) => getComputedStyle(el).animationName),
    'none',
  );
  assert.deepEqual(outbound, [], 'Editor must not request remote assets');
  assert.deepEqual(errors, [], 'Served editor must run without browser errors');
  console.log(
    'PASS: installed CLI serves the editor offline, with an isolated preview and HMR through the proxy',
  );

  await build({
    root: project,
    configFile: false,
    esbuild: { jsxFactory: 'h' },
    plugins: [],
    logLevel: 'error',
  });
  production = await preview({
    root: project,
    configFile: false,
    plugins: [],
    preview: { host: '127.0.0.1', port: 0 },
  });
  await page.goto(`http://127.0.0.1:${production.httpServer.address().port}`);
  const productionButton = page.getByRole('button', { name: 'Consumer button' });
  await productionButton.waitFor();
  assert.equal(await productionButton.getAttribute('data-source'), null);
  assert.deepEqual(outbound, []);
  assert.deepEqual(errors, []);
  console.log('PASS: production build renders without Tenaoshi');

  await page.goto(origin);
  await page.locator('.connection-label[data-state="ready"]').waitFor();
  const reactFrame = page.frameLocator('iframe[title="App preview"]');
  const reactButton = reactFrame.getByRole('button', { name: 'Consumer button' });
  const reactLayer = page.getByRole('button', { name: 'Consumer button', exact: true });
  await reactButton.hover();
  await reactLayer.locator('..').and(page.locator('[data-hovered="true"]')).waitFor();
  await page.getByRole('button', { name: 'Lock Consumer button', exact: true }).click();
  await reactButton.click();
  await page.getByText(/Selection includes a locked layer/).waitFor();
  await page.getByRole('button', { name: 'Unlock Consumer button', exact: true }).click();
  // The following Width and padding edits must work without reselecting.

  await page.getByRole('button', { name: 'Consumer button', exact: true, pressed: true }).waitFor();
  const reactWidth = page.getByRole('textbox', { name: 'Width', exact: true });
  async function waitForStyles(locator, expected) {
    const actual = await pollPreview(
      () =>
        locator.evaluate(
          (element, properties) =>
            Object.fromEntries(
              properties.map((property) => [
                property,
                getComputedStyle(element).getPropertyValue(property),
              ]),
            ),
          Object.keys(expected),
        ),
      (values) => Object.entries(expected).every(([property, value]) => values[property] === value),
    );
    assert.deepEqual(actual, expected);
  }

  const padding = page.getByRole('textbox', { name: 'Top padding', exact: true });
  const originalWidth = await reactWidth.inputValue();
  await reactWidth.fill('-3');
  await reactWidth.press('Enter');
  await page.getByRole('alert').filter({ hasText: 'Enter a non-negative pixel value.' }).waitFor();
  assert.equal(
    await reactWidth.inputValue(),
    originalWidth,
    'An invalid edit returns to the live value',
  );
  await reactWidth.fill('320');
  await reactWidth.press('Enter');
  await waitForSource(project, (css) => /width:\s*320px/.test(css), 'fixture.css');
  await waitForStyles(reactButton, { width: '320px' });
  await padding.fill('18');
  await padding.press('Enter');
  await waitForSource(project, (css) => /padding-top:\s*18px/.test(css), 'fixture.css');
  await waitForStyles(reactButton, { 'padding-top': '18px' });
  await page.getByRole('button', { name: 'Consumer button', exact: true, pressed: true }).waitFor();
  assert.deepEqual(outbound, []);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: packaged Astryx React editor, canvas selection, and sequential source edits after reload',
  );

  await page.getByRole('combobox', { name: 'Display', exact: true }).click();
  await page.getByRole('option', { name: 'Flex', exact: true }).click();
  await waitForSource(project, (css) => /display:\s*flex/.test(css), 'fixture.css');
  await waitForStyles(reactButton, { display: 'flex' });
  await page
    .getByRole('group', { name: 'Direction', exact: true })
    .getByRole('button', { name: 'Vertical', exact: true })
    .click();
  await waitForStyles(reactButton, { 'flex-direction': 'column' });
  // CSS can render before Properties finishes refreshing the matching rules.
  // Keyboard presses need an enabled target, even after waitForStyles succeeds.
  await page
    .getByRole('group', { name: 'Direction', exact: true })
    .getByRole('button', { name: 'Vertical', exact: true, pressed: true, disabled: false })
    .waitFor();
  await page.getByRole('button', { name: 'Wrap', exact: true, disabled: false }).press('Space');
  await waitForStyles(reactButton, { 'flex-wrap': 'wrap' });
  const alignmentGrid = page.getByRole('group', { name: 'Alignment', exact: true });
  await alignmentGrid
    .getByRole('button', { name: 'Top left', disabled: false })
    .press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  assert.ok(
    await alignmentGrid
      .getByRole('button', { name: 'Middle center' })
      .evaluate((el) => el === document.activeElement),
  );
  await page.keyboard.press('Enter');
  await waitForStyles(reactButton, { 'justify-content': 'center', 'align-items': 'center' });
  for (const [label, value, style] of [
    ['Row gap', '12', 'row-gap: 12px'],
    ['Left margin', '-4', 'margin-left: -4px'],
    ['Font size', '20', 'font-size: 20px'],
    ['Fill', '#2255bb', 'background-color: rgb(34, 85, 187)'],
    ['Opacity', '85', 'opacity: 0.85'],
  ]) {
    const field = page.getByRole('textbox', { name: label, exact: true });
    await field.fill(value);
    await field.press('Enter');
    const [property, valueInPreview] = style.split(': ');
    await waitForStyles(reactButton, { [property]: valueInPreview });
  }
  await reactLayer.and(page.getByRole('button', { pressed: true })).waitFor();
  console.log(
    'PASS: flex direction, gap, margin, typography, fill, and opacity persist to the live preview',
  );

  const layersPanel = page.getByRole('complementary', { name: 'Layers panel' });
  const layersToggle = page.getByRole('button', { name: 'Layers', exact: true });
  await layersToggle.click();
  await layersPanel.waitFor({ state: 'hidden' });
  await layersToggle.click();
  await reactLayer.and(page.getByRole('button', { pressed: true })).waitFor();

  const historyTools = page.getByRole('group', { name: 'History', exact: true });
  const tools = page.getByRole('toolbar', { name: 'Canvas tools' });
  const zoom = tools.locator('output');
  const initialZoom = await zoom.textContent();
  await tools.getByRole('button', { name: 'Zoom in' }).click();
  assert.notEqual(await zoom.textContent(), initialZoom);
  await tools.getByRole('button', { name: 'Fit' }).click();
  assert.equal(await zoom.textContent(), initialZoom);

  const viewport = page.getByRole('combobox', { name: 'Viewport', exact: true });
  const viewportSize = () =>
    reactFrame.locator('html').evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const desktopViewport = await viewportSize();
  async function chooseViewport(name) {
    await viewport.click();
    await page.getByRole('option', { name, exact: true }).click();
  }
  await chooseViewport('Tablet');
  assert.deepEqual(await viewportSize(), { width: 768, height: desktopViewport.height });
  await chooseViewport('Mobile');
  assert.deepEqual(await viewportSize(), { width: 390, height: desktopViewport.height });
  assert.ok(
    await reactFrame.locator('html').evaluate(() => matchMedia('(max-width: 480px)').matches),
  );
  await tools.getByRole('button', { name: 'Zoom in' }).click();
  assert.equal((await viewportSize()).width, 390);
  await chooseViewport('Custom');
  const customWidth = page.getByRole('textbox', { name: 'Viewport width' });
  await customWidth.fill('239');
  await customWidth.press('Enter');
  assert.equal((await viewportSize()).width, 390);
  await customWidth.fill('540');
  await customWidth.press('Enter');
  assert.equal((await viewportSize()).width, 540);
  assert.equal(
    await reactFrame.locator('html').evaluate(() => matchMedia('(max-width: 480px)').matches),
    false,
  );
  await chooseViewport('Desktop');
  assert.deepEqual(await viewportSize(), desktopViewport);
  await chooseViewport('Custom');
  assert.equal((await viewportSize()).width, 540);
  await chooseViewport('Desktop');
  await tools.getByRole('button', { name: 'Fit' }).click();
  console.log('PASS: responsive iframe viewport, remembered custom width, and independent zoom');

  await tools.getByRole('button', { name: 'Preview', exact: true }).click();
  await reactFrame.locator('html:not([data-tenaoshi-design-mode])').waitFor();
  await reactButton.evaluate(() => window.location.assign('/linked-preview'));
  const returnLink = reactFrame.getByRole('link', { name: 'Return to app' });
  assert.equal(await returnLink.getAttribute('href'), '/');
  await page.getByRole('button', { name: 'Return to app', exact: true }).waitFor();
  await reactFrame.locator('html:not([data-tenaoshi-design-mode])').waitFor();
  await returnLink.click();
  await reactLayer.waitFor();
  await reactLayer.click();
  await tools.getByRole('button', { name: 'Select', exact: true, pressed: true }).waitFor();
  await reactFrame
    .locator('button[data-tenaoshi-selected]')
    .filter({ hasText: 'Consumer button' })
    .waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'PASS: collapsible layers, zoom, and interactive preview navigation with authored URLs',
  );

  const appFile = path.join(project, 'App.tsx');
  fs.appendFileSync(
    appFile,
    `\ndocument.body.append(<section className="auto-layout-fixture" style={{ width: '300px', height: '220px' }}>
  <p>Alpha layer</p><p>Beta layer</p><p>Gamma layer</p>
</section>);
document.body.append(<section className="legacy-layout-fixture">
  <div style={{ display: 'flex', flexDirection: 'column' }}><p>Legacy layer</p></div>
</section>);\n`,
  );
  const layoutFixture = reactFrame.locator('.auto-layout-fixture');
  const alpha = layersPanel.getByRole('button', { name: 'Alpha layer', exact: true });
  const beta = layersPanel.getByRole('button', { name: 'Beta layer', exact: true });
  const gamma = layersPanel.getByRole('button', { name: 'Gamma layer', exact: true });
  await alpha.click();
  await gamma.click({ modifiers: ['Shift'] });
  await page.getByText('2 layers selected', { exact: true }).waitFor();
  await reactFrame.locator('html[data-tenaoshi-workbench-overlay="multiple"]').waitFor();
  const sharedSpacing = page.getByRole('region', { name: 'Shared spacing' });
  await sharedSpacing
    .getByText('To edit gaps together, select only flex or grid containers.')
    .waitFor();
  assert.equal(await sharedSpacing.getByRole('textbox', { name: 'Row gap' }).count(), 0);
  await sharedSpacing.getByRole('textbox', { name: 'Top padding' }).waitFor();
  const beforeWrap = fs.readFileSync(appFile, 'utf8');
  await page.keyboard.press('Shift+A');
  await page.getByRole('alert').filter({ hasText: 'Group only adjacent siblings' }).waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeWrap);
  await gamma.click({ modifiers: ['Shift'] });
  await beta.click({ modifiers: ['Shift'] });
  await page.getByText('2 layers selected', { exact: true }).waitFor();
  await page.keyboard.press('Shift+A');
  const wrapper = layoutFixture.locator('[data-gl-auto-layout]');
  await wrapper.locator(':scope > p').nth(1).waitFor();
  assert.deepEqual(await wrapper.locator(':scope > p').allTextContents(), [
    'Alpha layer',
    'Beta layer',
  ]);
  await wrapper.and(layoutFixture.locator('[data-tenaoshi-selected]')).waitFor();
  await waitForSource(project, (code) =>
    /<div(?=[^>]*className=)(?=[^>]*data-gl-auto-layout)[^>]*>\s*<p>Alpha layer<\/p><p>Beta layer<\/p>/.test(
      code,
    ),
  );
  await waitForStyles(wrapper, { display: 'flex', 'flex-direction': 'column' });
  assert.equal(await wrapper.getAttribute('data-gl-auto-layout'), '');
  const wrappedSource = fs.readFileSync(appFile, 'utf8');
  const removeLayout = page.getByRole('button', { name: 'Remove auto layout', exact: true });
  await removeLayout.click();
  await wrapper.waitFor({ state: 'hidden' });
  await layoutFixture.locator(':scope > p').nth(2).waitFor();
  assert.deepEqual(await layoutFixture.locator(':scope > p').allTextContents(), [
    'Alpha layer',
    'Beta layer',
    'Gamma layer',
  ]);
  await alpha.and(page.getByRole('button', { pressed: true })).waitFor();
  const unwrappedSource = fs.readFileSync(appFile, 'utf8');
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  await wrapper.locator(':scope > p').nth(1).waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), wrappedSource);
  const gammaPreview = layoutFixture.getByText('Gamma layer', { exact: true });
  await gammaPreview.evaluate((el) => {
    el.tabIndex = -1;
    el.focus();
  });
  await page.keyboard.press('Control+Shift+Z');
  await wrapper.waitFor({ state: 'hidden' });
  await layoutFixture.locator(':scope > p').nth(2).waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), unwrappedSource);
  console.log(
    'PASS: Undo restores the saved wrapper and Redo from inside the canvas removes it again',
  );

  const legacyWrapper = reactFrame.locator('.legacy-layout-fixture > div');
  await legacyWrapper.click({ position: { x: 3, y: 3 } });
  await removeLayout.click();
  await legacyWrapper.waitFor({ state: 'hidden' });
  await reactFrame.locator('.legacy-layout-fixture > p').waitFor();
  console.log(
    'PASS: unwrapping current and legacy auto layouts restores child order and selection',
  );

  const fixtureLayer = layersPanel.getByRole('button', {
    name: 'auto-layout-fixture',
    exact: true,
  });
  await fixtureLayer.click();
  await reactFrame.locator('.auto-layout-fixture[data-tenaoshi-selected]').waitFor();
  await fixtureLayer.and(page.getByRole('button', { pressed: true })).waitFor();
  const fixtureHeading = layoutFixture.locator(':scope > p').last();
  await fixtureHeading.evaluate((el) => {
    el.tabIndex = -1;
    el.focus();
  });
  await page.keyboard.press('Shift+A');
  await waitForStyles(layoutFixture, { display: 'flex' });
  assert.deepEqual(errors, []);
  console.log(
    'PASS: Shift+A wraps adjacent siblings, selects the wrapper, and works inside the preview',
  );

  fs.appendFileSync(
    appFile,
    `\ndocument.body.append(<section className="resize-fixture" style={{ display: 'flex', width: '360px', height: '140px', columnGap: '12px' }}>
  <div className="resize-target" style={{ flexGrow: '0', flex: '0 0 auto', width: '80px', height: '40px' }}>Size target</div>
  <div style={{ flex: '0 0 auto', width: '100px' }}>Fixed sibling</div>
</section>);\n`,
  );
  const resizeTarget = reactFrame.locator('.resize-target');
  const resizeLayer = layersPanel.getByRole('button', { name: 'Size target', exact: true });
  // Let the current page receive the source update before navigating, so its
  // pending Vite reload cannot interrupt the navigation to the raw HTML route.
  await resizeTarget.waitFor();
  await Promise.all([
    page.waitForEvent(
      'framenavigated',
      (frame) => new URL(frame.url()).pathname === '/standalone-layout',
    ),
    reactButton.evaluate(() => window.location.assign('/standalone-layout')),
  ]);
  await resizeTarget.waitFor();
  await resizeLayer.click();
  await resizeTarget.and(reactFrame.locator('[data-tenaoshi-selected]')).waitFor();

  async function chooseSize(axis, mode) {
    await page.getByRole('combobox', { name: axis + ' mode', exact: true }).click();
    await page.getByRole('option', { name: mode, exact: true }).click();
  }
  await chooseSize('Width', 'Fill');
  await waitForStyles(resizeTarget, { flex: '1 1 0px' });
  assert.equal(await resizeTarget.evaluate((el) => el.offsetWidth), 248);
  await chooseSize('Height', 'Fill');
  await waitForStyles(resizeTarget, { height: '140px' });
  assert.equal(await resizeTarget.evaluate((el) => el.offsetHeight), 140);
  await chooseSize('Width', 'Hug');
  await waitForSource(
    project,
    (css) => /\.resize-target\s*\{[^}]*width:\s*fit-content/.test(css),
    'fixture.css',
  );
  await page
    .getByRole('combobox', { name: 'Width mode', exact: true })
    .filter({ hasText: 'Hug' })
    .waitFor();
  const huggedWidth = await pollPreview(
    () => resizeTarget.evaluate((el) => el.offsetWidth),
    (width) => width > 0 && width < 100,
  );
  assert.ok(huggedWidth > 0 && huggedWidth < 100);
  assert.equal(await resizeTarget.evaluate((el) => el.offsetHeight), 140);
  await chooseSize('Width', 'Fixed');
  await page
    .getByRole('combobox', { name: 'Width mode', exact: true })
    .filter({ hasText: 'Fixed' })
    .waitFor();
  const fixedWidth = page.getByRole('textbox', { name: 'Width', exact: true });
  await fixedWidth.fill('120');
  await fixedWidth.press('Enter');
  await waitForStyles(resizeTarget, { width: '120px' });
  assert.equal(await resizeTarget.evaluate((el) => el.offsetWidth), 120);
  await page.reload();
  await resizeLayer.click();
  await page
    .getByRole('combobox', { name: 'Width mode', exact: true })
    .getByText('Fixed', { exact: true })
    .waitFor();
  await page
    .getByRole('combobox', { name: 'Height mode', exact: true })
    .getByText('Fill', { exact: true })
    .waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'PASS: Hug, Fill on both axes, and Fixed sizing persist and reflect the authored styles',
  );

  fs.appendFileSync(
    appFile,
    `\ndocument.body.append(<section className="reorder-fixture">
  <div className="moving-layer"><strong>Nested child</strong></div>
  <p>First anchor</p>
  <p>Second anchor</p>
</section>);\n`,
  );
  const reorderFixture = reactFrame.locator('.reorder-fixture');
  await reorderFixture.waitFor();
  await page.reload();
  const movingLayer = layersPanel.getByRole('button', { name: 'moving-layer', exact: true });
  const movingRow = movingLayer.locator('..');
  const secondRow = layersPanel
    .getByRole('button', { name: 'Second anchor', exact: true })
    .locator('..');
  await movingRow.scrollIntoViewIfNeeded();
  await secondRow.scrollIntoViewIfNeeded();
  const grip = await movingRow.locator('.layer-grip').boundingBox();
  const target = await secondRow.boundingBox();
  assert.ok(grip && target);
  const beforeDrag = fs.readFileSync(appFile, 'utf8');
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height - 4, { steps: 5 });
  await secondRow.and(layersPanel.locator('[data-drop="after"]')).waitFor();
  await movingRow.and(layersPanel.locator('[data-dragged="true"]')).waitFor();
  await page.keyboard.press('Escape');
  await movingRow.and(layersPanel.locator('[data-dragged="false"]')).waitFor();
  assert.equal(await layersPanel.locator('[data-drop]').count(), 0);
  await page.mouse.up();
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeDrag);
  await secondRow.and(layersPanel.locator('[data-drop="after"]')).waitFor({ state: 'hidden' });

  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height - 4, { steps: 5 });
  await secondRow.and(layersPanel.locator('[data-drop="after"]')).waitFor();
  await page.mouse.up();
  await reorderFixture.locator(':scope > .moving-layer:last-child > strong').waitFor();
  await movingLayer.and(page.getByRole('button', { pressed: true })).waitFor();
  const afterDrag = fs.readFileSync(appFile, 'utf8');
  assert.ok(afterDrag.indexOf('Second anchor') < afterDrag.indexOf('className="moving-layer"'));
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  await reorderFixture.locator(':scope > .moving-layer:first-child').waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeDrag);
  await historyTools.getByRole('button', { name: 'Redo', exact: true }).click();
  await reorderFixture.locator(':scope > .moving-layer:last-child').waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), afterDrag);
  await movingLayer.press('Alt+ArrowUp');
  await reorderFixture.locator(':scope > .moving-layer:nth-child(2)').waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'PASS: layer drag indicator, Escape, sibling order, keyboard movement, and Undo/Redo',
  );

  fs.appendFileSync(
    appFile,
    `\ndocument.body.append(<section className="reparent-fixture">
  <div className="origin-parent"><div className="relocated-layer"><strong>Keep this descendant</strong></div></div>
  <aside className="destination-parent" />
</section>);\n`,
  );
  const reparentFixture = reactFrame.locator('.reparent-fixture');
  const relocatedLayer = layersPanel.getByRole('button', { name: 'relocated-layer', exact: true });
  const destinationRow = layersPanel
    .getByRole('button', { name: 'destination-parent', exact: true })
    .locator('..');
  await reparentFixture.waitFor();
  const beforeReparent = fs.readFileSync(appFile, 'utf8');
  await relocatedLayer.scrollIntoViewIfNeeded();
  await destinationRow.scrollIntoViewIfNeeded();
  const reparentGrip = await relocatedLayer.locator('..').locator('.layer-grip').boundingBox();
  const reparentDrop = await destinationRow.boundingBox();
  assert.ok(reparentGrip && reparentDrop);
  await page.mouse.move(
    reparentGrip.x + reparentGrip.width / 2,
    reparentGrip.y + reparentGrip.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    reparentDrop.x + reparentDrop.width / 2,
    reparentDrop.y + reparentDrop.height / 2,
    { steps: 5 },
  );
  await destinationRow.and(layersPanel.locator('[data-drop="inside"]')).waitFor();
  await page.mouse.up();
  await reparentFixture.locator('.destination-parent > .relocated-layer > strong').waitFor();
  await relocatedLayer.and(page.getByRole('button', { pressed: true })).waitFor();
  const afterReparent = fs.readFileSync(appFile, 'utf8');
  assert.notEqual(afterReparent, beforeReparent);
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  await reparentFixture.locator('.origin-parent > .relocated-layer > strong').waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeReparent);
  await historyTools.getByRole('button', { name: 'Redo', exact: true }).click();
  await reparentFixture.locator('.destination-parent > .relocated-layer > strong').waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), afterReparent);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: drag into an empty parent, retain descendants and selection, and Undo/Redo the move',
  );

  await relocatedLayer.click();
  const descendant = reparentFixture.getByText('Keep this descendant', { exact: true });
  await reparentFixture.locator('.relocated-layer[data-tenaoshi-workbench-draggable]').waitFor();
  await descendant.click();
  await layersPanel
    .getByRole('button', { name: 'Keep this descendant', exact: true, pressed: true })
    .waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), afterReparent);

  fs.appendFileSync(
    appFile,
    `\ndocument.body.append(<p className="direct-edit-fixture" style={{ position: 'fixed', left: '100px', top: '100px', width: '120px', height: '48px' }}>Canvas text</p>);\n`,
  );
  const direct = reactFrame.locator('.direct-edit-fixture');
  await direct.waitFor();
  await layersPanel.getByRole('button', { name: 'Canvas text', exact: true }).click();
  await direct.and(reactFrame.locator('[data-tenaoshi-selected]')).waitFor();
  const directHandle = page.getByRole('button', {
    name: 'Resize from the bottom-right edge',
    exact: true,
  });
  await directHandle.waitFor();
  const resizeBox = await directHandle.boundingBox();
  const directBox = await direct.boundingBox();
  assert.ok(resizeBox && directBox);
  const canvasScale =
    directBox.width / (await direct.evaluate((element) => element.getBoundingClientRect().width));
  const sourceBeforeResize = fs.readFileSync(appFile, 'utf8');
  const resizeX = resizeBox.x + resizeBox.width / 2;
  const resizeY = resizeBox.y + resizeBox.height / 2;
  await page.mouse.move(resizeX, resizeY);
  await page.mouse.down();
  await page.mouse.move(resizeX + 40 * canvasScale, resizeY + 12 * canvasScale, { steps: 5 });
  await direct.and(reactFrame.locator('[style*="width: 160px"]')).waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), sourceBeforeResize);
  await page.mouse.up();
  await waitForSource(
    project,
    (css) => /\.direct-edit-fixture\s*\{[^}]*width:\s*160px/.test(css),
    'fixture.css',
  );
  assert.doesNotMatch(fs.readFileSync(appFile, 'utf8'), /direct-edit-fixture[^>]*width:/);
  await waitForStyles(direct, { height: '60px' });

  async function editCanvasText(value) {
    await direct.dblclick();
    const editable = direct.and(reactFrame.locator('[contenteditable="plaintext-only"]'));
    await editable.waitFor();
    await editable.fill(value);
    await editable.press('Enter');
  }
  await editCanvasText('Edited on the canvas');
  await waitForSource(project, (code) => code.includes('>Edited on the canvas</p>'));
  await direct.filter({ hasText: /^Edited on the canvas$/ }).waitFor();
  console.log(
    'PASS: direct canvas resize previews before save, and a double-click text edit persists',
  );

  await page.reload();
  await layersPanel.getByRole('button', { name: 'Edited on the canvas', exact: true }).click();
  await direct.and(reactFrame.locator('[data-tenaoshi-selected]')).waitFor();
  const mode = page.getByLabel('Writeback mode');
  await mode.selectOption('staged');
  const beforeStaging = fs.readFileSync(appFile, 'utf8');
  const beforeStagingCss = fs.readFileSync(path.join(project, 'fixture.css'), 'utf8');
  const review = page.getByRole('button', { name: 'Review changes', exact: true });
  const diff = page.getByRole('dialog', { name: 'Source changes', exact: true });
  await reactWidth.fill('210');
  await reactWidth.press('Enter');
  await review.waitFor();
  await waitForStyles(direct, { width: '160px' });
  await editCanvasText('Staged canvas text');
  await direct.filter({ hasText: /^Staged canvas text$/ }).waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeStaging);
  const editorViewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 800 });
  const propertiesToggle = page.getByRole('button', { name: 'Properties', exact: true });
  const propertiesBox = await propertiesToggle.boundingBox();
  assert.ok(
    propertiesBox && propertiesBox.x + propertiesBox.width <= 320,
    'Staged review must leave the header controls accessible',
  );
  const sharedStatus = page.locator('.connection-label').filter({ hasText: 'MCP sharing' });
  async function checkSharingHeader() {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await sharedStatus.waitFor();
      assert.ok(
        await sharedStatus.evaluate(
          (el) =>
            parseFloat(getComputedStyle(el).fontSize) >= 11 &&
            el.scrollHeight <= el.clientHeight + 1,
        ),
        'MCP sharing must remain readable when Properties is closed',
      );
      assert.ok(
        await page
          .locator('.workbench-header')
          .evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),
        'All header controls must fit without scrolling at ' + width + 'px',
      );
      const box = await propertiesToggle.boundingBox();
      assert.ok(box && box.x + box.width <= width, 'Sharing must leave Properties reachable');
    }
  }
  await page.setViewportSize(editorViewport);
  await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
  const sharePreview = page.getByRole('checkbox', { name: 'Share with MCP' });
  await sharePreview.check();
  await checkSharingHeader();
  await review.click();
  await diff
    .getByText(/Staged canvas text/)
    .first()
    .waitFor();
  await diff
    .getByText(/width: 210px/)
    .first()
    .waitFor();
  await diff.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await diff.waitFor({ state: 'hidden' });
  await checkSharingHeader();
  const toolsMenu = page.getByRole('button', { name: 'Tools', exact: true });
  for (const control of [toolsMenu, mode, propertiesToggle]) {
    const box = await control.boundingBox();
    assert.ok(
      box && box.x >= 0 && box.x + box.width <= 320,
      'Header controls must fit after discarding a draft',
    );
  }
  await page.setViewportSize(editorViewport);
  await sharePreview.uncheck();
  await page.getByRole('tab', { name: 'Properties', exact: true }).click();
  console.log('PASS: mobile header shows active MCP sharing during and after staged review');
  await direct.filter({ hasText: /^Edited on the canvas$/ }).waitFor();
  await waitForStyles(direct, { width: '160px' });
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeStaging);
  assert.equal(fs.readFileSync(path.join(project, 'fixture.css'), 'utf8'), beforeStagingCss);

  await reactWidth.fill('205');
  await reactWidth.press('Enter');
  await editCanvasText('Save both edits');
  await review.click();
  await diff
    .getByText(/Save both edits/)
    .first()
    .waitFor();
  const applyStaging = diff.getByRole('button', { name: 'Apply changes', exact: true });
  await applyStaging.click();
  await diff.waitFor({ state: 'hidden' });
  await waitForSource(
    project,
    (css) => /\.direct-edit-fixture\s*\{[^}]*width:\s*205px/.test(css),
    'fixture.css',
  );
  await waitForSource(project, (code) => code.includes('>Save both edits</p>'));
  await direct.filter({ hasText: /^Save both edits$/ }).waitFor();
  await mode.selectOption('instant');
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForSource(project, (source) => source === beforeStaging);
  await waitForSource(project, (css) => css === beforeStagingCss, 'fixture.css');
  await page.reload();
  await direct.filter({ hasText: /^Edited on the canvas$/ }).waitFor();
  await waitForStyles(direct, { width: '160px' });
  assert.deepEqual(errors, []);
  console.log(
    'PASS: stage style and canvas text, review the actual diff, discard, and apply as one Undo step',
  );

  await layersPanel.getByRole('button', { name: 'Edited on the canvas', exact: true }).click();
  const leftRuler = page.getByRole('button', { name: 'Draw vertical guide', exact: true });
  const moveBorder = page.getByRole('button', { name: 'Move layer', exact: true });
  await moveBorder.waitFor();
  await reactFrame.locator('html[data-tenaoshi-workbench-overlay="single"]').waitFor();
  assert.equal(await page.locator('.canvas-selection-size').textContent(), '160 × 60');
  assert.equal(await page.locator('.ruler-selection').count(), 2);

  // At 20% the mobile artboard is narrower than the signed distance label.
  await chooseViewport('Mobile');
  const zoomOut = tools.getByRole('button', { name: 'Zoom out' });
  for (let step = 0; step < 12 && (await zoomOut.isEnabled()); step++) await zoomOut.click();
  await tools.getByRole('button', { name: 'Zoom in' }).click();
  await page.locator('output[aria-label="Zoom"]').filter({ hasText: '20%' }).waitFor();
  const tinyBoard = await page.locator('iframe[title="App preview"]').boundingBox();
  assert.ok(Math.abs(tinyBoard.width - 78) < 1);
  // Wait for the scaled iframe to settle and receive pointer events before
  // sampling the drag origin. The zoom readout can update a frame earlier.
  await direct.hover({ trial: true });
  const tinyLayer = await direct
    .and(reactFrame.locator('[data-tenaoshi-workbench-draggable]'))
    .boundingBox();
  const center = { x: tinyLayer.x + tinyLayer.width / 2, y: tinyLayer.y + tinyLayer.height / 2 };
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x - 14, center.y + 11, { steps: 3 });
  const distance = page.locator('.canvas-selection-size').filter({ hasText: /ΔX -.*ΔY .*px/ });
  await distance.waitFor();
  const scene = page.locator('.canvas-scroll');
  const visibleEnds = () =>
    distance.evaluate((badge) => {
      const rect = badge.getBoundingClientRect();
      const old = badge.style.pointerEvents;
      badge.style.pointerEvents = 'auto';
      const visible = [rect.left + 2, rect.right - 2].map(
        (x) => document.elementFromPoint(x, rect.top + rect.height / 2) === badge,
      );
      badge.style.pointerEvents = old;
      return visible;
    });
  assert.deepEqual(
    await visibleEnds(),
    [true, true],
    'both ends of the distance badge are visible',
  );
  for (const edge of ['left', 'right', 'center']) {
    await scene.evaluate(async (element, side) => {
      const view = element.getBoundingClientRect();
      const board = element.querySelector('.artboard-frame').getBoundingClientRect();
      const inset =
        side === 'left'
          ? 1
          : side === 'right'
            ? view.width - board.width - 1
            : (view.width - board.width) / 2;
      element.scrollLeft += board.left - view.left - inset;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, edge);
    assert.deepEqual(await visibleEnds(), [true, true], edge);
  }
  const originalScroll = await scene.evaluate((element) => element.scrollTop);
  for (const edge of ['bottom', 'top']) {
    await scene.evaluate(async (element, side) => {
      const view = element.getBoundingClientRect();
      const layer = element.querySelector('.tenaoshi-canvas-resize').getBoundingClientRect();
      element.scrollTop +=
        side === 'bottom' ? layer.bottom - view.bottom + 5 : layer.top - view.top - 5;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, edge);
    const layer = await scene.locator('.tenaoshi-canvas-resize').boundingBox();
    const badge = await distance.boundingBox();
    assert.ok(
      edge === 'bottom' ? badge.y + badge.height <= layer.y : badge.y >= layer.y + layer.height,
      edge,
    );
    assert.deepEqual(await visibleEnds(), [true, true], edge);
  }
  await scene.evaluate((element, top) => {
    element.scrollTop = top;
  }, originalScroll);
  const duringScroll = page.evaluate(
    () =>
      new Promise((resolve) => {
        const outline = document.querySelector('.tenaoshi-canvas-resize');
        const observer = new MutationObserver(() => {
          if (outline.dataset.scrolling !== 'true') return;
          observer.disconnect();
          resolve(
            !document
              .querySelector('.canvas-label-host .canvas-selection-size')
              ?.checkVisibility({ visibilityProperty: true }),
          );
        });
        observer.observe(outline, { attributes: true, attributeFilter: ['data-scrolling'] });
        setTimeout(() => {
          observer.disconnect();
          resolve(false);
        }, 3000);
      }),
  );
  await direct.evaluate(() => window.scrollBy(0, 125));
  assert.equal(await duringScroll, true, 'hide drag distances until scrolling settles');
  await distance.waitFor();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await distance.waitFor({ state: 'hidden' });
  await chooseViewport('Desktop');
  await tools.getByRole('button', { name: 'Fit' }).click();
  await moveBorder.waitFor();
  console.log('PASS: signed drag distances remain visible at 20% mobile zoom');

  // With the canvas magnified, panning moves the origin ticks while the rails stay at the viewport edges.
  const topZero = page.locator('.guide-rail[data-axis="x"] .ruler-tick[data-zero]');
  for (let step = 0; step < 5; step++) await tools.getByRole('button', { name: 'Zoom in' }).click();
  // Zoom buttons keep the canvas centre in place, so bring the artboard origin back into view first.
  await scene.evaluate((element) => {
    const view = element.getBoundingClientRect();
    const board = element.querySelector('.artboard-frame').getBoundingClientRect();
    element.scrollLeft += board.left - view.left - 48;
    element.scrollTop += board.top - view.top - 48;
  });
  await topZero.waitFor();
  const zeroBeforePan = await topZero.boundingBox();
  const rulerBeforePan = await leftRuler.boundingBox();
  assert.ok(zeroBeforePan && rulerBeforePan);
  await scene.evaluate((element) => {
    element.scrollLeft += 16;
  });
  await page.waitForFunction((x) => {
    const tick = document.querySelector('.guide-rail[data-axis="x"] .ruler-tick[data-zero]');
    return tick && Math.abs(tick.getBoundingClientRect().x - x) <= 1;
  }, zeroBeforePan.x - 16);
  assert.deepEqual(await leftRuler.boundingBox(), rulerBeforePan);
  await tools.getByRole('button', { name: 'Fit' }).click();

  const rulerBox = await leftRuler.boundingBox();
  const iframeBox = await page.locator('iframe[title="App preview"]').boundingBox();
  const movingBox = await direct.boundingBox();
  const startX = await direct.evaluate((element) => element.getBoundingClientRect().left);
  assert.ok(rulerBox && iframeBox && movingBox);
  const guideScale =
    movingBox.width / (await direct.evaluate((element) => element.getBoundingClientRect().width));
  const stageX = Math.round(startX + 40);
  const railY = movingBox.y + movingBox.height / 2;
  await page.mouse.move(rulerBox.x + rulerBox.width / 2, railY);
  await page.mouse.down();
  await page.mouse.move(iframeBox.x + stageX * guideScale, railY, { steps: 6 });
  await page.mouse.up();
  const guide = page.getByRole('button', { name: /^Vertical guide at \d+ px$/ });
  await guide.waitFor();
  const guideX = Number((await guide.getAttribute('aria-label')).match(/\d+/)[0]);
  await direct.and(reactFrame.locator('[data-tenaoshi-workbench-draggable]')).waitFor();
  const snapGuide = page.locator('.tenaoshi-canvas-snap-guide[data-axis="x"]');
  async function startBorderDrag() {
    await moveBorder.waitFor();
    const hit = await page.waitForFunction(() => {
      const border = document.querySelector('.tenaoshi-canvas-move-border');
      if (!border) return false;
      const bounds = border.getBoundingClientRect();
      // The ruler guide can cover part of the border.
      const y = bounds.y + 3;
      for (const fraction of [0.25, 0.75]) {
        const x = bounds.x + bounds.width * fraction;
        if (document.elementFromPoint(x, y) === border) return { x, y };
      }
      return false;
    });
    const { x, y } = await hit.jsonValue();
    await page.mouse.move(x, y);
    await page.mouse.down();
    return { x, y };
  }

  // Change scale by keyboard while the border still holds the pointer.
  const fitZoom = await zoom.textContent();
  const cssBeforeZoom = fs.readFileSync(path.join(project, 'fixture.css'), 'utf8');
  const borderStart = await startBorderDrag();
  await page.mouse.move(borderStart.x + (guideX - startX) * guideScale, borderStart.y, {
    steps: 5,
  });
  await snapGuide.waitFor();
  const dragLabel = page.locator('.canvas-label-host .canvas-selection-size');
  await dragLabel.waitFor();
  await tools.getByRole('button', { name: 'Zoom in' }).press('Enter');
  assert.notEqual(await zoom.textContent(), fitZoom);
  await snapGuide.waitFor({ state: 'detached' });
  await dragLabel.waitFor({ state: 'detached' });
  await waitForStyles(direct, { translate: 'none' });
  await page.mouse.up();
  assert.equal(fs.readFileSync(path.join(project, 'fixture.css'), 'utf8'), cssBeforeZoom);
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeStaging);
  await tools.getByRole('button', { name: 'Fit' }).click();
  await direct.hover({ trial: true });
  console.log(
    'PASS: zoom cancels the border drag and clears its indicators before pointer release',
  );

  async function dragBodyToGuide() {
    const draggable = direct.and(reactFrame.locator('[data-tenaoshi-workbench-draggable]'));
    const rect = await pollPreview(
      () =>
        draggable.evaluate(async (element) => {
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          return element.isConnected && element.getBoundingClientRect().toJSON();
        }),
      (rect) => !!rect,
    );
    const box = await draggable.boundingBox();
    assert.ok(rect && box);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const moveX = x + (guideX - rect.left) * (box.width / rect.width) - 3;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(moveX, y, { steps: 5 });
    await snapGuide.waitFor();
    const deltaX = Number((guideX - rect.left).toFixed(2));
    await page
      .locator('.canvas-selection-size')
      .filter({ hasText: `ΔX ${deltaX} px · ΔY 0 px` })
      .waitFor();
    assert.ok(
      Math.abs(
        (await direct.evaluate((element) => element.getBoundingClientRect().left)) - guideX,
      ) <= 1,
    );
    assert.equal(fs.readFileSync(appFile, 'utf8'), beforeStaging);
  }
  await dragBodyToGuide();
  await page.keyboard.press('Escape');
  await snapGuide.waitFor({ state: 'detached' });
  await page.locator('.canvas-selection-size').filter({ hasText: '160 × 60' }).waitFor();
  assert.equal(await page.locator('.canvas-label-host .canvas-selection-size').count(), 0);
  await page.mouse.up();
  await waitForStyles(direct, { translate: 'none' });
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeStaging);
  for (const edge of ['left', 'right']) {
    const box = await direct.boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(iframeBox.x + (edge === 'left' ? 12 : iframeBox.width - 12), y);
    const badge = page
      .locator('.canvas-selection-size')
      .filter({ hasText: edge === 'left' ? 'ΔX -' : 'ΔX ' });
    await badge.waitFor();
    const bounds = await badge.boundingBox();
    assert.ok(
      bounds.x >= iframeBox.x - 1 && bounds.x + bounds.width <= iframeBox.x + iframeBox.width + 1,
      edge,
    );
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await waitForStyles(direct, { translate: 'none' });
    await badge.waitFor({ state: 'hidden' });
  }
  await dragBodyToGuide();
  await page.mouse.up();
  await waitForSource(
    project,
    (css) => /\.direct-edit-fixture\s*\{[^}]*translate:/.test(css),
    'fixture.css',
  );
  const settledGuide = await pollPreview(
    () =>
      direct.evaluate((element) => ({
        translate: element.style.translate,
        left: element.getBoundingClientRect().left,
      })),
    (position) => position.translate === '' && Math.abs(position.left - guideX) <= 1,
  );
  assert.equal(settledGuide.translate, '');
  assert.ok(
    Math.abs(settledGuide.left - guideX) <= 1,
    `Expected left ${settledGuide.left} to snap to guide ${guideX}`,
  );
  await guide.focus();
  await page.keyboard.press('Delete');
  await guide.waitFor({ state: 'detached' });
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForStyles(direct, { translate: 'none' });
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeStaging);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: dragging the element body snaps to guides, supports Escape, and saves one undoable move',
  );

  await layersPanel.getByRole('button', { name: 'Edited on the canvas', exact: true }).click();
  const { x: borderX, y: borderY } = await startBorderDrag();
  await page.mouse.move(borderX + 24, borderY, { steps: 5 });
  await direct.and(reactFrame.locator('[style*="translate:"]')).waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeStaging);
  await page.mouse.up();
  await waitForSource(
    project,
    (css) => /\.direct-edit-fixture\s*\{[^}]*translate:/.test(css),
    'fixture.css',
  );
  assert.equal(await direct.evaluate((el) => el.style.translate), '');
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForStyles(direct, { translate: 'none' });
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeStaging);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: the selection border moves a layer and retains the resize and inline text entry points',
  );

  fs.appendFileSync(
    path.join(project, 'fixture.css'),
    '\n@media (max-width: 600px) { .canvas-flow-source { display: block !important; } }\n',
  );
  fs.appendFileSync(
    appFile,
    `\ndocument.body.append(<section className="canvas-flow-demo" style={{ position: 'fixed', top: '70px', left: '110px', width: '440px' }}>
    <div className="canvas-flow-source" style={{ display: 'flex', gap: '12px', padding: '12px', backgroundColor: '#eee' }}>
      <div style={{ width: '110px', height: '58px', translate: '12px 0px' }}>Move this card</div>
      <div style={{ width: '110px', height: '58px' }}>Stay in place</div>
      <div style={{ width: '110px', height: '58px' }}>Last card</div>
    </div>
    <div className="canvas-flow-target" style={{ display: 'flex', flexDirection: 'column', minHeight: '100px', marginTop: '32px', padding: '12px', backgroundColor: '#eee' }} />
  </section>);\n`,
  );
  const sourceContainer = reactFrame.locator('.canvas-flow-source');
  const targetContainer = reactFrame.locator('.canvas-flow-target');
  const card = reactFrame.getByText('Move this card', { exact: true });
  const flowLayer = layersPanel.getByRole('button', { name: 'Move this card', exact: true });
  await card.waitFor();
  const flowSourceLayer = layersPanel.getByRole('button', {
    name: 'canvas-flow-source',
    exact: true,
  });
  const flowTargetLayer = layersPanel.getByRole('button', {
    name: 'canvas-flow-target',
    exact: true,
  });
  await flowSourceLayer.press('Enter');
  await flowSourceLayer.and(page.getByRole('button', { pressed: true })).waitFor();
  await flowTargetLayer.press('Shift+Enter');
  await sharedSpacing.getByRole('textbox', { name: 'Row gap' }).waitFor();
  await sharedSpacing.getByRole('textbox', { name: 'Column gap' }).waitFor();
  await chooseViewport('Mobile');
  await waitForStyles(sourceContainer, { display: 'block' });
  await sharedSpacing
    .getByText('To edit gaps together, select only flex or grid containers.')
    .waitFor();
  assert.equal(await sharedSpacing.getByRole('textbox', { name: 'Row gap' }).count(), 0);
  await chooseViewport('Desktop');
  await sharedSpacing.getByRole('textbox', { name: 'Row gap' }).waitFor();
  assert.equal(await layersPanel.getByRole('button', { pressed: true }).count(), 2);
  console.log('PASS: keyboard multi-selection exposes gaps only for compatible containers');
  const beforeFlow = fs.readFileSync(appFile, 'utf8');
  const flowCss = () => fs.readFileSync(path.join(project, 'fixture.css'), 'utf8');
  const beforeFlowCss = flowCss();
  async function dragLayoutCard(destination, position = 0.5) {
    await flowLayer.click();
    await card.and(reactFrame.locator('[data-tenaoshi-workbench-draggable]')).waitFor();
    const from = await card.boundingBox();
    const to = await destination.boundingBox();
    assert.ok(from && to);
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width * position, to.y + to.height / 2, { steps: 8 });
    await page.locator('.canvas-drop-frame[data-insertion="true"]').waitFor();
    await page.locator('.canvas-drop-line').waitFor();
  }
  await dragLayoutCard(targetContainer);
  assert.equal(await page.locator('.canvas-label-host .canvas-selection-size').count(), 0);
  await page.keyboard.press('Escape');
  await page.locator('.canvas-drop-line').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.canvas-drop-frame').count(), 0);
  await page.mouse.up();
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeFlow);
  await dragLayoutCard(sourceContainer.getByText('Stay in place', { exact: true }), 0.8);
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeFlow);
  await page.mouse.up();
  await sourceContainer
    .locator(':scope > div:nth-child(2)')
    .filter({ hasText: 'Move this card' })
    .waitFor();
  assert.equal(await card.evaluate((node) => getComputedStyle(node).translate), 'none');
  const afterReorder = fs.readFileSync(appFile, 'utf8');
  await dragLayoutCard(targetContainer);
  await page.mouse.up();
  await targetContainer.getByText('Move this card', { exact: true }).waitFor();
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  await sourceContainer
    .locator(':scope > div:nth-child(2)')
    .filter({ hasText: 'Move this card' })
    .waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), afterReorder);
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  await sourceContainer
    .locator(':scope > div:first-child')
    .filter({ hasText: 'Move this card' })
    .waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeFlow);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: auto layout shows the destination and insertion line, reorders or reparents, and undoes atomically',
  );

  const moveMode = page.getByRole('combobox', { name: 'Move mode', exact: true });
  await moveMode.click();
  await page.getByRole('option', { name: 'Absolute move', exact: true }).click();
  await flowLayer.click();
  await card.and(reactFrame.locator('[data-tenaoshi-workbench-draggable]')).waitFor();
  const initial = await card.evaluate((node) => node.getBoundingClientRect().toJSON());
  const cardHit = await card.boundingBox();
  assert.ok(cardHit);
  const cardScale = cardHit.width / initial.width;
  await page.mouse.move(cardHit.x + cardHit.width / 2, cardHit.y + cardHit.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    cardHit.x + cardHit.width / 2 + 28 * cardScale,
    cardHit.y + cardHit.height / 2 + 14 * cardScale,
    { steps: 6 },
  );
  await page.locator('.canvas-drop-frame[data-insertion="false"]').waitFor();
  assert.equal(await page.locator('.canvas-drop-line').count(), 0);
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeFlow);
  await page.mouse.up();
  await waitForStyles(card, { position: 'absolute' });
  const absoluteRect = await card.evaluate((node) => node.getBoundingClientRect().toJSON());
  assert.ok(
    Math.abs(absoluteRect.x - initial.x - 28) <= 2 &&
      Math.abs(absoluteRect.y - initial.y - 14) <= 2,
  );
  const absoluteSource = fs.readFileSync(appFile, 'utf8');
  const absoluteCss = flowCss();
  await moveMode.click();
  await page.getByRole('option', { name: 'Auto move', exact: true }).click();
  await dragLayoutCard(sourceContainer.getByText('Stay in place', { exact: true }), 0.8);
  await page.mouse.up();
  await sourceContainer
    .locator(':scope > div:nth-child(2)')
    .filter({ hasText: 'Move this card' })
    .waitFor();
  await waitForStyles(card, { position: 'static' });
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  // CSS HMR can restore absolute positioning while the old JSX still
  // renders the card second. Wait for the first Undo's reload before
  // issuing another Undo, which leaves the sibling order unchanged.
  const firstCard = sourceContainer
    .locator(':scope > div:first-child')
    .filter({ hasText: 'Move this card' });
  await firstCard.waitFor();
  await waitForStyles(firstCard, { position: 'absolute' });
  assert.equal(fs.readFileSync(appFile, 'utf8'), absoluteSource);
  assert.equal(flowCss(), absoluteCss);
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  // Distinguish a failed restore from a stale stylesheet in the iframe.
  await waitForSource(project, (css) => css === beforeFlowCss, 'fixture.css');
  await waitForStyles(firstCard, { position: 'static' });
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeFlow);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: absolute mode preserves the chosen pixels, and Auto mode returns the card to flow',
  );

  fs.appendFileSync(
    appFile,
    `\ndocument.body.append(<section className="edge-selection-fixture"
    style={{ position: 'fixed', left: '100px', top: '70px', display: 'flex', width: '360px', height: '70px', zIndex: '1000' }}>
    <button type="button" style={{ width: '160px' }}>Select behind the border</button>
    <button type="button" style={{ width: '160px' }}>Second edge target</button>
  </section>);\n`,
  );
  const edgeFixture = reactFrame.locator('.edge-selection-fixture');
  const edgeTarget = edgeFixture.getByRole('button', {
    name: 'Select behind the border',
    exact: true,
  });
  const edgeLayer = layersPanel.getByRole('button', {
    name: 'Select behind the border',
    exact: true,
  });
  const containerLayer = layersPanel.getByRole('button', {
    name: 'edge-selection-fixture',
    exact: true,
  });
  // The Undo reload can miss the next HMR notification while the iframe reconnects.
  // Wait for Vite to serve the new module before loading a fresh editor and preview.
  const edgeModuleReady = await pollPreview(
    async () => (await vite.transformRequest('/App.tsx'))?.code.includes('edge-selection-fixture'),
    (ready) => ready === true,
  );
  assert.ok(edgeModuleReady, 'Vite must serve the added edge selection fixture');
  await page.reload();
  await edgeFixture.waitFor();
  const edgeDraggable = edgeFixture.and(reactFrame.locator('[data-tenaoshi-workbench-draggable]'));
  await containerLayer.click();
  await edgeDraggable.waitFor({ timeout: 5000 });
  const layerAction = (name) => layersPanel.getByRole('button', { name, exact: true });
  const originalEdgeSource = fs.readFileSync(appFile, 'utf8');
  const edgeName = 'Select behind the border';
  await layerAction('Lock ' + edgeName).press('Space');
  await edgeDraggable.waitFor({ state: 'detached' });
  const lockNotice = page.getByText(/Selection includes a locked layer/);
  await lockNotice.waitFor();
  await page.keyboard.press('Delete');
  await edgeLayer.click();
  await layerAction('Second edge target').click({ modifiers: ['Shift'] });
  await lockNotice.waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Width', exact: true }).count(), 0);
  await layerAction('Unlock ' + edgeName).press('Enter');
  await lockNotice.waitFor({ state: 'detached' });
  await layerAction('Lock edge-selection-fixture').click();
  await edgeLayer.click();
  await lockNotice.waitFor();
  await layerAction('Unlock edge-selection-fixture').click();
  const front = edgeFixture.locator('button').first();
  await front.evaluate((node) => {
    node.id = 'front';
    const style = document.createElement('style');
    style.id = 'hide-regression';
    style.textContent = `
      #front { visibility: visible !important; pointer-events: auto !important; }
      body .animated { animation: example 1s infinite !important; transition: opacity 1s !important; }
    `;
    document.head.firstElementChild.after(style);
    node.classList.add('animated');
  });
  await waitForStyles(front, { 'animation-name': 'none', 'transition-property': 'none' });
  const inlineFront = edgeFixture.locator('button').nth(1);
  const authoredInline = await inlineFront.evaluate((node) => {
    node.style.setProperty('visibility', 'visible', 'important');
    node.style.setProperty('pointer-events', 'auto', 'important');
    return node.getAttribute('style');
  });
  const visibleEdgeWidth = await front.evaluate((el) => el.offsetWidth);
  await layerAction('Hide edge-selection-fixture').press('Enter');
  await front.waitFor({ state: 'hidden' });
  assert.equal(await front.evaluate((el) => el.offsetWidth), visibleEdgeWidth);
  assert.ok(await edgeLayer.isDisabled());
  assert.ok(
    await front.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const behind = document.elementFromPoint(box.left + 4, box.top + 4);
      return !!behind && !el.parentElement.contains(behind);
    }),
  );
  // Inline important declarations still win the cascade. The empty clip must
  // suppress painting and hit testing without modifying those declarations.
  await waitForStyles(inlineFront, { 'clip-path': 'inset(50%)' });
  assert.equal(await inlineFront.getAttribute('style'), authoredInline);
  const hitsInline = () =>
    inlineFront.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === node;
    });
  assert.equal(await hitsInline(), false);
  // Place focus stops around the hidden subtree to exercise real tab navigation.
  await edgeFixture.evaluate((section) => {
    const before = document.createElement('button');
    before.id = 'focus-before';
    before.style.position = 'fixed';
    const after = before.cloneNode();
    after.id = 'focus-after';
    section.before(before);
    section.after(after);
  });
  await inlineFront.evaluate((node) => {
    node.setAttribute('tabindex', '0');
    node.onclick = () => {
      node.dataset.activated = 'yes';
    };
  });
  for (const mode of ['Select', 'Preview']) {
    await tools.getByRole('button', { name: mode, exact: true }).click();
    await reactFrame
      .locator(
        mode === 'Select'
          ? 'html[data-tenaoshi-design-mode]'
          : 'html:not([data-tenaoshi-design-mode])',
      )
      .waitFor({ state: 'attached' });
    await reactFrame.locator('#focus-before').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    assert.equal(await inlineFront.getAttribute('data-activated'), null);
    assert.equal(await edgeFixture.evaluate(() => document.activeElement.id), 'focus-after');
    await inlineFront.evaluate((node) => node.focus());
    assert.equal(await edgeFixture.evaluate(() => document.activeElement.id), 'focus-after');
  }
  await tools.getByRole('button', { name: 'Select', exact: true }).click();
  await layerAction('Show edge-selection-fixture').press('Space');
  await waitForStyles(inlineFront, {
    'clip-path': 'none',
    visibility: 'visible',
    'pointer-events': 'auto',
  });
  assert.equal(await inlineFront.getAttribute('style'), authoredInline);
  assert.equal(await hitsInline(), true);
  assert.equal(await inlineFront.getAttribute('tabindex'), '0');
  await front.focus();
  await page.keyboard.press('Tab');
  assert.ok(await inlineFront.evaluate((node) => node === document.activeElement));
  await inlineFront.evaluate((node) => {
    node.onclick = null;
    node.removeAttribute('tabindex');
    document.getElementById('focus-before').remove();
    document.getElementById('focus-after').remove();
    node.style.removeProperty('visibility');
    node.style.removeProperty('pointer-events');
  });
  await front.waitFor();
  await waitForStyles(front, { visibility: 'visible', 'pointer-events': 'auto' });
  await front.evaluate((node) => {
    document.getElementById('hide-regression').remove();
    node.classList.remove('animated');
    node.removeAttribute('id');
  });
  await layerAction('Lock edge-selection-fixture').click();
  const moveBelowTree = async () => {
    await front.evaluate((node) => {
      const root = document.createElement('div');
      root.id = 'deep-wrapper';
      node.before(root);
      let parent = root;
      for (let i = 0; i < 15; i++) parent = parent.appendChild(document.createElement('div'));
      parent.append(node);
    });
    await edgeLayer.waitFor({ state: 'detached' });
  };
  const returnToTree = async () => {
    await edgeTarget.evaluate((node) => document.getElementById('deep-wrapper').replaceWith(node));
    await edgeLayer.waitFor();
  };
  await moveBelowTree();
  await edgeTarget.dblclick();
  await lockNotice.waitFor();
  assert.equal(await edgeTarget.evaluate((node) => node.isContentEditable), false);
  await returnToTree();
  await layerAction('Unlock edge-selection-fixture').click();
  await layerAction('Lock ' + edgeName).click();
  await layerAction('Hide ' + edgeName).click();
  await front.waitFor({ state: 'hidden' });
  await moveBelowTree();
  await edgeTarget.waitFor();
  const deepUnlock = layersPanel.getByRole('button', { name: /^Unlock nested layer/ });
  await deepUnlock.waitFor();
  await edgeTarget.dblclick();
  await lockNotice.waitFor();
  assert.equal(await edgeTarget.evaluate((node) => node.isContentEditable), false);
  await returnToTree();
  await layerAction('Unlock ' + edgeName).waitFor();
  await layerAction('Hide ' + edgeName).waitFor();
  await moveBelowTree();
  await deepUnlock.press('Enter');
  await deepUnlock.waitFor({ state: 'detached' });
  await returnToTree();
  await layerAction('Lock ' + edgeName).waitFor();
  console.log('PASS: mounted locks survive a depth change, Hide clears and nested unlock works');
  assert.equal(fs.readFileSync(appFile, 'utf8'), originalEdgeSource);
  await containerLayer.click();
  await edgeDraggable.waitFor();
  console.log('PASS: parent and child locks, batch guard, keyboard visibility and hit testing');
  // Replace the selected node as a framework remount would, without copying editor state.
  const oldInstance = await containerLayer.locator('..').getAttribute('data-layer-id');
  assert.ok(oldInstance);
  await edgeDraggable.evaluate((node) => {
    const replacement = node.cloneNode(true);
    replacement.removeAttribute('data-tenaoshi-selected');
    replacement.removeAttribute('data-tenaoshi-workbench-draggable');
    // The same stamp moves to a different slot without changing the number of nodes.
    node.parentElement.prepend(replacement);
    node.remove();
  });
  await edgeFixture.and(reactFrame.locator('[data-tenaoshi-selected]')).waitFor();
  await edgeDraggable.waitFor({ timeout: 5000 });
  await containerLayer.and(page.getByRole('button', { pressed: true })).waitFor();
  assert.notEqual(await containerLayer.locator('..').getAttribute('data-layer-id'), oldInstance);
  console.log('PASS: a remounted layer remains selected and draggable without a second click');
  const edgeBefore = fs.readFileSync(appFile, 'utf8');
  const edgeBox = await edgeTarget.boundingBox();
  assert.ok(edgeBox);
  const edgePoint = { x: edgeBox.x + edgeBox.width / 3, y: edgeBox.y + 1.5 };
  assert.ok(
    await page.evaluate(
      ({ x, y }) =>
        document.elementFromPoint(x, y)?.classList.contains('tenaoshi-canvas-move-border'),
      edgePoint,
    ),
  );
  await page.mouse.click(edgePoint.x, edgePoint.y);
  await edgeLayer.and(page.getByRole('button', { pressed: true })).waitFor();
  await edgeTarget.and(reactFrame.locator('[data-tenaoshi-selected]')).waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), edgeBefore);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: a short click on the move border selects the element under it without moving the layer',
  );

  // Two rows now share one stamp. Removing the selected row must not promote its sibling.
  await edgeTarget.evaluate((node) => {
    const sibling = node.cloneNode(true);
    sibling.removeAttribute('data-tenaoshi-selected');
    sibling.removeAttribute('data-tenaoshi-workbench-draggable');
    sibling.textContent = 'Surviving edge row';
    node.after(sibling);
  });
  const survivor = layersPanel.getByRole('button', { name: 'Surviving edge row', exact: true });
  await survivor.waitFor();
  await layerAction('Lock ' + edgeName).click();
  await layerAction('Lock Surviving edge row').click();
  await moveBelowTree();
  await edgeTarget.evaluate((node) => {
    const wrapper = document.getElementById('deep-wrapper');
    node.after(wrapper.nextElementSibling);
  });
  const originalUnlock = layersPanel.getByRole('button', {
    name: /^Unlock nested layer #\d+ · Select behind the border$/,
  });
  const siblingUnlock = layersPanel.getByRole('button', {
    name: /^Unlock nested layer #\d+ · Surviving edge row$/,
  });
  await originalUnlock.waitFor();
  await siblingUnlock.waitFor();
  assert.match(await originalUnlock.innerText(), /Select behind the border/);
  assert.match(await siblingUnlock.innerText(), /Surviving edge row/);
  const nestedRows = reactFrame.locator('#deep-wrapper button');
  await nestedRows.evaluateAll((rows) => {
    rows.forEach((node, index) => {
      node.textContent = '';
      node.className = (index === 0 ? 'primary-card' : 'secondary-card') + ' card';
    });
  });
  for (const name of ['primary-card', 'secondary-card']) {
    const button = layersPanel.getByRole('button', {
      name: new RegExp('^Unlock nested layer #[0-9]+ · ' + name + '$'),
    });
    assert.ok((await button.innerText()).includes(name));
  }
  await nestedRows.evaluateAll(
    (rows, names) => {
      rows.forEach((node, index) => {
        node.removeAttribute('class');
        node.textContent = names[index];
      });
    },
    [edgeName, 'Surviving edge row'],
  );
  await siblingUnlock.press('Enter');
  await siblingUnlock.waitFor({ state: 'detached' });
  await originalUnlock.waitFor();
  await edgeTarget.evaluate((node) =>
    document.getElementById('deep-wrapper').replaceWith(node, node.nextElementSibling),
  );
  await layerAction('Lock Surviving edge row').waitFor();
  await layerAction('Unlock ' + edgeName).click();
  console.log('PASS: keyboard unlock targets the named repeated instance below the Layers cutoff');
  await layerAction('Hide Surviving edge row').click();
  const repeatedRow = edgeFixture.getByText('Surviving edge row');
  await repeatedRow.waitFor({ state: 'hidden' });
  assert.ok(await edgeTarget.isVisible());
  // Canvas-only clones have no Show button. They must start visible even
  // while the original row is hidden, and retain authored inert attributes.
  await repeatedRow.evaluate((node) => {
    const root = document.body.appendChild(document.createElement('div'));
    root.id = 'deep-copies';
    let parent = root;
    for (let i = 0; i < 15; i++) parent = parent.appendChild(document.createElement('div'));
    const copy = node.cloneNode(true);
    // Simulate the HTML fallback in browsers that support CSS interactivity.
    copy.setAttribute('inert', '');
    copy.setAttribute('data-tenaoshi-preview-hidden', 'added-inert');
    const alreadyInert = node.cloneNode(true);
    alreadyInert.setAttribute('inert', 'authored');
    alreadyInert.setAttribute('data-tenaoshi-preview-hidden', '');
    parent.append(copy, alreadyInert);
  });
  const copies = reactFrame.locator('#deep-copies button');
  await copies.first().waitFor();
  await copies.last().waitFor();
  assert.equal(await repeatedRow.isVisible(), false);
  await layerAction('Show Surviving edge row').click();
  await repeatedRow.waitFor();
  assert.deepEqual(
    await copies.evaluateAll((nodes) =>
      nodes.map((node) => [getComputedStyle(node).visibility, node.getAttribute('inert')]),
    ),
    [
      ['visible', null],
      ['visible', 'authored'],
    ],
  );
  await reactFrame.locator('#deep-copies').evaluate((node) => node.remove());
  await layerAction('Hide Surviving edge row').click();
  await repeatedRow.waitFor({ state: 'hidden' });
  await repeatedRow.evaluate((node) => node.replaceWith(node.cloneNode(true)));
  await repeatedRow.waitFor();
  await layerAction('Hide Surviving edge row').waitFor();
  assert.equal(fs.readFileSync(appFile, 'utf8'), edgeBefore);
  console.log('PASS: hidden repeated row does not transfer visibility to a replacement');
  // Losing the primary row must preserve the other selected layer in both views.
  const stableLayer = layersPanel.getByRole('button', { name: 'Second edge target', exact: true });
  const stableNode = edgeFixture.getByRole('button', { name: 'Second edge target', exact: true });
  await stableLayer.click();
  await stableLayer.and(page.getByRole('button', { pressed: true })).waitFor();
  await edgeLayer.click({ modifiers: ['Shift'] });
  await edgeLayer.and(page.getByRole('button', { pressed: true })).waitFor();
  await edgeTarget.evaluate((node) => {
    const copy = node.cloneNode(true);
    copy.removeAttribute('data-tenaoshi-selected');
    copy.removeAttribute('data-tenaoshi-workbench-draggable');
    node.replaceWith(copy);
  });
  await stableNode
    .and(reactFrame.locator('[data-tenaoshi-selected][data-tenaoshi-workbench-draggable]'))
    .waitFor({ timeout: 5000 });
  assert.equal(await stableLayer.getAttribute('aria-pressed'), 'true');
  assert.equal(await edgeLayer.getAttribute('aria-pressed'), 'false');
  assert.equal(await survivor.getAttribute('aria-pressed'), 'false');
  console.log('PASS: remounting a repeated primary row preserves the other selected layer');

  // Both repeated nodes disappear in the same render. Only the stable layer remains.
  await edgeLayer.click({ modifiers: ['Shift'] });
  await edgeLayer.and(page.getByRole('button', { pressed: true })).waitFor();
  await survivor.click({ modifiers: ['Shift'] });
  await survivor.and(page.getByRole('button', { pressed: true })).waitFor();
  await edgeTarget.evaluate((node) => {
    const rows = [node, node.nextElementSibling];
    for (const row of rows) {
      const copy = row.cloneNode(true);
      copy.removeAttribute('data-tenaoshi-selected');
      copy.removeAttribute('data-tenaoshi-workbench-draggable');
      row.replaceWith(copy);
    }
  });
  await stableNode
    .and(reactFrame.locator('[data-tenaoshi-selected][data-tenaoshi-workbench-draggable]'))
    .waitFor({ timeout: 5000 });
  assert.equal(await layersPanel.getByRole('button', { pressed: true }).count(), 1);
  assert.equal(await stableLayer.getAttribute('aria-pressed'), 'true');
  console.log('PASS: batch removal restores single-layer drag on the mounted selection');

  await edgeLayer.click();
  await edgeTarget.and(reactFrame.locator('[data-tenaoshi-selected]')).waitFor();
  await edgeTarget.evaluate((node) => node.remove());
  await edgeLayer.waitFor({ state: 'detached' });
  await layersPanel.getByRole('button', { pressed: true }).waitFor({ state: 'detached' });
  assert.equal(await survivor.getAttribute('aria-pressed'), 'false');
  assert.equal(
    await edgeFixture
      .locator('[data-tenaoshi-selected], [data-tenaoshi-workbench-draggable]')
      .count(),
    0,
  );
  assert.equal(fs.readFileSync(appFile, 'utf8'), edgeBefore);
  console.log('PASS: removing a repeated row leaves its sibling unselected');

  // When every selected layer remounts, the first Shift-click must select, not deselect.
  await survivor.click();
  await stableLayer.click({ modifiers: ['Shift'] });
  await page.getByText('2 layers selected', { exact: true }).waitFor();
  await edgeFixture.evaluate((container) => {
    for (const node of Array.from(container.children)) {
      const copy = node.cloneNode(true);
      copy.removeAttribute('data-tenaoshi-selected');
      copy.removeAttribute('data-tenaoshi-workbench-draggable');
      node.replaceWith(copy);
    }
  });
  await layersPanel.getByRole('button', { pressed: true }).first().waitFor({ state: 'detached' });
  await edgeFixture.locator('[data-tenaoshi-selected]').first().waitFor({ state: 'detached' });
  await stableLayer.click({ modifiers: ['Shift'] });
  await stableNode
    .and(reactFrame.locator('[data-tenaoshi-workbench-draggable]'))
    .waitFor({ timeout: 5000 });
  assert.equal(await stableLayer.getAttribute('aria-pressed'), 'true');
  console.log('PASS: a full batch remount clears preview markers before the next Shift-click');

  // Unstamped rows publish a changed tree without a source render.
  await edgeFixture.evaluate((container) => {
    const row = document.createElement('button');
    row.textContent = 'Temporary unstamped row';
    container.append(row);
  });
  const tempRow = layersPanel.getByRole('button', { name: 'Temporary unstamped row', exact: true });
  await tempRow.click();
  await tempRow.and(page.getByRole('button', { pressed: true })).waitFor();
  await stableLayer.click({ modifiers: ['Shift'] });
  await page.getByText('2 layers selected', { exact: true }).waitFor();
  await edgeFixture.getByText('Temporary unstamped row').evaluate((node) => node.remove());
  await tempRow.waitFor({ state: 'detached' });
  await stableNode
    .and(reactFrame.locator('[data-tenaoshi-workbench-draggable]'))
    .waitFor({ timeout: 5000 });
  assert.equal(await layersPanel.getByRole('button', { pressed: true }).count(), 1);
  assert.equal(fs.readFileSync(appFile, 'utf8'), edgeBefore);
  console.log('PASS: removing an unstamped secondary restores single-layer drag');

  fs.appendFileSync(
    appFile,
    `\ndocument.body.append(<main className="block-reorder-example" style={{ position: 'fixed', left: '160px', top: '90px', width: '380px', zIndex: '2000' }}>
    <section className="block-demo-hero" style={{ display: 'flex', height: '74px', backgroundColor: '#eee' }}>
      <h1>Block demo hero title</h1>
    </section>
    <section className="block-demo-workflow" style={{ height: '74px', backgroundColor: '#ddd' }}>
      <h2>Block demo workflow title</h2>
    </section>
    <section className="block-demo-samples" style={{ height: '60px', backgroundColor: '#eee' }}>
      <h2>Block demo samples title</h2>
    </section>
  </main>);\n`,
  );
  const blockGroup = reactFrame.locator('.block-reorder-example');
  const blockSelectors = {
    'block-demo-hero': blockGroup.locator('.block-demo-hero'),
    'block-demo-workflow': blockGroup.locator('.block-demo-workflow'),
  };
  await blockGroup.waitFor();
  const originalBlockCode = fs.readFileSync(appFile, 'utf8');
  async function dragSiblingBlock(from, to, fraction) {
    await layersPanel.getByRole('button', { name: from, exact: true }).click();
    await blockSelectors[from]
      .and(reactFrame.locator('[data-tenaoshi-workbench-draggable]'))
      .waitFor();
    const start = await blockSelectors[from].boundingBox(),
      end = await blockSelectors[to].boundingBox();
    assert.ok(start && end);
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width / 2, end.y + end.height * fraction, { steps: 7 });
    await page.locator('.canvas-drop-line[data-axis="y"]').waitFor();
    assert.equal(fs.readFileSync(appFile, 'utf8'), originalBlockCode);
    await page.mouse.up();
    await blockGroup.locator(':scope > .block-demo-workflow:first-child').waitFor();
    assert.deepEqual(
      await blockGroup
        .locator(':scope > section')
        .evaluateAll((items) => items.map((el) => el.className)),
      ['block-demo-workflow', 'block-demo-hero', 'block-demo-samples'],
    );
    assert.doesNotMatch(
      fs.readFileSync(appFile, 'utf8').split('className="block-reorder-example"')[1],
      /translate:/,
    );
    await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
    await blockGroup.locator(':scope > .block-demo-hero:first-child').waitFor();
    assert.equal(fs.readFileSync(appFile, 'utf8'), originalBlockCode);
  }
  await dragSiblingBlock('block-demo-hero', 'block-demo-workflow', 0.8);
  await dragSiblingBlock('block-demo-workflow', 'block-demo-hero', 0.2);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: sibling blocks can reorder in both directions even when one block is itself flex',
  );

  const inspectorCss = path.join(project, 'inspector.css');
  fs.writeFileSync(
    inspectorCss,
    `
.inspector-test-grid { width: 300px; height: fit-content; display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.inspector-test-chip { color: rgb(12, 30, 40); border: 2px solid red; border-radius: 4px; overflow: hidden; }
@media (max-width: 600px) {
  .inspector-test-grid { grid-template-columns: 1fr; }
}
`,
  );
  fs.appendFileSync(
    appFile,
    `
import './inspector.css';
document.body.append(<section className="inspector-test-grid">
  <button className="inspector-test-chip" style={{ backgroundColor: '#2255bb', color: '#eeeeee', borderTopWidth: '5px' }}>Inspector first</button>
  <button className="inspector-test-chip" style={{ backgroundColor: '#333333' }}>Inspector second</button>
  <div className="boxless-wrapper" style={{ display: 'contents' }}><button>Inspector third</button></div>
</section>);
`,
  );
  const gridLayer = layersPanel.getByRole('button', { name: 'inspector-test-grid', exact: true });
  const firstChip = layersPanel.getByRole('button', { name: /^Inspector (first|edited)$/ });
  const secondChip = layersPanel.getByRole('button', { name: 'Inspector second', exact: true });
  const inspectorGrid = reactFrame.locator('.inspector-test-grid');
  const renderedFirst = inspectorGrid.getByRole('button', { name: /^Inspector (first|edited)$/ });
  const renderedSecond = inspectorGrid.getByRole('button', { name: 'Inspector second' });
  const cssSource = page.getByRole('combobox', { name: 'Edit styles in' });
  await gridLayer.click();
  await cssSource.click();
  await page
    .getByRole('option', { name: '.inspector-test-grid · Base · inspector.css', exact: true })
    .click();
  const columns = page.getByRole('textbox', { name: 'Columns', exact: true });
  await columns.and(page.locator('input[value="repeat(3, 1fr)"]')).waitFor();
  await columns.fill('2');
  await columns.press('Enter');
  await waitForSource(project, (css) => css.includes('repeat(2, minmax(0, 1fr))'), 'inspector.css');
  assert.match(
    fs.readFileSync(inspectorCss, 'utf8'),
    /max-width: 600px\) \{\s*\.inspector-test-grid \{ grid-template-columns: 1fr;/,
  );
  await cssSource.click();
  await page
    .getByRole('option', {
      name: '.inspector-test-grid · (max-width: 600px) · inspector.css',
      exact: true,
    })
    .click();
  await columns.fill('minmax(0, 1fr)');
  await columns.press('Enter');
  await waitForSource(
    project,
    (css) => css.includes('grid-template-columns: minmax(0, 1fr);'),
    'inspector.css',
  );
  assert.match(
    fs.readFileSync(inspectorCss, 'utf8'),
    /max-width: 600px\) \{\s*\.inspector-test-grid \{ grid-template-columns: minmax\(0, 1fr\);/,
  );
  const viewportSelector = page.getByRole('combobox', { name: 'Viewport', exact: true });
  await viewportSelector.click();
  await page.getByRole('option', { name: 'Mobile', exact: true }).click();
  await page.locator('iframe[title="App preview"][style*="width: 390px"]').waitFor();
  assert.equal(await inspectorGrid.evaluate((el) => el.ownerDocument.defaultView.innerWidth), 390);
  assert.equal(
    (await inspectorGrid.evaluate((el) => getComputedStyle(el).gridTemplateColumns)).split(' ')
      .length,
    1,
  );
  await viewportSelector.click();
  await page.getByRole('option', { name: 'Desktop', exact: true }).click();
  assert.equal(
    (await inspectorGrid.evaluate((el) => getComputedStyle(el).gridTemplateColumns)).split(' ')
      .length,
    2,
  );
  console.log(
    'PASS: right-panel CSS source editing saves independent base and mobile Grid declarations',
  );

  await mode.selectOption('staged');
  let savedColumns = 'minmax(0, 1fr)';
  for (const trackSize of ['40px 1fr', '50px 1fr']) {
    // The file can change before the inspector re-reads the selected media rule.
    await columns.and(page.locator('input:enabled[value="' + savedColumns + '"]')).waitFor();
    const beforeCssDraft = fs.readFileSync(inspectorCss, 'utf8');
    await columns.fill(trackSize);
    await columns.press('Enter');
    await review.click();
    await diff.getByText(new RegExp('grid-template-columns: ' + trackSize)).waitFor();
    assert.equal(fs.readFileSync(inspectorCss, 'utf8'), beforeCssDraft);
    await applyStaging.click();
    await diff.waitFor({ state: 'hidden' });
    await waitForSource(
      project,
      (css) => css.includes('grid-template-columns: ' + trackSize),
      'inspector.css',
    );
    savedColumns = trackSize;
  }
  await mode.selectOption('instant');
  console.log(
    'PASS: consecutive staged edits re-read the saved CSS rule and keep the source diff accurate',
  );

  const alignSelf = page.getByRole('combobox', { name: 'Align self', exact: true });
  await layersPanel.getByRole('button', { name: 'Inspector third', exact: true }).click();
  await alignSelf.waitFor();
  await layersPanel.getByRole('button', { name: 'boxless-wrapper', exact: true }).click();
  await alignSelf.waitFor({ state: 'hidden' });
  await firstChip.click();
  await page.getByRole('combobox', { name: 'Align self', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Reset Text color', exact: true }).click();
  await renderedFirst
    .and(reactFrame.locator('button:not([style*="color: rgb(238, 238, 238)"])'))
    .waitFor();
  assert.equal(await renderedFirst.evaluate((el) => getComputedStyle(el).color), 'rgb(12, 30, 40)');
  assert.doesNotMatch(fs.readFileSync(appFile, 'utf8'), /color: '#eeeeee'/);
  await page.getByRole('combobox', { name: 'Border style', exact: true }).click();
  await page.getByRole('option', { name: 'Dashed', exact: true }).click();
  await waitForStyles(renderedFirst, { 'border-style': 'dashed' });
  const lineHeight = page.getByRole('textbox', { name: 'Line height', exact: true });
  await lineHeight.fill('1.4');
  await lineHeight.press('Enter');
  await waitForSource(project, (css) => /line-height:\s*1\.4/.test(css), 'inspector.css');
  assert.equal(await renderedFirst.evaluate((el) => el.style.lineHeight), '');
  await page.getByRole('textbox', { name: 'Text content', exact: true }).fill('Inspector edited');
  await page.getByRole('button', { name: 'Apply text', exact: true }).click();
  await inspectorGrid.getByRole('button', { name: 'Inspector edited', exact: true }).waitFor();
  await waitForSource(project, (code) => code.includes('>Inspector edited</button>'));
  await page.getByText('Build shadow', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Shadow X', exact: true }).fill('-3');
  await page.getByRole('button', { name: 'Apply shadow', exact: true }).click();
  await waitForSource(
    project,
    (css) => /box-shadow:\s*-3px 4px 12px 0px/.test(css),
    'inspector.css',
  );
  await waitForStyles(renderedFirst, { 'box-shadow': 'rgba(0, 0, 0, 0.18) -3px 4px 12px 0px' });
  console.log(
    'PASS: inspector writes border style, unitless line height, literal text, and shadow controls',
  );

  const beforeBatch = fs.readFileSync(appFile, 'utf8');
  await firstChip.click();
  await secondChip.click({ modifiers: ['Shift'] });
  const batchFill = page
    .getByRole('region', { name: 'Shared appearance' })
    .getByRole('textbox', { name: 'Fill', exact: true });
  assert.equal(await batchFill.inputValue(), 'Mixed');
  await batchFill.fill('#117766');
  await batchFill.press('Enter');
  for (const chip of [renderedFirst, renderedSecond]) {
    await waitForStyles(chip, { 'background-color': 'rgb(17, 119, 102)' });
  }
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForStyles(renderedSecond, { 'background-color': 'rgb(51, 51, 51)' });
  assert.equal(
    fs.readFileSync(appFile, 'utf8'),
    beforeBatch,
    'One undo restores both selected layers',
  );
  assert.deepEqual(errors, []);
  console.log('PASS: right-panel inline reset follows CSS and one undo restores a two-layer edit');
  await firstChip.click();
  await secondChip.click({ modifiers: ['Shift'] });
  await batchFill.waitFor();
  await mode.selectOption('staged');
  await batchFill.fill('#aa3300');
  await batchFill.press('Enter');
  await review.waitFor();
  await waitForStyles(renderedSecond, { 'background-color': 'rgb(51, 51, 51)' });
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeBatch);
  await review.click();
  await diff.getByRole('button', { name: 'Apply changes', exact: true }).waitFor();
  await diff
    .getByText(/#aa3300/)
    .first()
    .waitFor();
  await diff.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await diff.waitFor({ state: 'hidden' });
  await waitForStyles(renderedSecond, { 'background-color': 'rgb(51, 51, 51)' });
  assert.equal(fs.readFileSync(appFile, 'utf8'), beforeBatch);
  console.log(
    'PASS: staged two-layer changes appear together in the source diff and discard without touching source',
  );

  await page.reload();
  await gridLayer.click();
  const details = page.locator('details.property-details');
  const inspectProperty = async (name) => {
    if (!(await details.evaluate((el) => el.open))) await details.locator('> summary').click();
    await details.getByRole('combobox', { name: 'Inspect property' }).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  const detailValue = (label) => details.locator(`dt:text-is("${label}") + dd`);
  const checkOrigin = async (property, from, to) => {
    await inspectProperty(property);
    await detailValue('Source').filter({ hasText: from }).waitFor({ timeout: 5000 });
    await detailValue('Save to').filter({ hasText: to }).waitFor({ timeout: 5000 });
  };
  const baseRule = '.inspector-test-grid · Base';
  const mobileRule = '.inspector-test-grid · (max-width: 600px)';
  for (const preset of ['Tablet', 'Mobile', 'Desktop']) {
    await chooseViewport(preset);
    const activeRule = preset === 'Mobile' ? mobileRule : baseRule;
    await checkOrigin('width', baseRule, activeRule);
    assert.equal(await detailValue('Computed').textContent(), '300px');
    await reactWidth.and(page.locator('input[value="300px"]')).waitFor({ timeout: 5000 });
    await page
      .getByRole('combobox', { name: 'Height mode' })
      .getByText('Hug', { exact: true })
      .waitFor({ timeout: 5000 });
    await checkOrigin('grid-template-columns', activeRule, activeRule);
    const tracks = await inspectorGrid.evaluate((el) => getComputedStyle(el).gridTemplateColumns);
    assert.equal(await detailValue('Computed').textContent(), tracks);
    // The preceding staged edits changed the selected mobile rule to 50px 1fr.
    assert.equal(tracks, preset === 'Mobile' ? '50px 240px' : '145px 145px');
    if (preset === 'Mobile') {
      await cssSource.click();
      await page.getByRole('option', { name: baseRule + ' · inspector.css', exact: true }).click();
      await details.getByText(/higher-priority rule/).waitFor({ timeout: 5000 });
      await cssSource.click();
      await page.getByRole('option', { name: /^Auto ·/ }).click();
    }
  }
  const historyFiles = () => ({
    jsx: fs.readFileSync(appFile, 'utf8'),
    css: fs.readFileSync(inspectorCss, 'utf8'),
  });
  const states = [historyFiles()];
  await reactWidth.fill('340');
  await reactWidth.press('Enter');
  await waitForStyles(inspectorGrid, { width: '340px' });
  states.push(historyFiles());
  assert.equal(states[1].jsx, states[0].jsx);
  assert.match(states[1].css, /width:\s*340px/);

  await secondChip.press('Alt+ArrowDown');
  await inspectorGrid
    .locator('button:last-child')
    .filter({ hasText: 'Inspector second' })
    .waitFor();
  states.push(historyFiles());
  assert.ok(states[2].jsx.indexOf('Inspector third') < states[2].jsx.indexOf('Inspector second'));
  assert.equal(states[2].css, states[1].css);

  await firstChip.click();
  await page.getByRole('button', { name: 'Reset Fill', exact: true }).waitFor({ timeout: 5000 });
  await checkOrigin('background-color', 'Inline style', 'inspector.css');
  await details.getByText(/Move inline styles/).waitFor({ timeout: 5000 });
  const chipBase = '.inspector-test-chip · Base';
  await cssSource.click();
  await page.getByRole('option', { name: chipBase + ' · inspector.css', exact: true }).click();
  for (const name of ['border-color', 'border-style', 'overflow']) {
    await checkOrigin(name, chipBase, chipBase);
  }
  await checkOrigin('border-width', 'Mixed sources', 'New ·');
  await details.getByText(/Move inline styles/).waitFor({ timeout: 5000 });
  const predicted = (await detailValue('Save to').innerText()).split(' · ')[1];
  const borderInput = page.getByRole('textbox', { name: 'Border width', exact: true });
  await borderInput.fill('7');
  await borderInput.press('Enter');
  await waitForStyles(renderedFirst, { 'border-top-width': '7px', 'border-bottom-width': '7px' });
  await waitForStyles(renderedSecond, { 'border-top-width': '2px' });
  assert.ok(fs.readFileSync(inspectorCss, 'utf8').includes(predicted + ' {'));
  assert.doesNotMatch(fs.readFileSync(appFile, 'utf8'), /borderTopWidth: '5px'/);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: property details separate computed values, sources and responsive targets after reload',
  );

  states.push(historyFiles());
  for (const [action, steps] of [
    ['Undo', [2, 1, 0]],
    ['Redo', [1, 2, 3]],
  ]) {
    for (const step of steps) {
      await historyTools.getByRole('button', { name: action, exact: true }).click();
      await waitForSource(project, (jsx) => jsx === states[step].jsx);
      await waitForSource(project, (css) => css === states[step].css, 'inspector.css');
      await inspectorGrid
        .locator('button:nth-child(' + (step >= 2 ? 3 : 2) + ')')
        .filter({ hasText: 'Inspector second' })
        .waitFor();
      await waitForStyles(inspectorGrid, { width: step ? '340px' : '300px' });
      await waitForStyles(renderedFirst, {
        'border-top-width': step === 3 ? '7px' : '5px',
        'border-bottom-width': step === 3 ? '7px' : '2px',
      });
      await waitForStyles(renderedSecond, { 'border-top-width': '2px' });
      assert.deepEqual(historyFiles(), states[step]);
    }
  }
  console.log(
    'PASS: resize, reorder and inline migration undo and redo in sync across JSX, CSS and preview',
  );

  const externalCss = states[3].css + '\n/* outside editor */\n';
  fs.writeFileSync(inspectorCss, externalCss);
  await historyTools.getByRole('button', { name: 'Undo', exact: true }).click();
  await page
    .getByRole('alert')
    .filter({ hasText: 'inspector.css changed outside Tenaoshi' })
    .filter({
      hasText: 'To keep your external edits, manually revert the canvas change in your code editor',
    })
    .waitFor({ timeout: 5000 });
  assert.deepEqual(historyFiles(), { ...states[3], css: externalCss });
  await waitForStyles(renderedFirst, { 'border-top-width': '7px' });
  assert.deepEqual(errors, []);
  console.log('PASS: undo preserves an external stylesheet change and offers recovery guidance');
} finally {
  await browser?.close();
  if (cli && cli.exitCode === null) {
    cli.kill();
    await new Promise((resolve) => cli.once('exit', resolve));
  }
  await vite?.close();
  if (production) await new Promise((resolve) => production.httpServer.close(resolve));
  // Keep the isolated consumer for inspecting failures; it never uses workspace links.
  console.log(`Consumer fixture: ${temp}`);
}
