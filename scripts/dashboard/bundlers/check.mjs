import { chromium, expect } from 'playwright/test';
import assert from 'node:assert/strict';
import {
  cpSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { withServers } from '../servers.mjs';
import { repo } from '../fixtures.mjs';
import { checkBundle } from '../production.mjs';

const read = (file) => readFileSync(file, 'utf8');
const dir = join(repo, 'scripts/dashboard');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'tenaoshi-bundlers-')));
const names = process.argv.slice(2);
let browser;
try {
  browser = await chromium.launch();
  for (const name of names.length ? names : ['rspack', 'rsbuild']) {
    assert.ok(['rspack', 'rsbuild'].includes(name));
    const app = join(root, name),
      src = join(app, 'src');
    const run = (command, args) =>
      execFileSync(command, args, { cwd: app, stdio: 'inherit', timeout: 120000 });
    cpSync(join(dir, 'shared/react'), src, { recursive: true });
    for (const file of ['projects.js', 'style.css'])
      cpSync(join(dir, 'shared', file), join(src, file));
    cpSync(join(dir, 'apps/react/src/main.jsx'), join(src, 'main.jsx'));
    for (const file of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'compiler.mjs'])
      cpSync(join(dir, 'bundlers', file), join(app, file));
    writeFileSync(
      join(app, 'index.html'),
      read(join(dir, 'shared/index.html')).replace(/<script.*<\/script>/, ''),
    );
    run('vp', ['install', '--frozen-lockfile', '--ignore-scripts']);
    symlinkSync(repo, join(app, 'node_modules/tenaoshi'), 'junction');
    run(process.execPath, ['compiler.mjs', name, 'production']);
    checkBundle(join(app, 'dist'));
    console.log(name, 'PASS: production');
    const files = ['Overview.jsx', 'style.css', 'App.jsx'];
    const state = () => files.map((file) => read(join(src, file)));
    const before = state();
    await withServers(
      { app, name, cli: true },
      new AbortController().signal,
      async (url, editor) => {
        const page = await browser.newPage({
          locale: 'en-US',
          viewport: { width: 1560, height: 960 },
        });
        page.setDefaultTimeout(12000);
        try {
          const frame = page.frameLocator('iframe[title="App preview"]');
          const h1 = frame.locator('#overview h1');
          const btn = (name) => page.getByRole('button', { name, exact: true });
          await page.goto(editor);
          await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
          const title = 'プロジェクト概要';
          await expect(h1).toHaveText(title);
          const origin = await h1.evaluate(() => performance.timeOrigin);
          const check = async () => {
            assert.equal(await h1.evaluate(() => performance.timeOrigin), origin);
            const [source] = state();
            const stamp = await h1.getAttribute('data-source');
            const [, line, column] = stamp.match(/^src\/Overview\.jsx:(\d+):(\d+):[\da-f]+$/);
            assert.ok(
              source
                .split('\n')
                [line - 1].slice(column - 1)
                .startsWith('<h1'),
            );
            await expect(h1).toHaveAttribute(
              'data-source-revision',
              createHash('sha256').update(source).digest('hex'),
            );
          };
          await check();
          const scripts = await frame
            .locator('script[src]')
            .evaluateAll((nodes) => nodes.map((node) => node.src));
          let mapped = false;
          for (const script of scripts) {
            const js = await page.request.get(script);
            const mapUrl = (await js.text()).match(/[/][/]# sourceMappingURL=(\S+)/)?.[1];
            if (!mapUrl || mapUrl.startsWith('data:')) continue;
            const map = await (await page.request.get(new URL(mapUrl, script).href)).json();
            if (map.sourcesContent?.includes(before[0])) mapped = true;
          }
          assert.ok(mapped, 'the development source map should include the authored Overview.jsx');
          await h1.click();
          const text = page.getByRole('textbox', { name: 'Text content', exact: true });
          await text.click();
          await text.fill('Revised');
          await btn('Apply text').click();
          await expect(h1).toHaveText('Revised', { timeout: 15000 });
          assert.deepEqual(state(), [before[0].replace(title, 'Revised'), ...before.slice(1)]);
          await check();
          await btn('Undo').click();
          await expect(h1).toHaveText(title, { timeout: 15000 });
          await check();
          assert.deepEqual(state(), before);
          console.log(name, 'PASS: source position, map, text and Undo via HMR');
          await h1.click();
          await page.getByLabel('Writeback mode').selectOption('staged');
          await page.getByRole('combobox', { name: 'Edit styles in', exact: true }).click();
          await page.getByRole('option', { name: 'New class in style.css', exact: true }).click();
          const width = page.getByRole('textbox', { name: 'Width', exact: true });
          await width.fill('241');
          await width.press('Enter');
          await btn('Review changes').click();
          await expect(page.locator('dialog pre,[role=dialog] pre')).toHaveCount(2);
          assert.deepEqual(state(), before);
          await btn('Apply changes').click();
          await expect(h1).toHaveCSS('width', '241px', { timeout: 15000 });
          await check();
          const added = await h1.getAttribute('class');
          assert.match(added, /^[a-z][\w-]*$/);
          assert.deepEqual(state(), [
            before[0].replace('<h1>', '<h1 className="' + added + '">'),
            before[1].replace('@media', '.' + added + ' {\n  width: 241px;\n}\n@media'),
            before[2],
          ]);
          await btn('Undo').click();
          await expect(h1).not.toHaveCSS('width', '241px', { timeout: 15000 });
          await check();
          assert.deepEqual(state(), before);
          console.log(name, 'PASS: class, stylesheet and Undo via HMR');
        } finally {
          await page.close();
        }
      },
    );
  }
} finally {
  await browser?.close();
  rmSync(root, { recursive: true, force: true });
}
