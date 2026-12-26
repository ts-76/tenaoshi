import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { parse } from 'semver';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import manifest from '../package.json' with { type: 'json' };
import releaseNotes from '../packages/overlay/src/react-editor/release-notes.json' with { type: 'json' };

const root = await mkdtemp(join(tmpdir(), 'tenaoshi-whats-new-'));
const cache = await mkdtemp(join(tmpdir(), 'tenaoshi-whats-new-cache-'));
process.env.TENAOSHI_ANNOTATION_STATE_DIR = join(root, 'annotation-state');
process.env.XDG_CACHE_HOME = cache;
const liveFetch = globalThis.fetch;
const latest = 'https://registry.npmjs.org/tenaoshi/latest';
const next = 'https://registry.npmjs.org/tenaoshi/next';
const history = 'https://registry.npmjs.org/tenaoshi';
const tagRoot = 'https://raw.githubusercontent.com/ts-76/tenaoshi/refs/tags/v';
const tagPath = '/packages/overlay/src/react-editor/release-notes.json';
const { major, minor, patch } = parse(manifest.version);
const future = `${major}.${minor + 1}.0`;
const backport = `${major}.${minor}.${patch + 1}`;
const missingFuture = `${major}.${minor}.${patch + 2}`;
const repo = 'https://api.github.com/repos/ts-76/tenaoshi';
const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const outbound = [];
let rateLimited = false;
let publishFuture = false;
let historyUnavailable = false;
globalThis.fetch = async (url, options) => {
  if (typeof url !== 'string' || !url.startsWith('https://')) return liveFetch(url, options);
  outbound.push(url);
  assert.equal(options.redirect, 'error');
  assert.deepEqual(options.headers, {
    Accept: url === history ? 'application/vnd.npm.install-v1+json' : 'application/json',
  });
  if (rateLimited) return new Response(null, { status: 429 });
  if (url === history) {
    if (historyUnavailable) return new Response(null, { status: 503 });
    return Response.json({
      name: 'tenaoshi',
      versions: Object.fromEntries(
        [
          '0.1.0',
          '0.1.1',
          '0.1.2',
          manifest.version,
          '0.3.0-beta.1',
          ...(publishFuture ? [future, backport, missingFuture] : []),
        ].map((version) => [version, {}]),
      ),
    });
  }
  if (url === latest || url === next) {
    return Response.json({
      name: 'tenaoshi',
      version: url === latest ? (publishFuture ? future : manifest.version) : '0.3.0-beta.1',
      repository: { url: 'git+https://github.com/ts-76/tenaoshi.git' },
      gitHead: base,
    });
  }
  if (url === tagRoot + future + tagPath) {
    return Response.json({
      headings: releaseNotes.headings,
      releases: [
        {
          version: future,
          date: '2027-01-01',
          notes: {
            breaking: [
              { en: 'Rename the preview option.', ja: 'プレビューの設定名を変更します。', prs: [] },
            ],
            fixes: [
              {
                en: 'Migrate the preview settings before restarting.',
                ja: '再起動する前にプレビュー設定を移行してください。',
                prs: [],
                migration: true,
                targets: ['next'],
              },
            ],
          },
        },
      ],
    });
  }
  if (url === tagRoot + backport + tagPath) {
    return Response.json({
      headings: releaseNotes.headings,
      releases: [
        {
          version: backport,
          date: '2027-01-02',
          notes: {
            breaking: [
              {
                en: 'Remove the old stylesheet option.',
                ja: '旧スタイル設定を削除します。',
                prs: [],
              },
            ],
          },
        },
      ],
    });
  }
  if (url === tagRoot + missingFuture + tagPath || url === tagRoot + '0.3.0-beta.1' + tagPath)
    return new Response(null, { status: 404 });
  if (url === repo + '/git/ref/heads/main') return Response.json({ object: { sha: head } });
  assert.equal(url, repo + '/compare/' + base + '...' + head + '?per_page=1');
  return Response.json({ status: 'ahead', ahead_by: 3, behind_by: 0 });
};
let app, editor, browser;
try {
  await writeFile(join(root, 'index.html'), '<!doctype html><p>Release notes fixture</p>');
  app = await createServer({
    root,
    configFile: false,
    server: { host: '127.0.0.1', port: 0 },
  });
  await app.listen();
  editor = new TenaoshiServer(0, app.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch({ channel: 'chromium' });
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1500, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const origin = 'http://127.0.0.1:' + editor.server.address().port;
  const updatesPath = '/__tenaoshi/api/updates';
  assert.equal(
    (await fetch(origin + updatesPath + '?mode=manual', { method: 'POST' })).status,
    403,
  );
  assert.deepEqual(outbound, [], 'A request without the editor session cannot trigger a lookup');
  const trigger = page.getByRole('button', { name: /^What's New/ });
  const dialog = page.getByRole('dialog', { name: "What's New", exact: true });
  const version = dialog.getByRole('combobox', { name: 'Release', exact: true });

  await page.goto(origin);
  await page
    .getByRole('button', {
      name: `What's New · Unread ${releaseNotes.releases.length}`,
      exact: true,
    })
    .click();
  assert.equal(await version.inputValue(), manifest.version);
  assert.equal(await version.locator('option').first().getAttribute('value'), manifest.version);
  assert.match(await version.locator('option:checked').textContent(), /Running$/);
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  assert.equal(await close.evaluate((element) => document.activeElement === element), true);
  const zoomShortcutAllowed = await close.evaluate((element) =>
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key: '=', ctrlKey: true, bubbles: true, cancelable: true }),
    ),
  );
  assert.equal(zoomShortcutAllowed, true, 'The modal leaves the browser zoom shortcut available');

  await version.selectOption('0.2.0');
  await dialog.getByRole('heading', { name: 'Breaking changes' }).waitFor();
  assert.equal(
    await dialog.locator('.whats-new-version time').getAttribute('datetime'),
    '2026-12-24',
  );
  await dialog.getByRole('button', { name: 'Open Annotations' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: 'Annotations', selected: true }).waitFor();

  await trigger.click();
  await version.selectOption('0.1.1');
  await dialog.getByText(/Initial Tenaoshi release, based on Glide 2.0.4/).waitFor();
  assert.equal(
    await dialog.locator('.whats-new-version time').getAttribute('datetime'),
    '2026-12-14',
  );
  assert.equal(await dialog.getByRole('button', { name: 'Open Annotations' }).count(), 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await trigger.evaluate((element) => document.activeElement === element), true);

  await page.reload();
  await trigger.click();
  for (const read of new Set([manifest.version, '0.2.0', '0.1.1'])) {
    assert.doesNotMatch(await version.locator(`option[value="${read}"]`).textContent(), /Unread/);
  }
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('combobox', { name: 'Editor language' }).selectOption('ja');

  await context.setOffline(true);
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  await page.setViewportSize({ width: 320, height: 720 });
  // Wait for React to commit the compact toolbar after the media query changes.
  await page.locator('[data-compact="true"] .workbench-header').waitFor();
  assert.ok(
    await page
      .locator('.workbench-header')
      .evaluate(
        (header) =>
          header.scrollWidth <= header.clientWidth && header.scrollHeight <= header.clientHeight,
      ),
    'Editor controls fit in the 320 px header',
  );
  await page.getByRole('button', { name: /^リリース履歴/ }).click();
  const japanese = page.getByRole('dialog', { name: 'リリース履歴', exact: true });
  const japaneseVersion = japanese.getByRole('combobox', { name: 'リリース', exact: true });
  await japaneseVersion.selectOption('0.2.0');
  await japanese.getByRole('heading', { name: '破壊的変更' }).waitFor();
  await japanese.getByText(/最近の MCP の操作/).waitFor();
  await japanese.getByText('#216', { exact: true }).waitFor();
  await japaneseVersion.selectOption('0.1.1');
  await japanese.getByText(/Tenaoshi の初回リリース/).waitFor();

  await context.setOffline(false);
  await page.route(origin + '/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /(<script id="editor-config" type="application\/json">)(.*?)(<\/script>)/,
      (_, start, json, end) => {
        const { annotationsUrl, ...config } = JSON.parse(json);
        assert.ok(annotationsUrl, 'The fixture initially supports the Annotations shortcut');
        return start + JSON.stringify(config).replaceAll('<', '\\u003c') + end;
      },
    );
    await route.fulfill({ response, body });
  });
  await page.reload();
  await page.getByRole('button', { name: /^リリース履歴/ }).click();
  await japaneseVersion.selectOption('0.2.0');
  const plainNote = japanese.getByRole('listitem').filter({ hasText: '最近の MCP の操作' });
  await plainNote.waitFor();
  assert.equal(await plainNote.getByRole('button').count(), 0);
  assert.equal(await plainNote.getByRole('link').count(), 0);

  console.log(
    'PASS: bundled English and Japanese release notes, offline reading, read persistence, and shortcuts.',
  );

  await japanese.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('combobox', { name: '表示言語' }).selectOption('en');
  const installed = join(root, 'node_modules', 'tenaoshi');
  await mkdir(installed, { recursive: true });
  await writeFile(
    join(installed, 'package.json'),
    JSON.stringify({ name: 'tenaoshi', version: '0.1.0' }),
  );
  await trigger.click();
  await dialog.locator('.update-notice summary').click();
  const updatePanel = dialog.locator('.update-notice');
  await updatePanel.locator('dl').getByText('Restart required', { exact: true }).waitFor();
  await updatePanel.getByText('Update available', { exact: true }).waitFor();
  await updatePanel.getByText('Unpublished changes', { exact: true }).waitFor();
  const build = JSON.parse(
    await readFile(new URL('../dist/build-info.json', import.meta.url), 'utf8'),
  );
  if (build.sha) await updatePanel.getByText(build.sha, { exact: true }).waitFor();
  assert.equal(
    outbound.filter((url) => url === latest).length,
    1,
    'Automatic checks use the cache',
  );
  assert.equal(outbound.includes(next), false, 'Preview is opt-in');

  const other = await context.newPage();
  const otherInitialCheck = other.waitForResponse((response) =>
    response.url().includes(updatesPath + '?mode=auto&preview=0'),
  );
  await other.goto(origin);
  assert.equal((await otherInitialCheck).status(), 200);
  await other.getByRole('button', { name: /^What's New/ }).click();
  const otherPanel = other
    .getByRole('dialog', { name: "What's New", exact: true })
    .locator('.update-notice');
  await otherPanel.locator('summary').click();
  assert.equal(
    await otherPanel.getByRole('checkbox', { name: 'Check automatically' }).isChecked(),
    true,
  );

  const automatic = updatePanel.getByRole('checkbox', { name: 'Check automatically' });
  const otherLocal = other.waitForResponse((response) =>
    response.url().includes(updatesPath + '?mode=local&preview=0'),
  );
  await automatic.uncheck();
  assert.equal((await otherLocal).status(), 200);
  await otherPanel.getByRole('checkbox', { name: 'Check automatically', checked: false }).waitFor();
  const otherPreview = other.waitForResponse((response) =>
    response.url().includes(updatesPath + '?mode=local&preview=1'),
  );
  await updatePanel.getByRole('checkbox', { name: 'Use preview channel (next)' }).check();
  assert.equal((await otherPreview).status(), 200);
  await otherPanel
    .getByRole('checkbox', { name: 'Use preview channel (next)', checked: true })
    .waitFor();
  assert.equal(outbound.filter((url) => url === latest).length, 1);
  assert.equal(
    outbound.includes(next),
    false,
    'Syncing the preview choice leaves automatic checks disabled',
  );
  await other.close();

  const checkNow = updatePanel.getByRole('button', { name: 'Check now' });
  const manual = page.waitForResponse((response) =>
    response.url().includes(updatesPath + '?mode=manual&preview=1'),
  );
  await checkNow.click();
  const manualResult = await manual;
  assert.equal(manualResult.status(), 200);
  assert.equal((await manualResult.json()).next.value.version, '0.3.0-beta.1');
  const previewVersion = updatePanel.locator('dt:text-is("npm next") + dd');
  await previewVersion.filter({ hasText: /^v0\.3\.0-beta\.1(?!\d)/ }).waitFor();
  assert.equal(outbound.filter((url) => url === next).length, 1);
  assert.equal(
    outbound.filter((url) => url === latest).length,
    2,
    'Manual checks bypass the cache',
  );

  rateLimited = true;
  await checkNow.click();
  await updatePanel
    .getByText(/^Previous result /)
    .first()
    .waitFor();
  assert.equal(await updatePanel.getByText(/^Previous result /).count(), 3);
  assert.match(await previewVersion.textContent(), /^v0\.3\.0-beta\.1(?!\d)/);
  const previousCount = outbound.length;
  const local = page.waitForResponse((response) =>
    response.url().includes(updatesPath + '?mode=local'),
  );
  await page.reload();
  assert.equal((await local).status(), 200);
  await trigger.click();
  await dialog.locator('.update-notice summary').click();
  assert.equal(await automatic.isChecked(), false);
  assert.equal(
    await updatePanel.getByRole('checkbox', { name: 'Use preview channel (next)' }).isChecked(),
    true,
  );
  assert.equal(outbound.length, previousCount, 'Disabled automatic checks survive reload');
  console.log(
    'PASS: running and installed updates, opt-in preview, cross-tab preferences, cache, manual refresh and stale results in Chromium.',
  );

  const projectManifest = join(root, 'package.json');
  await writeFile(projectManifest, JSON.stringify({ devDependencies: { vite: '^6.0.0' } }));
  // Keep the built editor, endpoint, publication cache and project scan live. Give the
  // editor the running identity of an older consumer so it can show two bundled releases.
  await page.route(origin + updatesPath + '?*', async (route) => {
    const response = await route.fetch();
    const report = await response.json();
    await route.fulfill({
      response,
      json: { ...report, running: { ...report.running, version: '0.1.0' } },
    });
  });
  async function refreshMigration() {
    const result = page.waitForResponse((response) =>
      response.url().includes(updatesPath + '?mode=manual'),
    );
    await checkNow.click();
    return (await result).json();
  }
  await updatePanel.getByRole('checkbox', { name: 'Use preview channel (next)' }).uncheck();
  rateLimited = false;
  assert.deepEqual((await refreshMigration()).projectTechnologies, ['vite']);
  await dialog.getByRole('button', { name: 'Upgrade guide' }).click();
  const target = dialog.getByRole('combobox', { name: 'Update to' });
  await target.locator('option[value="0.1.2"]').waitFor({ state: 'attached' });
  assert.equal(await target.inputValue(), manifest.version);
  assert.equal(await target.locator('option[value="0.1.0"]').count(), 0);
  const required = dialog.getByRole('region', { name: 'Required changes' });
  const otherNotes = dialog.getByRole('region', { name: 'Other changes' });
  const breaking = required.getByText(/Renamed the development-only source attributes/);
  const migration = required.getByText(/Configure .*remoteAccess/);
  const restart = required.getByText(/Stop and start the app’s development server/);
  const showAll = dialog.getByRole('checkbox', { name: 'Show all changes' });
  const tailwind = otherNotes.getByText(/Edit Tailwind motion definitions/);
  const mcp = otherNotes.getByText(/See recent MCP activity/);
  const setup = otherNotes.getByText(/can preview and apply the Vite plugin setup/);
  await dialog.getByText('Release notes unavailable · v0.1.2', { exact: true }).waitFor();
  await otherNotes.getByText(/Initial Tenaoshi release/).waitFor();
  await setup.waitFor();
  await breaking.waitFor();
  await migration.waitFor();
  await restart.waitFor();
  assert.equal(await tailwind.count(), 0);
  assert.equal(await mcp.count(), 0);
  await showAll.check();
  await tailwind.waitFor();
  await mcp.waitFor();
  await breaking.waitFor();
  await migration.waitFor();
  await restart.waitFor();
  await showAll.uncheck();
  await target.selectOption('0.1.2');
  await otherNotes.getByText(/Initial Tenaoshi release/).waitFor();
  assert.equal(await breaking.count(), 0, 'Updates only include releases up to the destination');
  await restart.waitFor();
  await target.selectOption(manifest.version);
  await breaking.waitFor();
  await migration.waitFor();

  await writeFile(
    projectManifest,
    JSON.stringify({ dependencies: { next: '^16.0.0', tailwindcss: '^4.0.0' } }),
  );
  assert.deepEqual((await refreshMigration()).projectTechnologies, ['next', 'tailwind']);
  await otherNotes.getByText('Local signals · Next.js, Tailwind', { exact: true }).waitFor();
  await tailwind.waitFor();
  assert.equal(await mcp.count(), 0);
  await writeFile(join(root, '.mcp.json'), '{}');
  assert.deepEqual((await refreshMigration()).projectTechnologies, ['next', 'tailwind', 'mcp']);
  await mcp.waitFor();
  await breaking.waitFor();

  await writeFile(projectManifest, 'invalid package.json');
  await rm(join(root, '.mcp.json'));
  assert.deepEqual((await refreshMigration()).projectTechnologies, []);
  await otherNotes.getByText(/^Unverified · Vite, Astro, Next.js, Tailwind, MCP/).waitFor();
  assert.equal(await showAll.isChecked(), true);
  await setup.waitFor();
  await tailwind.waitFor();
  await mcp.waitFor();
  await breaking.waitFor();
  await migration.waitFor();
  await restart.waitFor();

  rateLimited = true;
  await refreshMigration();
  await dialog.getByText('The published version list is from a previous check.').waitFor();
  await dialog.getByText('Could not verify that the release history is complete.').waitFor();
  await dialog.getByText('Release notes unavailable · v0.1.2', { exact: true }).waitFor();
  await breaking.waitFor();
  await migration.waitFor();
  assert.equal(
    await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth),
    true,
    'The upgrade guide fits the 320 px viewport',
  );
  console.log(
    'PASS: upgrade ranges, local project signals, all changes, missing and stale history, and required actions in Chromium.',
  );

  await page.unroute(origin + updatesPath + '?*');
  await writeFile(projectManifest, JSON.stringify({ devDependencies: { vite: '^6.0.0' } }));
  rateLimited = false;
  publishFuture = true;
  historyUnavailable = true;
  const futureReport = await refreshMigration();
  assert.equal(futureReport.running.version, manifest.version);
  assert.equal(futureReport.history.value.includes(future), false);
  assert.equal(futureReport.history.previous, true);
  assert.equal(releaseNotes.releases[0].version, manifest.version);
  assert.ok(releaseNotes.releases.every(({ version }) => version !== future));
  const futureBreaking = required.getByText('Rename the preview option.', { exact: true });
  const futureMigration = required.getByText('Migrate the preview settings before restarting.', {
    exact: true,
  });
  const backportBreaking = required.getByText('Remove the old stylesheet option.', { exact: true });
  await futureBreaking.waitFor();
  await futureMigration.waitFor();
  await dialog.getByText('Could not verify that the release history is complete.').waitFor();
  assert.equal(await target.inputValue(), future);
  assert.equal(await backportBreaking.count(), 0);

  historyUnavailable = false;
  await refreshMigration();
  await backportBreaking.waitFor();
  assert.equal(await target.inputValue(), future);
  assert.equal(await showAll.isChecked(), false);
  assert.equal(await breaking.count(), 0);
  await dialog
    .getByText(`Release notes unavailable · v${missingFuture}`, { exact: true })
    .waitFor();
  await target.selectOption(backport);
  await backportBreaking.waitFor();
  assert.equal(await futureBreaking.count(), 0);
  await target.selectOption(future);

  rateLimited = true;
  await refreshMigration();
  await dialog.getByText('Some release notes are from a previous check.').waitFor();
  await futureBreaking.waitFor();
  await futureMigration.waitFor();
  await restart.waitFor();
  console.log(
    'PASS: an unmodified running editor shows required notes from newer publication tags and keeps cached notes after a network failure.',
  );
} finally {
  globalThis.fetch = liveFetch;
  await browser?.close();
  await editor?.stop();
  await app?.close();
  await rm(root, { recursive: true, force: true });
  await rm(cache, { recursive: true, force: true });
}
