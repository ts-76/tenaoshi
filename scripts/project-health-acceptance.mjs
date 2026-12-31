import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { acceptanceDiagnostics } from './acceptance-diagnostics.mjs';
import { pollPreview } from './acceptance-poll.mjs';
import { captureAcceptance, visualAcceptance } from './acceptance-screenshot.mjs';
import { createServer } from 'vite';
import { resolveConfig } from '@tenaoshi/core';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { chooseMenuItem } from './acceptance-menus.mjs';

const root = await mkdtemp(fileURLToPath(new URL('../.health-fixture-', import.meta.url)));
const manifest = '{"type":"module","dependencies":{"vite":"*","react":"*","tenaoshi":"*"}}';
const source = `import React from 'react';
import {createRoot} from 'react-dom/client';
import './app.css';
import './hot.js';
createRoot(document.getElementById('root')).render(<button className="sample">Health sample</button>);
`;
const stylesheet = '.sample { width: 80px; }\n';
const put = (name, text) => writeFile(join(root, name), text);
const diagnostics = acceptanceDiagnostics();
const remoteHostname = 'tenaoshi-diagnostic.test';
let app, editor, browser;
async function runAcceptance() {
  await put('package.json', manifest);
  await put('index.html', '<div id="root"></div><script type="module" src="/App.tsx"></script>');
  await put('App.tsx', source);
  const hotModule =
    "document.body.dataset.hot = 'original'; if (import.meta.hot) import.meta.hot.accept();";
  await put('hot.js', hotModule);
  await put('app.css', stylesheet);
  await put(
    'vite.config.js',
    "import {tenaoshiSourceStamping} from 'tenaoshi/vite-plugin';\nexport default {plugins:[tenaoshiSourceStamping()]};\n",
  );
  const startApp = async (port, stamps) => {
    const vite = await createServer({
      root,
      configFile: false,
      plugins: stamps ? [tenaoshiSourceStamping({ editor: false })] : [],
      server: { host: '127.0.0.1', port, strictPort: port !== 0 },
    });
    await vite.listen();
    return vite;
  };
  app = await startApp(0, true);
  const port = app.httpServer.address().port;
  editor = new TenaoshiServer(0, port, undefined, root);
  await editor.start();
  browser = await chromium.launch({
    channel: 'chromium',
    args: [`--host-resolver-rules=MAP ${remoteHostname} 127.0.0.1`],
  });
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1500, height: 1000 },
  });
  context.setDefaultTimeout(12000);
  const page = await context.newPage();
  const editorPort = String(editor.servedPort());
  const origin = 'http://127.0.0.1:' + editorPort;
  const secrets = {
    exception: 'test-secret-exception',
    path: '/tmp/test-secret-path/App.tsx',
    source: 'test-secret-source',
    url: 'https://example.invalid/?token=test-secret-query#test-secret-fragment',
    cookie: 'session=test-secret-cookie',
    environment: 'test-secret-env',
    input: 'test-secret-input',
    annotation: 'test-secret-annotation',
    aiRequest: 'test-secret-ai-request',
  };
  let healthResponse = 'normal';
  // The editor probes its existing socket every 2.5s, independently of report actions.
  // Match the entire serialized frame so extra fields still fail the privacy check.
  const isProbe = (payload) =>
    typeof payload === 'string' &&
    /^\{"type":"preview-connection-check","requestId":[1-9]\d{0,14}\}$/.test(payload);
  const traffic = [];
  let observeTraffic = false;
  page.on('request', (request) => {
    if (observeTraffic && /^https?:/.test(request.url())) traffic.push(request.url());
  });
  page.on('websocket', (socket) => {
    if (observeTraffic) traffic.push(socket.url());
    const editorSocket = new URL(socket.url()).host === new URL(origin).host;
    socket.on('framesent', ({ payload }) => {
      if (editorSocket && isProbe(payload)) return;
      if (observeTraffic) traffic.push('WebSocket message');
    });
  });
  await page.routeWebSocket(
    (url) => !visualAcceptance && url.port === editorPort,
    (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((data) => {
        if (observeTraffic && !isProbe(data)) traffic.push('Editor WebSocket message');
        server.send(data);
      });
      server.onMessage((data) => {
        if (healthResponse === 'normal' || typeof data !== 'string') return socket.send(data);
        const message = JSON.parse(data);
        if (message.type !== 'project-health') return socket.send(data);
        if (healthResponse === 'missing') {
          delete message.health;
        } else {
          const { health } = message;
          health.doctor = {
            status: 'review',
            message: new Error(secrets.exception).stack,
            details: [{ path: secrets.path, source: secrets.source }],
          };
          health.version += '+test-secret-build';
          health.environment.details = { ...secrets };
          health.error = { code: secrets.input, data: [secrets] };
          health.url = secrets.url;
        }
        socket.send(JSON.stringify(message));
      });
    },
  );
  diagnostics.step('editor connection and preview health');
  await diagnostics.observe(page);
  await page.goto(origin);
  await page.locator('.layer-select').filter({ hasText: 'Health sample' }).last().click();
  const health = page.getByRole('dialog', { name: 'Project Health' });
  await chooseMenuItem(page, 'Project Health');
  await health.getByText('The preview reports authored source identifiers.').waitFor();
  await health.getByText('Preview sharing is off in this tab.', { exact: false }).waitFor();
  await health.getByText('Resolved 1 authored CSS rules for the selected layer.').waitFor();
  await health.getByText('The selected file and its directory are writable.').waitFor();
  assert.equal(await readFile(join(root, 'App.tsx'), 'utf8'), source);
  assert.equal(await readFile(join(root, 'app.css'), 'utf8'), stylesheet);
  const { version } = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  );
  await health.getByText(version, { exact: true }).waitFor();
  const filesBefore = await readdir(root);
  const sample = page.frameLocator('iframe[title="App preview"]').locator('.sample');
  const refresh = health.getByRole('button', { name: 'Diagnose again' });
  if (!visualAcceptance) {
    diagnostics.step('private diagnostic report preview, copy and download');
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    const exportReport = health.getByRole('button', { name: 'Diagnostic report', exact: true });
    const report = page.getByRole('dialog', { name: 'Diagnostic report' });
    const json = report.getByRole('textbox', { name: 'Report JSON' });
    const copy = report.getByRole('button', { name: 'Copy JSON' });
    const save = report.getByRole('button', { name: 'Save JSON' });
    async function checkExports() {
      const preview = await json.inputValue();
      assert.ok(preview);
      assert.doesNotMatch(preview, /test-secret-/);
      assert.doesNotMatch(await report.innerText(), /test-secret-/);
      await copy.click();
      await report.getByRole('status').getByText('Report copied.').waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), preview);
      const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
      assert.equal(download.suggestedFilename(), 'tenaoshi-diagnostic-report.json');
      assert.equal(await readFile(await download.path(), 'utf8'), preview);
      return JSON.parse(preview);
    }

    healthResponse = 'poisoned';
    await refresh.click();
    await health.getByText(secrets.exception, { exact: false }).waitFor();
    observeTraffic = true;
    await exportReport.click();
    const complete = await checkExports();
    assert.deepEqual(complete.environment, {
      mode: 'proxy',
      platform: process.platform,
      nodeMajor: Number(process.versions.node.split('.')[0]),
      tenaoshiVersion: version,
    });
    assert.deepEqual(complete.connection, {
      editor: 'ready',
      previewServer: true,
      previewBridge: 'ready',
    });
    assert.equal(complete.diagnostics.configuration, 'review');
    assert.ok(
      complete.diagnostics.checks.some(({ id, state }) => id === 'cssResolution' && state === 'ok'),
    );
    assert.deepEqual(complete.errorCodes, ['CONFIGURATION_NEEDS_ATTENTION']);
    assert.ok(Number.isInteger(complete.timings.projectHealthMs));
    assert.ok(complete.timings.projectHealthMs >= 0);

    for (const section of ['Environment and version', 'Error codes', 'Processing time']) {
      await report.getByRole('checkbox', { name: section }).uncheck();
    }
    assert.deepEqual(await checkExports(), {
      connection: complete.connection,
      diagnostics: complete.diagnostics,
    });
    await report.getByRole('checkbox', { name: 'Connection status' }).uncheck();
    await report.getByRole('checkbox', { name: 'Diagnostic checks' }).uncheck();
    assert.equal(await json.inputValue(), '{}');
    assert.ok(await copy.isDisabled());
    assert.ok(await save.isDisabled());
    await page.keyboard.press('Escape');
    await report.waitFor({ state: 'hidden' });
    assert.ok(await exportReport.evaluate((button) => button === document.activeElement));
    observeTraffic = false;
    assert.deepEqual(traffic, [], 'report preview, filtering, copying and saving must stay local');

    healthResponse = 'missing';
    await refresh.click();
    await health
      .getByRole('alert')
      .getByText(/could not read the server report/)
      .waitFor();
    await exportReport.click();
    const unavailable = JSON.parse(await json.inputValue());
    assert.equal(unavailable.environment.tenaoshiVersion, null);
    assert.equal(unavailable.connection.editor, 'ready');
    assert.ok(unavailable.errorCodes.includes('HEALTH_REPORT_UNAVAILABLE'));
    assert.ok(Number.isInteger(unavailable.timings.projectHealthMs));
    await report.getByRole('button', { name: 'Close', exact: true }).click();
    healthResponse = 'normal';
    console.log(
      'PASS diagnostic report preview, clipboard and download exclude secrets and use no network',
    );
  }
  await sample.evaluate((el) => {
    const style = el.ownerDocument.createElement('style');
    style.textContent = '.sample { color: red; }';
    el.ownerDocument.head.append(style);
  });
  await refresh.click();
  await health.getByText('The bridge is responding.', { exact: false }).waitFor();
  await health.getByText(/No hot update was confirmed/).waitFor();
  diagnostics.step('failed hot update');
  // Vite also emits afterUpdate when the replacement module throws.
  const failed = page.waitForEvent('console', (message) =>
    /Failed to reload .*hot\.js/.test(message.text()),
  );
  await put(
    'hot.js',
    "throw new Error('fixture update failed');\n" + hotModule.replace('original', 'replacement'),
  );
  await failed;
  assert.equal(await sample.evaluate((el) => el.ownerDocument.body.dataset.hot), 'original');
  const hmr = health
    .locator('[data-health-state="unknown"]')
    .filter({ hasText: 'Hot reload (HMR)' });
  await refresh.click();
  await hmr.getByText(/Vite attempted a hot update/).waitFor();
  diagnostics.step('hot update recovery');
  await put('hot.js', visualAcceptance ? hotModule.replace('original', 'recovered') : hotModule);
  // The app can apply a CSS update, but the event alone cannot prove success.
  await put('app.css', stylesheet.replace('80px', '95px'));
  assert.equal(
    await pollPreview(
      () => sample.evaluate((el) => el.offsetWidth),
      (width) => width === 95,
    ),
    95,
  );
  if (visualAcceptance) {
    diagnostics.step('render recovered preview');
    await page
      .frameLocator('iframe[title="App preview"]')
      .locator('body[data-hot=recovered]')
      .waitFor();
    await health.getByRole('button', { name: 'Close', exact: true }).click();
    await health.waitFor({ state: 'hidden' });
    await captureAcceptance(page, 'hmr-recovered');
    assert.equal(await readFile(join(root, 'app.css'), 'utf8'), stylesheet.replace('80px', '95px'));
    return;
  }
  await refresh.click();
  await hmr.getByText(/Vite attempted a hot update/).waitFor();
  diagnostics.step('file permissions and preview disconnect');
  await put('app.css', stylesheet);
  if (process.platform !== 'win32') {
    await chmod(join(root, 'App.tsx'), 0o444);
    await health.getByRole('button', { name: 'Diagnose again' }).click();
    await health
      .getByText('Check write permissions on the file and its containing directory.')
      .waitFor();
    await chmod(join(root, 'App.tsx'), 0o644);
  }
  // Keep the app listening but replace the document with one without a bridge.
  await sample.evaluate((el) => el.ownerDocument.defaultView.location.replace('about:blank'));
  await sample.waitFor({ state: 'detached' });
  await refresh.click();
  await health.locator('[aria-busy="false"]').waitFor();
  await health
    .locator('[data-health-state="unknown"]')
    .filter({ hasText: 'Preview server and bridge' })
    .waitFor();
  await health.getByText(/No hot update was confirmed/).waitFor();
  await app.close();
  await health.getByRole('button', { name: 'Diagnose again' }).click();
  await health.getByText(/is not listening/).waitFor();
  await health
    .locator('[data-health-state="unknown"]')
    .filter({ hasText: 'CSS resolution' })
    .waitFor();
  app = await startApp(port, false);
  await health.getByRole('button', { name: 'Close', exact: true }).click();
  await page.reload();
  // Wait for the restarted app to render before diagnosing its unstamped preview.
  await sample.waitFor();
  assert.equal(await sample.getAttribute('data-source'), null);
  await chooseMenuItem(page, 'Project Health');
  await health.getByText(/No source identifiers were observed/).waitFor();
  assert.deepEqual(await readdir(root), filesBefore);
  assert.equal(await readFile(join(root, 'App.tsx'), 'utf8'), source);
  assert.equal(await readFile(join(root, 'app.css'), 'utf8'), stylesheet);
  console.log(
    'PASS Project Health detects writable, read-only and disconnected Vite states without changing source',
  );

  diagnostics.step('manual copy on remote HTTP');
  await page.close();
  await editor.stop();
  const remoteAccess = { bindAddress: '127.0.0.1', allowedHosts: [], allowedOrigins: [] };
  const config = resolveConfig({ remoteAccess });
  editor = new TenaoshiServer(0, port, config, root);
  await editor.start();
  const host = `${remoteHostname}:${editor.servedPort()}`;
  const remote = `http://${host}`;
  remoteAccess.allowedHosts.push(host);
  remoteAccess.allowedOrigins.push(remote);
  const remotePage = await context.newPage();
  await diagnostics.observe(remotePage);
  await remotePage.goto(remote);
  assert.deepEqual(
    await remotePage.evaluate(() => ({
      secure: isSecureContext,
      clipboard: typeof navigator.clipboard,
    })),
    { secure: false, clipboard: 'undefined' },
  );
  await chooseMenuItem(remotePage, 'Project Health');
  const remoteHealth = remotePage.getByRole('dialog', { name: 'Project Health' });
  await remoteHealth.getByText(/^Connected[. ]/).waitFor();
  await remoteHealth.getByRole('button', { name: 'Diagnostic report', exact: true }).click();
  const remoteReport = remotePage.getByRole('dialog', { name: 'Diagnostic report' });
  await remoteReport.getByRole('checkbox', { name: 'Environment and version' }).uncheck();
  const field = remoteReport.getByRole('textbox', { name: 'Report JSON' });
  const preview = await field.inputValue();
  const filtered = JSON.parse(preview);
  assert.equal(filtered.connection.editor, 'ready');
  assert.ok(!Object.hasOwn(filtered, 'environment'));
  await remoteReport.getByRole('button', { name: 'Select JSON' }).click();
  await remoteReport
    .getByRole('status')
    .getByText(/JSON selected/)
    .waitFor();
  assert.deepEqual(
    await field.evaluate((el) => ({
      focused: el === document.activeElement,
      selected: el.value.slice(el.selectionStart, el.selectionEnd),
    })),
    { focused: true, selected: preview },
  );
  await field.press('ControlOrMeta+c');
  // Read the actual clipboard from a secure origin.
  const clipboardPage = await context.newPage();
  try {
    await clipboardPage.route(origin + '/', (route) => route.fulfill({ body: 'Clipboard check' }));
    await clipboardPage.goto(origin);
    await clipboardPage.bringToFront();
    assert.equal(await clipboardPage.evaluate(() => navigator.clipboard.readText()), preview);
  } finally {
    await clipboardPage.close();
    await remotePage.close();
  }
  console.log('PASS remote HTTP report selects only the filtered JSON for manual copy');
}

try {
  await runAcceptance();
} catch (error) {
  await diagnostics.finish(error);
  throw error;
} finally {
  await diagnostics.finish();
  await browser?.close();
  await editor?.stop();
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
