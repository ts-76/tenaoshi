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

document.body.append(<section><h1>Fixture heading</h1><small>Label</small></section>);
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
  await page.getByLabel('Editor appearance').selectOption('system');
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
  const direct = {
    name: 'apply_permitted_token',
    arguments: { label: '--accent · tokens.css:1', value: '#abcdef' },
  };
  await rpc('tools/call', direct, true);
  async function grantToken() {
    await page.getByRole('button', { name: 'Design tokens', exact: true }).click();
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
  await page.getByRole('button', { name: 'Design tokens', exact: true }).click();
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
    await page.getByRole('button', { name: 'Design tokens', exact: true }).click();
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
    await page.getByRole('button', { name: 'Design tokens', exact: true }).click();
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
    await page.getByRole('button', { name: 'Design tokens', exact: true }).click();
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
  const language = page.getByRole('combobox', { name: 'Editor language', exact: true });
  const japanese = page.getByRole('combobox', { name: '表示言語', exact: true });
  await language.selectOption('ja');
  assert.equal(
    await page.getByRole('textbox', { name: /^注釈/ }).inputValue(),
    'Could this section animate in?',
  );
  await page.getByRole('button', { name: '注釈を追加', exact: true }).click();
  await page.getByRole('button', { name: '依頼文をコピー（1件）' }).waitFor();
  await japanese.selectOption('en');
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
  await language.selectOption('ja');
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
  await japanese.selectOption('en');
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
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await heading.waitFor();
  assert.equal(await readFile(filename, 'utf8'), original);

  assert.equal(await readFile(tokensFile, 'utf8'), tokenCss);
  assert.deepEqual(await heading.evaluate(inspectHeading), beforeHeading);
  if (visualAcceptance) {
    await page.getByRole('button', { name: 'Annotation 2, Done', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Review changes', exact: true }).waitFor();
  }
  await captureAcceptance(page, 'proposal-undone');
  console.log('PASS: static JSX order, text and CSS comparison, close, apply and Undo');
  if (visualAcceptance) {
    assert.deepEqual(pageErrors, []);
    return;
  }
  runDiagnostics.step('remaining proposal and sharing regressions');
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
