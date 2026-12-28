import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { pollPreview } from './acceptance-poll.mjs';
import { dockLivePreview } from './acceptance-live-preview.mjs';
import { chooseMenuItem } from './acceptance-menus.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-next-')));
const app = path.join(temp, 'fixture');
const children = [];
let browser;
async function stop(child) {
  if (child.exitCode !== null || child.signalCode) return;
  const closed = once(child, 'exit');
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  await closed;
  clearTimeout(timer);
}

async function start(entry, args, configure, existingPort) {
  let port = existingPort;
  if (port === undefined) {
    const socket = createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    port = socket.address().port;
    await new Promise((resolve) => socket.close(resolve));
  }
  configure?.(port);
  const child = spawn(process.execPath, [path.join(app, 'node_modules', entry), ...args], {
    cwd: app,
    stdio: 'inherit',
    env: { ...process.env, PORT: String(port), NEXT_TELEMETRY_DISABLED: '1' },
  });
  children.push(child);
  const url = 'http://127.0.0.1:' + port;
  const ready = await pollPreview(
    async () => {
      if (child.exitCode !== null) throw new Error(entry + ' exited early');
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
        await response.body?.cancel();
        return response.status;
      } catch {
        return 0;
      }
    },
    (status) => status !== 0,
    { timeout: 60000, interval: 250 },
  );
  assert.equal(ready, 200);
  return port;
}
try {
  const packed = JSON.parse(
    execFileSync(
      'vp',
      ['pm', 'pack', '--json', '--pack-destination', temp, '--', '--ignore-scripts'],
      { cwd: repo, encoding: 'utf8' },
    ),
  );
  fs.cpSync(path.join(repo, 'examples/next-app'), app, {
    recursive: true,
    filter: (file) => !['.next', 'node_modules', 'pnpm-lock.yaml'].includes(path.basename(file)),
  });
  execFileSync('pnpm', ['add', '-D', 'tailwindcss@4.1.18', path.resolve(temp, packed.filename)], {
    cwd: app,
    stdio: 'inherit',
    timeout: 180000,
  });
  // An angle-bracket type assertion is valid TypeScript but invalid TSX.
  fs.writeFileSync(path.join(app, 'count.ts'), 'export const count = <number>1;');
  const pageFile = path.join(app, 'app/page.jsx');
  const source = () => fs.readFileSync(pageFile, 'utf8');
  fs.writeFileSync(
    pageFile,
    "import { count } from '../count';\n" +
      source()
        .replace('<h1>', '<h1 data-count={count}>')
        .replace('</main>', '<a href="details">Open details</a></main>'),
  );
  fs.mkdirSync(path.join(app, 'app/details'));
  fs.writeFileSync(
    path.join(app, 'app/details/page.jsx'),
    'export default function Details() { return <main><h1>Details</h1><label>Test form<input /></label></main>; }',
  );
  const layout = path.join(app, 'app/layout.jsx');
  fs.writeFileSync(layout, "import './globals.css';\n" + fs.readFileSync(layout, 'utf8'));
  fs.writeFileSync(
    path.join(app, 'app/globals.css'),
    '@import "tailwindcss";\n@theme { --color-brand: red; }',
  );
  const nextEntry = 'next/dist/bin/next';
  const nextArgs = ['dev', '--webpack', '-H', '127.0.0.1'];
  const port = await start(nextEntry, nextArgs);
  const nextProcess = children.at(-1);
  const editor = await start('tenaoshi/dist/cli.js', [String(port), '--no-skills']);
  browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1600, height: 1000 } });
  // The detached app runs in a cross-origin iframe. Observe its HMR socket
  // inside the app so this also works when Chromium runs the frame out of process.
  await page.context().addInitScript(() => {
    if (window.name !== 'tenaoshi-live-preview') return;
    window.nextHmrSockets = [];
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        const status = { path: new URL(this.url).pathname, ready: false };
        window.nextHmrSockets.push(status);
        this.addEventListener(
          'message',
          () => {
            status.ready = true;
          },
          { once: true },
        );
      }
    };
  });
  const errors = [];
  function collectErrors(target) {
    target.on('pageerror', (error) => errors.push(error.message));
    target.on('console', (message) => {
      if (/hydrat/i.test(message.text()) && ['warning', 'error'].includes(message.type()))
        errors.push(message.text());
    });
  }
  collectErrors(page);
  const before = source();
  await page.goto('http://127.0.0.1:' + editor);
  const heading = page
    .frameLocator('iframe[title="App preview"]')
    .getByRole('heading', { level: 1 });
  await heading.waitFor({ timeout: 15000 });
  assert.equal(await heading.getAttribute('data-count'), '1');
  assert.match(await heading.getAttribute('data-source'), /^app\/page\.jsx:5:7:[a-f0-9]{8}$/);
  await page
    .frameLocator('iframe[title="App preview"]')
    .locator('html[data-tenaoshi-design-mode]')
    .waitFor({ state: 'attached', timeout: 15000 });
  await heading.click();
  await chooseMenuItem(page, 'Project Health');
  const health = page.getByRole('dialog', { name: 'Project Health' });
  await health.getByText(/Next.js App Router:/).waitFor();
  await health.getByText('The preview reports authored source identifiers.').waitFor();
  assert.equal(source(), before);
  await health.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Animation', exact: true }).click();
  const motion = page.getByRole('dialog', { name: 'CSS animation' });
  await motion.getByRole('button', { name: 'Review changes' }).click();
  await motion.locator('pre').nth(1).waitFor();
  assert.match(await motion.innerText(), /app[/]globals.css/);
  assert.match(await motion.innerText(), /app[/]page.jsx/);
  await motion.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(source(), before);
  const opened = page.context().waitForEvent('page');
  await page.getByRole('button', { name: 'Open Live Preview' }).click();
  await page.getByRole('button', { name: 'Open in new tab' }).click();
  const live = await opened;
  try {
    await live.waitForURL('http://localhost:' + port + '/');
    await live.getByRole('heading', { level: 1 }).waitFor();
    await live.reload();
    await live.getByRole('heading', { level: 1 }).waitFor();
    assert.equal(await live.locator('#editor-root').count(), 0);
  } finally {
    await live.close();
  }
  await page.getByRole('button', { name: 'Open Live Preview' }).click();
  const detachedOpening = page
    .context()
    .waitForEvent('page')
    .then((popup) => {
      collectErrors(popup);
      return popup;
    });
  const [detached] = await Promise.all([
    detachedOpening,
    page.getByRole('button', { name: 'Separate window' }).click(),
  ]);
  const liveFrame = detached.frameLocator('iframe[title="Live app"]');
  const liveHeading = liveFrame.getByRole('heading', { level: 1 });
  await liveHeading.getByText('First Next edit', { exact: true }).waitFor();
  const hasLiveHmr = ({ hydrated, sockets }) => hydrated && sockets?.some(({ ready }) => ready);
  const liveStartup = await pollPreview(
    () =>
      liveHeading.evaluate((element) => {
        const app = element.ownerDocument.defaultView;
        return { hydrated: app.__tenaoshiHydrated, sockets: app.nextHmrSockets };
      }),
    hasLiveHmr,
  );
  assert.ok(hasLiveHmr(liveStartup), JSON.stringify({ liveStartup, errors }));
  await page
    .getByRole('textbox', { name: 'Text content', exact: true })
    .fill('Saved in Next', { timeout: 10000 });
  await page.getByRole('button', { name: 'Apply text', exact: true }).click();
  const after = before.replace('First Next edit', 'Saved in Next');
  async function verify(file, title) {
    assert.equal(await pollPreview(source, (s) => s === file), file);
    // Require the rebuilt page revision, not just an optimistic canvas edit.
    const digest = createHash('sha256').update(file).digest('hex');
    assert.equal(
      await pollPreview(
        () => heading.getAttribute('data-source-revision', { timeout: 5000 }),
        (s) => s === digest,
      ),
      digest,
    );
    assert.equal(
      await pollPreview(
        () => heading.textContent({ timeout: 5000 }),
        (s) => s === title,
      ),
      title,
    );
  }
  await verify(after, 'Saved in Next');
  await liveHeading.getByText('Saved in Next', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await verify(before, 'First Next edit');
  await liveHeading.getByText('First Next edit', { exact: true }).waitFor();
  await dockLivePreview(detached);
  await page
    .frameLocator('iframe[title="Live app"]')
    .getByRole('heading', { name: 'First Next edit', exact: true })
    .waitFor();
  await page.getByRole('button', { name: 'Open Live Preview' }).click();
  await page.getByRole('button', { name: 'Close Live Preview' }).click();
  assert.deepEqual(errors, []);
  const preview = async () =>
    (await page.locator('iframe[title="App preview"]').elementHandle()).contentFrame();
  const supply = page.locator('.connection-label');
  const ready = () => page.locator('.save-hint').waitFor({ timeout: 20000 });
  await (
    await preview()
  ).evaluate(() => history.replaceState(history.state, '', '?from=recovery#heading'));
  await page
    .frameLocator('iframe[title="App preview"]')
    .locator('html[data-tenaoshi-design-mode]')
    .waitFor({ state: 'attached' });
  await heading.click();
  await ready();
  await stop(nextProcess);
  await supply.getByText('Preview server disconnected', { exact: true }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Writeback mode' }).isDisabled(), true);
  await start(nextEntry, nextArgs, undefined, port);
  await ready();
  assert.equal(
    await (await preview()).evaluate(() => location.search + location.hash),
    '?from=recovery#heading',
  );
  fs.writeFileSync(pageFile, before + '\nexport const invalid = ;');
  await supply
    .getByText('Preview build or runtime error', { exact: true })
    .waitFor({ timeout: 20000 });
  assert.equal(await page.locator('.save-hint').count(), 0);
  fs.writeFileSync(pageFile, before);
  await ready();
  await (
    await preview()
  ).evaluate(() => {
    const target = document.querySelector('h1');
    target.setAttribute('data-recovery-before-reload', '');
    location.reload();
  });
  await page
    .frameLocator('iframe[title="App preview"]')
    .locator('h1[data-recovery-before-reload]')
    .waitFor({ state: 'detached' });
  await ready();
  assert.equal(
    await (await preview()).evaluate(() => location.search + location.hash),
    '?from=recovery#heading',
  );
  assert.equal(source(), before);
  console.log('PASS: Next preview server restart, build error and iframe reload');
  const errorsBeforeNavigation = errors.length;
  // Visiting a new Next route can trigger Fast Refresh. Keep its first
  // compilation outside the preview recovery assertions above.
  await page.getByRole('button', { name: 'Open Live Preview' }).click();
  const routingOpening = page
    .context()
    .waitForEvent('page')
    .then((popup) => {
      collectErrors(popup);
      return popup;
    });
  const [routingPopup] = await Promise.all([
    routingOpening,
    page.getByRole('button', { name: 'Separate window' }).click(),
  ]);
  const routingFrame = routingPopup.frameLocator('iframe[title="Live app"]');
  await routingFrame.getByRole('link', { name: 'Open details' }).click();
  await routingFrame.getByRole('heading', { name: 'Details', exact: true }).waitFor();
  await routingFrame.getByRole('textbox', { name: 'Test form' }).fill('Live Preview only');
  assert.equal(await heading.textContent(), 'First Next edit');
  await routingPopup.getByRole('checkbox', { name: 'Follow URL' }).check();
  await routingFrame.getByRole('heading', { name: 'First Next edit', exact: true }).waitFor();
  await dockLivePreview(routingPopup);
  await page
    .frameLocator('iframe[title="Live app"]')
    .getByRole('heading', { name: 'First Next edit', exact: true })
    .waitFor();
  await page.getByRole('button', { name: 'Open Live Preview' }).click();
  await page.getByRole('button', { name: 'Close Live Preview' }).click();

  for (const livePreviewOrigin of [undefined, 'http://127.0.0.1:' + port]) {
    const remotePort = await start(
      'tenaoshi/dist/cli.js',
      [String(port), '--no-skills'],
      (editorPort) => {
        const host = '127.0.0.1:' + editorPort;
        fs.writeFileSync(
          path.join(app, 'tenaoshi.config.json'),
          JSON.stringify({
            remoteAccess: {
              bindAddress: '127.0.0.1',
              allowedHosts: [host],
              allowedOrigins: ['http://' + host],
              livePreviewOrigin,
            },
          }),
        );
      },
    );
    const remote = 'http://127.0.0.1:' + remotePort;
    await page.goto(remote);
    const open = page.context().waitForEvent('page');
    await page.getByRole('button', { name: 'Open Live Preview' }).click();
    await page.getByRole('button', { name: 'Open in new tab' }).click();
    const tab = await open;
    try {
      collectErrors(tab);
      await tab.waitForURL(
        livePreviewOrigin ? livePreviewOrigin + '/' : remote + '/__tenaoshi_proxy__/',
        { timeout: 10000 },
      );
      await tab.reload();
      await tab.getByRole('heading', { level: 1 }).waitFor({ timeout: 10000 });
    } finally {
      await tab.close();
    }
  }
  assert.deepEqual(errors.slice(errorsBeforeNavigation), []);
  console.log('PASS: remote CLI Live Preview uses the forwarded proxy or configured origin');
  console.log('PASS: Next App Router selection, JSX write, refresh and Undo');
} finally {
  await browser?.close();
  for (const child of children.reverse()) await stop(child);
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}
