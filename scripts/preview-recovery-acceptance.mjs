import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';

const root = await mkdtemp(fileURLToPath(new URL('../.preview-recovery-', import.meta.url)));
const file = join(root, 'App.tsx');
const source = `import React from 'react';
import { createRoot } from 'react-dom/client';
function Repeated({ text }) { return <p>{text}</p>; }
createRoot(document.getElementById('root')).render(<main>
  <h1>Preview recovery</h1>
  <Repeated text="First repeat" /><Repeated text="Second repeat" />
</main>);
`;
let app, editor, browser;
async function startApp(port) {
  app = await createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port, strictPort: port !== 0 },
  });
  await app.listen();
  return app.httpServer.address().port;
}

try {
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  await writeFile(
    join(root, 'index.html'),
    '<div id="root"></div><script type="module" src="/App.tsx"></script>',
  );
  await writeFile(file, source);
  const appPort = await startApp(0);
  editor = new TenaoshiServer(0, appPort, undefined, root);
  await editor.start();
  const editorPort = editor.servedPort();
  browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 950 } });
  page.setDefaultTimeout(20000);
  await page.addInitScript(() => {
    if (window !== window.top) return;
    window.recoveryTest = { documents: [], overlays: 0 };
    window.addEventListener('message', (event) => {
      if (
        window.recoveryTest.blockVerification &&
        event.data?.type === 'tenaoshi:verified-document'
      )
        event.stopImmediatePropagation();
      if (event.data?.type === 'tenaoshi:ready')
        window.recoveryTest.documents.push(event.data.documentId);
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
  const selectionReady = () => page.locator('.save-hint').waitFor();
  const title = async (value) => {
    await text.fill(value);
    await btn('Apply text').click();
  };

  await heading.waitFor();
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
  await editor.stop();
  await status.getByText('Reconnecting editor…', { exact: true }).waitFor();
  editor = new TenaoshiServer(editorPort, appPort, undefined, root);
  await editor.start();
  await selectionReady();
  assert.equal(await viewport(await previewFrame()), '?view=compact#heading');
  assert.equal(await (await previewFrame()).evaluate(() => innerWidth), boardWidth);
  assert.equal(await page.evaluate(() => location.href), shell + '/');
  await frame.getByRole('heading', { name: 'Staged across restart', exact: true }).waitFor();
  assert.equal(await readFile(file, 'utf8'), source);
  assert.equal(writes, 0);
  await btn('Review changes').click();
  await btn('Apply changes').waitFor();
  await btn('Discard changes').click();
  await frame.getByRole('heading', { name: 'Preview recovery', exact: true }).waitFor();
  await writeback.selectOption('instant');
  await selectionReady();

  // A dev-server restart is distinct from an editor socket closure.
  await app.close();
  await status.getByText('Preview server disconnected', { exact: true }).waitFor();
  assert.equal(await writeback.isDisabled(), true);
  await startApp(appPort);
  await selectionReady();
  assert.equal(await viewport(await previewFrame()), '?view=compact#heading');

  // Vite keeps the last page underneath the compile error overlay.
  await writeFile(file, source + '\nexport const invalid = ;');
  await status.getByText('Preview build or runtime error', { exact: true }).waitFor();
  assert.equal(await writeback.isDisabled(), true);
  await writeFile(file, source);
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
  assert.equal(writes, 0);

  await heading.click();
  await selectionReady();
  loseAcknowledgement = true;
  await title('Saved once');
  const saved = (await readFile(file, 'utf8')).replace('Preview recovery', 'Saved once');
  assert.equal(
    await pollPreview(
      () => readFile(file, 'utf8'),
      (value) => value === saved,
    ),
    saved,
  );
  await unmatched.waitFor();
  await frame.getByRole('heading', { name: 'Saved once', exact: true }).waitFor();
  assert.equal(writes, 1);
  assert.equal(await page.locator('.save-hint').count(), 0);
  console.log(
    'PASS: Vite preview recovery, staged draft, repeated targets, stale document, and unconfirmed save',
  );
} finally {
  await browser?.close();
  await editor?.stop();
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
