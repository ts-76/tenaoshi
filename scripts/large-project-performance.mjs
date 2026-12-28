import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { Console } from 'node:console';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { arch, cpus, loadavg, platform, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { pollPreview } from './acceptance-poll.mjs';
import { chooseMenuItem } from './acceptance-menus.mjs';

// The in-process Vite and editor servers also write to the global console.
globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });

const repo = fileURLToPath(new URL('../', import.meta.url));
const dist = resolve(process.env.TENAOSHI_BENCH_DIST ?? join(repo, 'dist'));
const { TenaoshiServer } = await import(pathToFileURL(join(dist, 'index.js')));
const { tenaoshiSourceStamping } = await import(pathToFileURL(join(dist, 'vite-plugin.js')));
const trials = Number(process.argv[2] ?? 6);
assert.ok(Number.isSafeInteger(trials) && trials >= 2);
assert.ok(global.gc, 'Run with node --expose-gc');

const componentCount = 600;
const layerCount = 1200;
const sheet = '.target { display: block; width: 80px; }\n';
const leaf = (index) => `<span>Record ${String(index).padStart(4, '0')}</span>`;
const samples = [];
const loadBefore = loadavg();
const selectionSoakCount = Number(process.env.TENAOSHI_BENCH_SELECTIONS ?? 20);
assert.ok(
  Number.isSafeInteger(selectionSoakCount) &&
    selectionSoakCount >= 2 &&
    selectionSoakCount % 2 === 0,
);
const reportPath = process.env.TENAOSHI_BENCH_REPORT;
const editSoakSeconds = process.env.TENAOSHI_BENCH_EDIT_SOAK_SECONDS;
const checkpointSeconds = Number(process.env.TENAOSHI_BENCH_CHECKPOINT_SECONDS ?? 60);
if (editSoakSeconds !== undefined) {
  assert.ok(Number.isSafeInteger(Number(editSoakSeconds)) && Number(editSoakSeconds) > 0);
  assert.ok(Number.isSafeInteger(checkpointSeconds) && checkpointSeconds > 0);
  assert.ok(reportPath, 'Set TENAOSHI_BENCH_REPORT to retain checkpoints');
}
const scratch = join(repo, '.tmp');
await mkdir(scratch, { recursive: true });
const root = await mkdtemp(join(scratch, 'large-project-'));
let vite, editor, browser;
let browserVersion;
let heap;
let editSoak;
let failure;
const cleanupErrors = [];
let signal;
const interrupt = () => {
  signal = 'SIGINT';
};
const terminate = () => {
  signal = 'SIGTERM';
};
if (editSoakSeconds !== undefined) {
  editSoak = {
    requestedSeconds: Number(editSoakSeconds),
    checkpointSeconds,
    status: 'running',
    cycles: 0,
    checkpoints: [],
  };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
}
function checkSignal() {
  if (signal) throw new Error(`Interrupted by ${signal}`);
}
try {
  const put = (file, source) => writeFile(join(root, file), source);
  const readSheet = () => readFile(join(root, 'style.css'), 'utf8');
  await mkdir(join(root, 'components'));
  await put('package.json', '{"private":true,"type":"module"}');
  await put('style.css', sheet);
  await put(
    'index.html',
    '<!doctype html><div id="root"></div><script type="module" src="/App.tsx"></script>',
  );
  await put(
    'App.tsx',
    `import React from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
function App() {
  return <main><button className="target">Edit target</button><button>Other target</button>
    <section>${Array.from({ length: layerCount }, (_, i) => leaf(i)).join('\n')}</section>
  </main>;
}
createRoot(document.getElementById('root')).render(<App />);
`,
  );
  for (let i = 0; i < componentCount; i++) {
    const name = 'Card' + String(i).padStart(4, '0');
    await put(
      `components/${name}.tsx`,
      `import React from 'react';
export function ${name}() {
  return <article><h2>${name}</h2><ol>${Array.from({ length: 24 }, (_, j) => `<li>${j}</li>`).join('')}</ol></article>;
}
`,
    );
  }

  browser = await chromium.launch({
    channel: 'chromium',
    ...(editSoak ? { handleSIGINT: false, handleSIGTERM: false } : {}),
  });
  browserVersion = browser.version();
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
  async function scriptTime() {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const duration = metrics.find(({ name }) => name === 'ScriptDuration')?.value;
    assert.ok(Number.isFinite(duration));
    return duration * 1000;
  }
  const browserSession = await browser.newBrowserCDPSession();
  async function heapUsed() {
    await cdp.send('HeapProfiler.collectGarbage');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    global.gc();
    const { heapUsed: nodeBytes, rss: nodeRss } = process.memoryUsage();
    const { processInfo } = await browserSession.send('SystemInfo.getProcessInfo');
    const ids = new Set(processInfo.map(({ id }) => id));
    let browserRss = null;
    if (['darwin', 'linux'].includes(platform())) {
      const rows = execFileSync('ps', ['-axo', 'pid=,rss='], { encoding: 'utf8' })
        .trim()
        .split('\n');
      browserRss = rows.reduce((sum, row) => {
        const [pid, kib] = row.trim().split(/\s+/).map(Number);
        return ids.has(pid) ? sum + kib * 1024 : sum;
      }, 0);
      assert.ok(browserRss > 0);
    }
    return { rendererBytes: usedSize, nodeBytes, nodeRss, browserRss };
  }

  const button = (name) => page.getByRole('button', { name, exact: true });
  const frame = page.frameLocator('iframe[title="App preview"]');
  const previewTarget = frame.getByRole('button', { name: 'Edit target', exact: true });
  const layer = (name) => page.locator('.layer-select').filter({ hasText: name });
  const mode = page.getByLabel('Writeback mode');
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const review = page.getByRole('dialog', { name: 'Source changes' });

  const catalog = (response) => {
    const request = response.request();
    return (
      request.url().endsWith('/__tenaoshi/api/annotations') &&
      request.method() === 'POST' &&
      request.postDataJSON()?.action === 'command-palette-catalog'
    );
  };
  let diffStart;
  let diffRoundTrip;
  page.on('websocket', (ws) => {
    ws.on('framesent', ({ payload }) => {
      const text = payload.toString();
      if (!text.includes('"type":"preview-batch"')) return;
      const message = JSON.parse(text);
      if (message.type === 'preview-batch')
        diffStart = { id: message.requestId, at: performance.now() };
    });
    ws.on('framereceived', ({ payload }) => {
      const text = payload.toString();
      if (!text.includes('"type":"source-preview"')) return;
      const message = JSON.parse(text);
      if (message.type === 'source-preview' && message.requestId === diffStart?.id) {
        diffRoundTrip = performance.now() - diffStart.at;
      }
    });
  });

  async function rendered() {
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
  }

  async function pointerClick(locator) {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    assert.ok(box);
    return () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }

  async function measure(name, action) {
    const start = performance.now();
    await action();
    const elapsed = performance.now() - start;
    current[name] = elapsed;
  }

  async function ready() {
    await previewTarget.waitFor();
    await page.waitForFunction(() => !document.querySelector('.canvas-loading'));
    await layer('Record 1199').waitFor();
    await rendered();
  }

  async function widthIs(px) {
    const result = await pollPreview(
      () => previewTarget.evaluate((el) => getComputedStyle(el).width),
      (value) => value === px + 'px',
      { timeout: 10000 },
    );
    assert.equal(result, px + 'px');
  }

  let current = {};
  const start = performance.now();
  const priorSigterm = process.listeners('SIGTERM');
  const priorStdinEnd = process.stdin.listeners('end');
  vite = await createServer({
    root,
    configFile: false,
    clearScreen: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: { host: '127.0.0.1', port: 0 },
  });
  if (editSoak) {
    // Vite can exit the host process before diagnostics and cleanup finish.
    for (const listener of process.listeners('SIGTERM')) {
      if (!priorSigterm.includes(listener)) process.off('SIGTERM', listener);
    }
    for (const listener of process.stdin.listeners('end')) {
      if (!priorStdinEnd.includes(listener)) process.stdin.off('end', listener);
    }
  }
  await vite.listen();
  editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await editor.start();
  await page.goto('http://127.0.0.1:' + editor.server.address().port);
  await ready();
  current.startup = performance.now() - start;

  const targetLayer = layer('Edit target');
  const selected = targetLayer.and(page.locator('[data-primary=true]'));
  const other = layer('Other target');
  const undo = button('Undo').and(page.locator(':enabled'));
  async function editCycle() {
    await other.click();
    await other.and(page.locator('[data-primary=true]')).waitFor();
    const selectTarget = await pointerClick(targetLayer);
    const scriptStart = await scriptTime();
    await measure('selection', async () => {
      await selectTarget();
      await selected.waitFor();
      await width.waitFor();
      await rendered();
    });

    current.selectionScript = (await scriptTime()) - scriptStart;

    const filter = page.getByRole('searchbox', { name: 'Filter layers' });
    await filter.focus();
    await measure('layerSearch', async () => {
      await page.keyboard.insertText('Record 1199');
      await layer('Record 1199').waitFor();
      await targetLayer.waitFor({ state: 'detached' });
      await rendered();
    });
    await filter.fill('');
    await selected.waitFor();
    let catalogTiming;
    await measure('paletteSearch', async () => {
      const [response] = await Promise.all([
        page.waitForResponse(catalog),
        (async () => {
          await button('Command palette').click();
          await palette.getByRole('combobox').fill('部品 Card0599');
          await palette.getByRole('option').filter({ hasText: 'Card0599' }).waitFor();
          await rendered();
        })(),
      ]);
      assert.ok(response.ok());
      await response.finished();
      catalogTiming = response.request().timing();
    });
    const { requestStart, responseEnd } = catalogTiming;
    assert.ok(responseEnd > requestStart);
    current.catalogRoundTrip = responseEnd - requestStart;
    await page.keyboard.press('Escape');
    await palette.waitFor({ state: 'hidden' });

    await mode.selectOption('staged');
    await width.fill('96');
    await width.press('Enter');
    const reviewButton = button('Review changes');
    const openReview = await pointerClick(reviewButton);
    diffRoundTrip = undefined;
    await measure('diffDisplay', async () => {
      await openReview();
      await review.locator('pre').filter({ hasText: '96px' }).waitFor();
      await rendered();
    });
    assert.ok(diffRoundTrip > 0);
    current.diffRoundTrip = diffRoundTrip;
    assert.equal(await readSheet(), sheet);
    const apply = await pointerClick(
      review.getByRole('button', { name: 'Apply changes', exact: true }),
    );
    await measure('save', async () => {
      await apply();
      await reviewButton.waitFor({ state: 'detached' });
      await widthIs(96);
      assert.match(await readSheet(), /width:\s*96px/);
    });
    const undoSave = await pointerClick(undo);
    await measure('undo', async () => {
      await undoSave();
      await widthIs(80);
      assert.equal(await readSheet(), sheet);
    });
    await mode.selectOption('instant');
    if (!(await selected.count())) {
      await targetLayer.click();
      await selected.waitFor();
    }
  }

  for (let i = 0; i < trials; i++) {
    if (i > 0) {
      current = {};
      await measure('startup', async () => {
        await page.reload();
        await ready();
      });
    }

    checkSignal();
    await editCycle();
    const handle = button('Resize from the right edge').and(page.locator(':enabled'));
    const box = await handle.boundingBox();
    assert.ok(box);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.evaluate(() => {
      const trace = { timestamps: [], active: true };
      window.dragTrace = trace;
      requestAnimationFrame(function frame(timestamp) {
        trace.timestamps.push(timestamp);
        if (trace.active) requestAnimationFrame(frame);
      });
    });
    for (let step = 1; step <= 24; step++) {
      await page.mouse.move(x + step, y);
    }
    const timestamps = await page.evaluate(() => {
      window.dragTrace.active = false;
      const { timestamps } = window.dragTrace;
      delete window.dragTrace;
      return timestamps;
    });
    assert.ok(timestamps.length >= 2);
    current.dragFrame = timestamps.slice(1).map((value, j) => value - timestamps[j]);
    current.dragFps = (current.dragFrame.length * 1000) / (timestamps.at(-1) - timestamps[0]);
    await measure('dropSave', async () => {
      await page.mouse.up();
      assert.equal(
        await pollPreview(async () => (await readSheet()) !== sheet, Boolean, { timeout: 10000 }),
        true,
      );
      const actualWidth = (await readSheet()).match(/width:\s*([\d.]+)px/);
      assert.ok(Number(actualWidth?.[1]) > 80);
      await widthIs(Number(actualWidth[1]));
    });
    await undo.click();
    await widthIs(80);
    assert.equal(await readSheet(), sheet);
    await other.click();
    await targetLayer.click();
    await selected.waitFor();
    await chooseMenuItem(page, 'Watch AST');
    const drawer = page.getByRole('complementary', { name: 'Watch AST' });
    await drawer
      .locator('.watch-location')
      .getByText(/App\.tsx:/)
      .waitFor();
    const showGraph = await pointerClick(
      drawer.getByRole('button', { name: 'Dependencies', exact: true }),
    );
    await measure('graph', async () => {
      await showGraph();
      const graph = drawer.getByRole('region', { name: 'Dependencies' });
      await graph.getByRole('link', { name: 'style.css', exact: true }).waitFor();
      await graph.getByText(/\b1 rendered instances/).waitFor();
      await rendered();
    });
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    samples.push(current);
    console.error('Completed trial %d/%d', i + 1, trials);

    if (i === 0) heap = { first: await heapUsed() };
    if (i + 1 === Math.ceil(trials / 2)) heap.mid = await heapUsed();
  }
  heap.last = await heapUsed();

  if (editSoak) {
    // Warm the same selection and edit path before taking the baseline.
    checkSignal();
    current = {};
    await editCycle();
    const started = performance.now();
    async function checkpoint() {
      await rendered();
      editSoak.checkpoints.push({
        elapsedMs: performance.now() - started,
        cycles: editSoak.cycles,
        load: loadavg(),
        ...(await heapUsed()),
      });
      await writeReport();
      console.error('Edit soak checkpoint after %d cycles', editSoak.cycles);
    }
    await checkpoint();
    while (
      performance.now() - started < editSoak.requestedSeconds * 1000 ||
      editSoak.cycles === 0
    ) {
      checkSignal();
      await editCycle();
      editSoak.cycles++;
      assert.deepEqual(errors, []);
      if (
        performance.now() - started - editSoak.checkpoints.at(-1).elapsedMs >=
        checkpointSeconds * 1000
      ) {
        await checkpoint();
      }
    }
    // A second GC without another edit can skew the final heap reading.
    if (editSoak.checkpoints.at(-1).cycles !== editSoak.cycles) await checkpoint();
    checkSignal();
  }

  // An edit outside the editor must be visible on the next catalog request.
  const file = 'components/Card0599.tsx';
  const original = await readFile(join(root, file), 'utf8');
  await put(file, original.replaceAll('Card0599', 'Tile0599'));
  await button('Command palette').click();
  await palette.getByRole('combobox').fill('部品 Tile0599');
  await palette.getByRole('option').filter({ hasText: 'Tile0599' }).waitFor();
  await page.keyboard.press('Escape');
  await palette.waitFor({ state: 'hidden' });
  assert.equal(
    await readFile(join(root, file), 'utf8'),
    original.replaceAll('Card0599', 'Tile0599'),
  );

  // Compare the same active selection in one document after warming both rows.
  async function selectForSoak(name) {
    const next = layer(name);
    await next.click();
    await next.and(page.locator('[data-primary=true]')).waitFor();
  }
  await selectForSoak('Other target');
  await selectForSoak('Edit target');
  await rendered();
  const soakStart = performance.now();
  heap.checkpoints = [];
  heap.beforeSelectionSoak = await heapUsed();
  for (let i = 0; i < selectionSoakCount; i++) {
    checkSignal();
    await selectForSoak(i % 2 ? 'Edit target' : 'Other target');
    if ((i + 1) % 100 === 0 && i + 1 < selectionSoakCount) {
      await rendered();
      heap.checkpoints.push({ selections: i + 1, ...(await heapUsed()) });
      console.error('Completed %d/%d selections', i + 1, selectionSoakCount);
    }
  }
  await rendered();
  heap.afterSelectionSoak = await heapUsed();
  heap.soakMs = performance.now() - soakStart;
  assert.deepEqual(errors, []);
  checkSignal();
} catch (error) {
  failure = error;
} finally {
  for (const cleanup of [
    () => browser?.close(),
    () => editor?.stop(),
    () => vite?.close(),
    () => rm(root, { recursive: true, force: true }),
  ]) {
    try {
      await cleanup();
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  process.off('SIGINT', interrupt);
  process.off('SIGTERM', terminate);
}

if (editSoak) {
  editSoak.status = signal
    ? 'interrupted'
    : failure || cleanupErrors.length
      ? 'failed'
      : 'completed';
  if (failure) editSoak.error = String(failure);
  if (signal) editSoak.signal = signal;
  editSoak.cleanupErrors = cleanupErrors.map(String);
  await writeReport();
}
if (cleanupErrors.length) {
  throw new AggregateError(
    failure ? [failure, ...cleanupErrors] : cleanupErrors,
    'Benchmark cleanup failed',
  );
}
if (failure) throw failure;
checkSignal();
if (!editSoak) await writeReport();

function summarize(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const n = sorted.length;
  return {
    n,
    median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2,
    p95: sorted[Math.ceil(0.95 * n) - 1],
  };
}
function group(rows) {
  return Object.fromEntries(
    Object.keys(rows[0] ?? {}).map((key) => [key, summarize(rows.flatMap((row) => row[key]))]),
  );
}
async function writeReport() {
  const report = JSON.stringify(
    {
      environment: {
        revision: execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: repo,
          encoding: 'utf8',
        }).trim(),
        dist,
        os: [platform(), release(), arch()].join(' '),
        cpu: cpus()[0]?.model,
        logicalCpus: cpus().length,
        ramBytes: totalmem(),
        node: process.version,
        browser: browserVersion,
        loadBefore,
        loadAfter: loadavg(),
      },
      fixture: { componentCount, layerCount, trials, selectionSoakCount },
      first: group(samples.slice(0, 1)),
      repeat: group(samples.slice(1)),
      heap,
      samples,
      ...(editSoak ? { editSoak } : {}),
    },
    null,
    2,
  );
  if (editSoak) {
    const temporary = `${reportPath}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, report + '\n');
      await rename(temporary, reportPath);
    } finally {
      await rm(temporary, { force: true });
    }
  } else if (reportPath) {
    await writeFile(reportPath, report + '\n');
  } else {
    process.stdout.write(report + '\n');
  }
}
