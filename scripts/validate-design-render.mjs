import assert from 'node:assert/strict';
import { realpath, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';

const responses = new Map([
  [
    '/api/config',
    {
      path: 'config.json',
      format: 'json',
      raw: '{"repos":[]}',
      revision: '1',
      schema: {
        type: 'object',
        properties: { repos: { type: 'array', items: { type: 'string' } } },
      },
    },
  ],
  ['/api/preview', { result: null }],
  ['/api/doctor', { result: null }],
  ['/api/gh/repos', { available: false }],
  ['/v1/session', { email: 'test@example.invalid' }],
  ['/v1/projects', { projects: [] }],
]);

// Compile tracked application files without loading a project's build config or environment.
async function bundle(input, changes, svelte) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tenaoshi-design-')));
  try {
    const modules = join(input.cwd, svelte ? 'ui' : 'packages/fumiiro', 'node_modules');
    await symlink(modules, join(root, 'node_modules'), 'dir');
    for (const path of input.paths) {
      const file = basename(path);
      assert.equal(path, (svelte ? 'ui/src/' : 'packages/fumiiro/src/studio/') + file);
      await writeFile(
        join(root, file),
        changes.find((c) => c.file === path)?.content ?? input.read(path),
        { flag: 'wx' },
      );
    }
    const entry = svelte ? 'main.ts' : 'main.tsx';
    await writeFile(
      join(root, 'index.html'),
      '<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/' +
        entry +
        '"></script></body></html>',
    );
    const plugins = svelte
      ? [
          (await import(join(modules, '@sveltejs/vite-plugin-svelte/src/index.js'))).svelte({
            configFile: false,
          }),
        ]
      : [];
    const result = await build({
      root,
      plugins,
      esbuild: { jsx: 'automatic' },
      configFile: false,
      envFile: false,
      logLevel: 'error',
      resolve: { alias: { '@internal/ui': join(root, 'visual-json-internal.ts') } },
      build: { write: false, minify: false },
    });
    return new Map(
      result.output.map((item) => [
        '/' + item.fileName,
        item.type === 'chunk' ? item.code : item.source,
      ]),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function capture(browser, assets, svelte, width) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://project.invalid') return route.abort();
    const path = url.pathname;
    if (responses.has(path)) return route.fulfill({ json: responses.get(path) });
    const body = assets.get(path);
    if (body === undefined) {
      errors.push(path);
      return route.abort();
    }
    const contentType = path.endsWith('.html')
      ? 'text/html'
      : path.endsWith('.css')
        ? 'text/css'
        : path.endsWith('.js')
          ? 'text/javascript'
          : 'application/octet-stream';
    return route.fulfill({ body, contentType });
  });
  try {
    // Config triggers a preview and then a separate doctor/repository load.
    const requests = svelte ? ['/api/preview', '/api/gh/repos'] : ['/v1/projects'];
    await Promise.all([
      ...requests.map((path) =>
        page.waitForResponse('**' + path, { timeout: 10000 }).then((r) => r.finished()),
      ),
      page.goto('http://project.invalid/index.html'),
    ]);
    await page.locator(svelte ? '.config-path' : '.guide').waitFor({ timeout: 6000 });
    if (svelte) {
      await page.getByText('config.json', { exact: true }).first().waitFor({ timeout: 6000 });
      await page.locator('.json-editor').first().waitFor({ timeout: 10000 });
      await page.locator('button[aria-label="Reload"]:enabled').waitFor();
      await page.locator('button[aria-label="Refresh workspace plan"]').waitFor();
      await page
        .locator('button[aria-label="Refresh GitHub repositories"]')
        .waitFor({ state: 'attached' });
    }
    await page.evaluate(() => document.fonts.ready);
    const shot = () => page.screenshot({ animations: 'disabled', caret: 'hide', fullPage: true });
    async function stableShot() {
      let last = await shot();
      for (let i = 0; i < 5; i++) {
        const current = await shot();
        if (current.equals(last)) return current;
        last = current;
      }
      throw Error('Unstable rendering before comparison');
    }
    const images = [await stableShot()];
    if (svelte) {
      await page.getByRole('button', { name: 'Raw', exact: true }).click({ timeout: 5000 });
      await page.locator('.raw-editor').waitFor();
      images.push(await stableShot());
    }
    assert.deepEqual(errors, []);
    await page.addStyleTag({ content: 'body { filter: invert(1) !important }' });
    assert.ok(!(await shot()).equals(images.at(-1)), 'Expected a visible control change');
    return images;
  } catch (e) {
    console.error(errors);
    throw e;
  } finally {
    await page.close();
  }
}
export async function compare(input, changes) {
  const svelte = input.name === 'ghq-sector';
  const before = await bundle(input, [], svelte);
  const after = await bundle(input, changes, svelte);
  const css = (assets) =>
    [...assets]
      .filter(([key]) => key.endsWith('.css'))
      .map(([, text]) => String(text))
      .join('\n');
  assert.ok(
    css(before).length && css(after).length && css(before) !== css(after),
    'Migration must change the built CSS',
  );
  const browser = await chromium.launch();
  try {
    for (const width of [390, 1440]) {
      const a = await capture(browser, before, svelte, width);
      const b = await capture(browser, after, svelte, width);
      const control = await capture(browser, before, svelte, width);
      assert.ok(
        a.every((img, i) => img.equals(control[i])),
        'Unchanged source rendered inconsistently',
      );
      if (!a.every((img, i) => img.equals(b[i]))) process.exitCode = 1;
      console.log(
        input.name,
        width,
        'identical PNGs',
        a.map((img, i) => img.equals(b[i])),
      );
    }
  } finally {
    await browser.close();
  }
}
