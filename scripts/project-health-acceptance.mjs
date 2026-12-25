import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { acceptanceDiagnostics } from './acceptance-diagnostics.mjs';
import { pollPreview } from './acceptance-poll.mjs';
import { captureAcceptance, visualAcceptance } from './acceptance-screenshot.mjs';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';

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
  browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(12000);
  diagnostics.step('editor connection and preview health');
  await diagnostics.observe(page);
  await page.goto('http://127.0.0.1:' + editor.server.address().port);
  await page.locator('.layer-select').filter({ hasText: 'Health sample' }).last().click();
  const open = page.getByRole('button', { name: 'Project Health', exact: true });
  const health = page.getByRole('dialog', { name: 'Project Health' });
  await open.click();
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
  await open.click();
  await health.getByText(/No source identifiers were observed/).waitFor();
  assert.deepEqual(await readdir(root), filesBefore);
  assert.equal(await readFile(join(root, 'App.tsx'), 'utf8'), source);
  assert.equal(await readFile(join(root, 'app.css'), 'utf8'), stylesheet);
  console.log(
    'PASS Project Health detects writable, read-only and disconnected Vite states without changing source',
  );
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
