import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as createPortReservation } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';
import { chooseMenuItem } from './acceptance-menus.mjs';

const root = await mkdtemp(fileURLToPath(new URL('../.preview-recovery-', import.meta.url)));
const file = join(root, 'App.tsx');
const source = `import React from 'react';
import { createRoot } from 'react-dom/client';
function Repeated({ text }) { return <p>{text}</p>; }
function PreviewHeading() {
  const [version, setVersion] = React.useState(0);
  React.useEffect(() => {
    const remount = () => setVersion((value) => value + 1);
    window.addEventListener('remount-heading', remount);
    return () => window.removeEventListener('remount-heading', remount);
  }, []);
  return <h1 key={version}>Preview recovery</h1>;
}
createRoot(document.getElementById('root')).render(<main>
  <PreviewHeading />
  {new URLSearchParams(location.search).has('extra') && <h2>New target</h2>}
  <Repeated text="First repeat" /><Repeated text="Second repeat" />
</main>);
`;
let app, editor, browser;
let brokenRouteAvailable = false;
let acknowledgeChange;
async function reservePort() {
  const reservation = createPortReservation();
  await new Promise((resolve, reject) =>
    reservation.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  return port;
}

async function startApp(port) {
  app = await createServer({
    root,
    configFile: false,
    plugins: [
      tenaoshiSourceStamping({ editor: false }),
      {
        name: 'preview-recovery-fixture',
        handleHotUpdate({ file: updated }) {
          if (updated === file && acknowledgeChange) {
            acknowledgeChange();
            return [];
          }
        },
        configureServer(server) {
          server.middlewares.use((request, response, next) => {
            if (brokenRouteAvailable || request.url?.split('?')[0] !== '/broken') return next();
            response.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
            response.end('<!doctype html><head></head><body>Fixture route error</body>');
          });
        },
      },
    ],
    server: { host: '127.0.0.1', port, strictPort: true, watch: { usePolling: true } },
  });
  await app.listen();
}

try {
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  await writeFile(
    join(root, 'index.html'),
    '<div id="root" style="min-height: 100vh"></div><script type="module" src="/App.tsx"></script>',
  );
  await writeFile(file, source);
  const appPort = await reservePort();
  await startApp(appPort);
  editor = new TenaoshiServer(0, appPort, undefined, root);
  await editor.start();
  const editorPort = editor.servedPort();
  browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 950 } });
  page.setDefaultTimeout(20000);
  await page.addInitScript(() => {
    if (window !== window.top) return;
    window.recoveryTest = { documents: [], overlays: 0, mounts: 0, probes: [] };
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          const selector = 'iframe[title="App preview"]';
          if (node.matches(selector) || node.querySelector(selector)) window.recoveryTest.mounts++;
        }
    }).observe(document, { childList: true, subtree: true });
    window.addEventListener('message', (event) => {
      if (window.recoveryTest.blockVerification && event.data?.type === 'tenaoshi:preview-probed')
        event.stopImmediatePropagation();
      if (event.data?.type === 'tenaoshi:ready')
        window.recoveryTest.documents.push(event.data.documentId);
      if (event.data?.type === 'tenaoshi:preview-probed')
        window.recoveryTest.probes.push({
          id: event.data.documentId,
          error: event.data.buildError,
        });
      if (event.data?.type === 'tenaoshi:annotation-viewport')
        window.recoveryTest.suffix = event.data.suffix;
      if (event.data?.type === 'tenaoshi:overlay' && !event.data.isHover && !event.data.refresh)
        window.recoveryTest.overlays++;
    });
  });
  let writes = 0;
  let unacknowledged;
  let loseAcknowledgement = false;
  await page.routeWebSocket(
    (url) => url.hostname === '127.0.0.1' && url.port === String(editorPort),
    (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((value) => {
        const message = JSON.parse(value);
        if (message.type === 'batch-edit') {
          writes++;
          if (loseAcknowledgement) unacknowledged = message.batchId;
        }
        server.send(value);
      });
      server.onMessage((value) => {
        const message = JSON.parse(value);
        if (
          unacknowledged &&
          message.type === 'status' &&
          message.transactionId === unacknowledged
        ) {
          assert.equal(message.success, true);
          unacknowledged = undefined;
          loseAcknowledgement = false;
          socket.close();
          server.close();
        } else socket.send(value);
      });
    },
  );

  const shell = 'http://127.0.0.1:' + editorPort;
  await page.goto(shell);
  const iframe = page.locator('iframe[title="App preview"]');
  const frame = iframe.contentFrame();
  const heading = frame.getByRole('heading', { level: 1 });
  const status = page.locator('.connection-label');
  const unmatched = page
    .getByRole('main', { name: 'Canvas' })
    .getByText('The previous selection could not be matched.', { exact: false });
  const writeback = page.getByRole('combobox', { name: 'Writeback mode' });
  const text = page.getByRole('textbox', { name: 'Text content', exact: true });
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const previewFrame = async () => (await iframe.elementHandle()).contentFrame();
  const viewport = (current) => current.evaluate(() => location.search + location.hash);
  const mounts = () => page.evaluate(() => window.recoveryTest.mounts);
  const selectionReady = () => page.locator('.save-hint').waitFor();
  const title = async (value) => {
    await text.fill(value);
    await btn('Apply text').click();
  };
  const selectedText = async (expected) => {
    assert.equal(
      await pollPreview(
        () => text.inputValue(),
        (value) => value === expected,
      ),
      expected,
    );
  };

  async function writeWithoutReload(contents) {
    // Wait for Vite to invalidate the module without racing a second HMR navigation.
    let observed = false;
    acknowledgeChange = () => {
      observed = true;
    };
    try {
      await writeFile(file, contents);
      assert.equal(await pollPreview(() => observed, Boolean), true);
    } finally {
      acknowledgeChange = undefined;
    }
  }

  async function retryAfterRepair() {
    // An automatic retry must not be able to satisfy this manual retry check.
    await page
      .getByText('Open Tools → Project Health for recovery details.')
      .waitFor({ timeout: 35000 });
    await status.getByText('Preview build or runtime error', { exact: true }).waitFor();
    const beforeRetry = await mounts();
    const failedUrl = new URL((await previewFrame()).url());
    const matches = (url) =>
      url.origin === failedUrl.origin &&
      url.pathname === failedUrl.pathname &&
      url.search === failedUrl.search;
    const requested = page.waitForRequest(
      (request) => request.isNavigationRequest() && matches(new URL(request.url())),
    );
    const repaired = Promise.withResolvers();
    // Let the retry start against the failed page, but hold its document request
    // until Vite can serve the repaired module instead of another broken frame.
    await page.route(
      matches,
      async (route) => {
        await repaired.promise;
        await route.continue();
      },
      { times: 1 },
    );
    await Promise.all([
      btn('Retry preview').click(),
      (async () => {
        try {
          await requested;
          await writeWithoutReload(source);
        } finally {
          repaired.resolve();
        }
      })(),
    ]);
    await selectionReady().catch(async (error) => {
      const diagnostics = {
        status: await status.textContent(),
        unmatched: await unmatched.count(),
        headings: await heading.allTextContents(),
        location: (await previewFrame()).url(),
        selected: await frame.locator('[data-tenaoshi-selected]').allTextContents(),
      };
      throw new Error(JSON.stringify(diagnostics), { cause: error });
    });
    await selectedText('Preview recovery');
    assert.equal(await mounts(), beforeRetry + 1);
  }

  await heading.waitFor();
  console.log('Preview ready for staged draft');
  await page.getByRole('combobox', { name: 'Viewport', exact: true }).click();
  await page.getByRole('option', { name: 'Mobile', exact: true }).click();
  const boardWidth = await (await previewFrame()).evaluate(() => innerWidth);
  await (
    await previewFrame()
  ).evaluate(() => history.replaceState(null, '', '?view=compact#heading'));
  await heading.click();
  await selectionReady();

  // The editor service can restart with a fresh token while the Vite process stays up.
  await writeback.selectOption('staged');
  await title('Staged across restart');
  await btn('Review changes').waitFor();
  await text.fill('Unsubmitted text across restart');
  const recoveredSuffix = '?view=compact&extra=1#heading';
  assert.equal(await frame.getByRole('heading', { name: 'New target' }).count(), 0);
  await (
    await previewFrame()
  ).evaluate((suffix) => history.replaceState(null, '', suffix), recoveredSuffix);
  await page.waitForFunction((suffix) => window.recoveryTest.suffix === suffix, recoveredSuffix);
  console.log('Stopping editor with an active staged draft');
  await editor.stop();
  console.log('Editor stopped, waiting for reconnect status');
  await status.getByText('Reconnecting editor…', { exact: true }).waitFor();
  editor = new TenaoshiServer(editorPort, appPort, undefined, root);
  await editor.start();
  console.log('Editor restarted, waiting for selection recovery');
  await selectionReady();
  assert.equal(await viewport(await previewFrame()), recoveredSuffix);
  assert.equal(await (await previewFrame()).evaluate(() => innerWidth), boardWidth);
  assert.equal(await page.evaluate(() => location.href), shell + '/');
  await frame.getByRole('heading', { name: 'Staged across restart', exact: true }).waitFor();
  await selectedText('Unsubmitted text across restart');
  assert.equal(await readFile(file, 'utf8'), source);
  assert.equal(writes, 0);
  console.log('PASS editor restart retains viewport, staged draft and unsubmitted text');
  await title('Updated recovered draft');
  const previousHeading = await (await previewFrame()).locator('h1').elementHandle();
  await (await previewFrame()).evaluate(() => window.dispatchEvent(new Event('remount-heading')));
  const wasRemounted = await pollPreview(
    () => previousHeading.evaluate((node) => !node.isConnected),
    Boolean,
  );
  assert.equal(wasRemounted, true);
  await previousHeading.dispose();
  await frame.getByRole('heading', { name: 'New target', exact: true }).click();
  await selectionReady();
  await selectedText('New target');
  await title('Second staged target');
  await btn('Review changes').click();
  await btn('Apply changes').click();
  const appliedDraft = source
    .replace('>Preview recovery<', '>Updated recovered draft<')
    .replace('>New target<', '>Second staged target<');
  assert.equal(
    await pollPreview(
      () => readFile(file, 'utf8'),
      (text) => text === appliedDraft,
    ),
    appliedDraft,
  );
  assert.equal(writes, 1);
  await writeFile(file, source);
  await frame.getByRole('heading', { name: 'Preview recovery', exact: true }).waitFor();
  await writeback.selectOption('instant');
  await heading.click();
  await selectionReady();

  console.log('PASS recovered changes applied once and original selection restored');

  // Vite keeps the last page underneath the compile error overlay.
  const beforeError = await mounts();
  await writeFile(file, source + '\nexport const invalid = ;');
  await status.getByText('Preview build or runtime error', { exact: true }).waitFor();
  assert.equal(await writeback.isDisabled(), true);
  await page
    .getByText('Open Tools → Project Health for recovery details.')
    .waitFor({ timeout: 35000 });
  assert.equal(await mounts(), beforeError + 4);
  // The longest scheduled delay has elapsed without a fifth editor-driven reload.
  await page.waitForTimeout(4500);
  assert.equal(await mounts(), beforeError + 4);
  await retryAfterRepair();

  // A boot exception leaves the sized HTML mount point in place without rendering the app.
  const bootError = page.waitForEvent('pageerror', (error) =>
    error.message.includes('Fixture startup failed'),
  );
  await writeWithoutReload(
    source.replace(
      'createRoot(document',
      "throw new Error('Fixture startup failed');\ncreateRoot(document",
    ),
  );
  // The repaired frame may not have reconnected its HMR socket yet.
  await (await previewFrame()).evaluate(() => location.reload());
  await bootError;
  const emptyRoot = frame.locator('#root:not(:has(> *))');
  await emptyRoot.waitFor();
  assert.ok((await emptyRoot.boundingBox()).height > 0);
  await status.getByText('Preview build or runtime error', { exact: true }).waitFor();
  await heading.waitFor({ state: 'detached' });
  assert.equal(await writeback.isDisabled(), true);
  await retryAfterRepair();
  console.log('PASS manual retry restores the selection after syntax and startup errors');

  // A dev-server restart is distinct from an editor socket closure.
  await app.close();
  await status.getByText('Preview server disconnected', { exact: true }).waitFor();
  assert.equal(await writeback.isDisabled(), true);
  await startApp(appPort);
  await selectionReady();
  assert.equal(await viewport(await previewFrame()), recoveredSuffix);

  // A guide draft must survive another restart of the app.
  const guide = page.locator('.first-edit-guide');
  await chooseMenuItem(page, /^What's New/);
  await btn('Help').click();
  await btn('Start first edit guide').click();
  await title('Guided draft across restart');
  await btn('Check save destination').waitFor();
  await app.close();
  await status.getByText('Preview server disconnected', { exact: true }).waitFor();
  assert.equal(await btn('Check save destination').count(), 0);
  assert.equal(await btn('Review guided diff').count(), 0);
  assert.equal(await readFile(file, 'utf8'), source);
  assert.equal(writes, 1);
  await startApp(appPort);
  await selectionReady();
  assert.equal(await viewport(await previewFrame()), recoveredSuffix);
  await btn('Review guided diff').click();
  const guidedDiff = page.getByRole('dialog', { name: 'Source changes' });
  await guidedDiff
    .locator('[data-kind="add"]')
    .getByText('Guided draft across restart', {
      exact: false,
    })
    .waitFor();
  assert.equal(await readFile(file, 'utf8'), source);
  assert.equal(writes, 1);
  await guidedDiff.getByRole('button', { name: 'Close', exact: true }).click();
  await frame.getByRole('heading', { name: 'New target', exact: true }).click();
  await guide.getByText('Change a value in Properties', { exact: false }).waitFor();
  await selectedText('New target');
  await title('Discarded guided draft');
  await btn('Skip and discard guide draft').click();
  await frame.getByRole('heading', { name: 'New target', exact: true }).waitFor();
  assert.equal(await readFile(file, 'utf8'), source);
  assert.equal(writes, 1);
  await heading.click();
  await selectionReady();

  await page.evaluate(() => {
    window.recoveryTest.blockVerification = true;
  });
  await status.getByText('Preview is not responding', { exact: true }).waitFor();
  assert.equal(await writeback.isDisabled(), true);
  await btn('Retry preview').click();
  await page.evaluate(() => {
    window.recoveryTest.blockVerification = false;
  });
  await selectionReady();

  const previousDocument = await page.evaluate(() => window.recoveryTest.documents.at(-1));
  const overlays = await page.evaluate(() => window.recoveryTest.overlays);
  await (await previewFrame()).evaluate(() => location.reload());
  await page.waitForFunction((id) => window.recoveryTest.documents.at(-1) !== id, previousDocument);
  await selectionReady();
  await (
    await previewFrame()
  ).evaluate((documentId) => {
    parent.postMessage(
      {
        type: 'tenaoshi:dom-tree',
        documentId,
        tree: [],
        rendered: true,
      },
      '*',
    );
  }, previousDocument);
  assert.equal(await page.evaluate(() => window.recoveryTest.overlays), overlays + 1);
  assert.equal(await text.inputValue(), 'Preview recovery');

  // Both repeats have identical source coordinates; replacing them must not select either one.
  await frame.getByText('Second repeat', { exact: true }).click();
  const repeatedDocument = await page.evaluate(() => window.recoveryTest.documents.at(-1));
  await writeFile(
    file,
    source.replace(
      '<Repeated text="First repeat" /><Repeated text="Second repeat" />',
      '<Repeated text="Second repeat" /><Repeated text="First repeat" />',
    ),
  );
  await page.waitForFunction((id) => window.recoveryTest.documents.at(-1) !== id, repeatedDocument);
  await unmatched.waitFor();
  assert.equal(await page.locator('.save-hint').count(), 0);
  assert.equal(writes, 1);

  // A stored draft can be opened on a route that only renders some of its targets.
  const missingTargetSource = await readFile(file, 'utf8');
  const extraHeading = frame.getByRole('heading', { name: 'New target', exact: true });
  await extraHeading.click();
  await selectionReady();
  await selectedText('New target');
  await writeback.selectOption('staged');
  await title('Recovered after the target appears');
  await btn('Review changes').waitFor();
  await heading.click();
  await selectedText('Preview recovery');
  await title('Recovered visible heading');
  await frame.getByRole('heading', { name: 'Recovered visible heading', exact: true }).waitFor();
  await page.reload();
  await heading.waitFor();
  const showExtraTarget = async (visible) => {
    const current = await previewFrame();
    if (new URL(current.url()).searchParams.has('extra') === visible) return;
    const navigated = page.waitForEvent('framenavigated', (candidate) => candidate === current);
    await current.evaluate((show) => {
      const url = new URL(location.href);
      if (show) url.searchParams.set('extra', '1');
      else url.searchParams.delete('extra');
      location.assign(url);
    }, visible);
    await navigated;
  };
  await showExtraTarget(false);
  await heading.waitFor();
  assert.equal(await extraHeading.count(), 0);
  await btn('Review recovered draft').click();
  const recovery = page.getByRole('dialog', { name: 'Review recovered draft' });
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await recovery.waitFor({ state: 'hidden' }).catch(async (error) => {
    throw new Error(await recovery.innerText(), { cause: error });
  });
  await frame.getByRole('heading', { name: 'Recovered visible heading', exact: true }).waitFor();
  assert.equal(await extraHeading.count(), 0);
  assert.equal(await readFile(file, 'utf8'), missingTargetSource);
  assert.equal(writes, 1);
  await btn('Review changes').click();
  const recoveredReview = page.getByRole('dialog', { name: 'Source changes' });
  await recoveredReview.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await recoveredReview
    .getByText('A staged preview target could not be matched.', {
      exact: false,
    })
    .waitFor();
  assert.equal(await readFile(file, 'utf8'), missingTargetSource);
  assert.equal(writes, 1);
  await recoveredReview.getByRole('button', { name: 'Close', exact: true }).click();

  await showExtraTarget(true);
  await frame.getByRole('heading', { name: 'Recovered visible heading', exact: true }).waitFor();
  await frame
    .getByRole('heading', { name: 'Recovered after the target appears', exact: true })
    .waitFor();
  await btn('Review changes').click();
  const beforeRecoveredApply = await page.evaluate(() => window.recoveryTest.documents.at(-1));
  await recoveredReview.getByRole('button', { name: 'Apply changes', exact: true }).click();
  const appliedRecovered = missingTargetSource
    .replace('>Preview recovery<', '>Recovered visible heading<')
    .replace('>New target<', '>Recovered after the target appears<');
  assert.equal(
    await pollPreview(
      () => readFile(file, 'utf8'),
      (value) => value === appliedRecovered,
    ),
    appliedRecovered,
  );
  assert.equal(writes, 2);
  await page.waitForFunction(
    (id) => window.recoveryTest.documents.at(-1) !== id,
    beforeRecoveredApply,
  );
  await frame.getByRole('heading', { name: 'Recovered visible heading', exact: true }).waitFor();
  console.log('PASS visible draft targets are previewed before the complete draft is applied once');

  await writeback.selectOption('instant');
  await heading.click();
  await selectionReady();
  await selectedText('Recovered visible heading');
  loseAcknowledgement = true;
  await title('Saved once');
  const saved = (await readFile(file, 'utf8')).replace('Recovered visible heading', 'Saved once');
  assert.equal(
    await pollPreview(
      () => readFile(file, 'utf8'),
      (value) => value === saved,
    ),
    saved,
  );
  await unmatched.waitFor();
  await frame.getByRole('heading', { name: 'Saved once', exact: true }).waitFor();
  assert.equal(writes, 3);
  assert.equal(await page.locator('.save-hint').count(), 0);

  // A rendered layer can consist entirely of paint, with no text or media.
  const previousPaintDocument = await page.evaluate(() => window.recoveryTest.documents.at(-1));
  await writeFile(
    file,
    `import React from 'react';
import { createRoot } from 'react-dom/client';
createRoot(document.getElementById('root')).render(
  <div id="paint-only" style={{ width: 300, height: 200, background: 'tomato' }} />,
);
`,
  );
  await page.waitForFunction(
    (id) => window.recoveryTest.documents.at(-1) !== id,
    previousPaintDocument,
  );
  const paint = frame.locator('#paint-only');
  await paint.click();
  await selectionReady();
  const paintFrame = await previewFrame();
  const paintMounts = await mounts();
  const paintDocument = await page.evaluate(() => window.recoveryTest.documents.at(-1));
  const lateError = page.waitForEvent(
    'pageerror',
    (error) => error.message === 'Late fixture error',
  );
  await paintFrame.evaluate(() => {
    void Promise.reject(new Error('Late fixture error'));
  });
  await lateError;
  const probesBefore = await page.evaluate(() => window.recoveryTest.probes.length);
  await page.waitForFunction((before) => window.recoveryTest.probes.length > before, probesBefore);
  assert.deepEqual(
    await page.evaluate((before) => window.recoveryTest.probes[before], probesBefore),
    {
      id: paintDocument,
      error: false,
    },
  );
  assert.equal(await mounts(), paintMounts);
  assert.equal(await writeback.isEnabled(), true);

  // A failed in-frame navigation must retry the destination, including its suffix.
  const brokenUrl = await paintFrame.evaluate(() => {
    const prefix = location.pathname.startsWith('/__tenaoshi_proxy__/')
      ? '/__tenaoshi_proxy__'
      : '';
    const destination = new URL(prefix + '/broken?tab=design#board', location.origin).href;
    setTimeout(() => location.assign(destination), 0);
    return destination;
  });
  await status.getByText('Preview build or runtime error', { exact: true }).waitFor();
  assert.equal(await writeback.isDisabled(), true);
  await page.waitForFunction((count) => window.recoveryTest.mounts > count, paintMounts);
  assert.equal(await iframe.evaluate((element) => element.src), brokenUrl);
  await frame.getByText('Fixture route error', { exact: true }).waitFor();
  assert.equal(await writeback.isDisabled(), true);
  brokenRouteAvailable = true;
  await btn('Retry preview').click();
  await paint.waitFor();
  await status.getByText('Ready', { exact: true }).waitFor();
  assert.equal((await previewFrame()).url(), brokenUrl);
  assert.equal(writes, 3);
  console.log('PASS retries retain the failed destination path, query and fragment');

  console.log(
    'PASS: Vite preview recovery, staged draft, repeated targets, stale document, and unconfirmed save',
  );
} finally {
  await browser?.close();
  await editor?.stop();
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
