import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { expect } from 'playwright/test';
import { withServers } from './servers.mjs';
import { repo } from './fixtures.mjs';

// The runner links the checkout after installing the frozen app packages.
// Declare that local dependency for doctor in the disposable app only.
export function verifySetup({ app, name }, verifyPreview = false) {
  const path = join(app, 'package.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  manifest.devDependencies = { ...manifest.devDependencies, tenaoshi: 'link:' + repo };
  writeFileSync(path, JSON.stringify(manifest));
  if (verifyPreview) {
    const config = join(app, name === 'astro' ? 'astro.config.mjs' : 'vite.config.mjs');
    const original = readFileSync(config, 'utf8');
    const without = original
      .replace("import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';\n", '')
      .replace(/tenaoshiSourceStamping\(\)(, )?/, '');
    assert.ok(!without.includes('tenaoshiSourceStamping'));
    writeFileSync(config, without);
    const setup = (...args) =>
      execFileSync(process.execPath, [join(repo, 'dist/cli.js'), 'setup', ...args], {
        cwd: app,
        encoding: 'utf8',
        timeout: 30000,
      });
    const canceled = execFileSync(process.execPath, [join(repo, 'dist/cli.js'), 'init'], {
      cwd: app,
      encoding: 'utf8',
      input: 'n\n',
      timeout: 30000,
    });
    assert.match(canceled, /Canceled. No project files changed/);
    assert.equal(readFileSync(config, 'utf8'), without);
    assert.equal(readFileSync(path, 'utf8'), JSON.stringify(manifest));
    const preview = setup();
    const hash = preview.match(/--apply ([a-f0-9]{64})/)?.[1];
    assert.ok(hash, preview);
    assert.equal(readFileSync(config, 'utf8'), without);
    assert.equal(setup(), preview);
    setup('--apply', hash);
    assert.equal(readFileSync(config, 'utf8'), original);
    assert.match(setup(), /found the plugin/);
    assert.equal(readFileSync(config, 'utf8'), original);
    console.log(name, 'PASS: cancellation, config preview, reviewed setup and idempotence');
  }
  execFileSync(process.execPath, [join(repo, 'dist/cli.js'), 'doctor'], {
    cwd: app,
    stdio: 'inherit',
    timeout: 30000,
  });
  console.log(name, 'PASS: doctor');
}

export function verifyProduction({ app, name }) {
  const entry = name.startsWith('astro') ? 'astro/bin/astro.mjs' : 'vite/bin/vite.js';
  execFileSync(process.execPath, [join(app, 'node_modules', entry), 'build'], {
    cwd: app,
    stdio: 'inherit',
    timeout: 120000,
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', ASTRO_DEV_BACKGROUND: '0' },
  });
  const out = join(app, 'dist');
  const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter(
    (entry) => entry.isFile() && /\.(?:html|[cm]?js|css)$/.test(entry.name),
  );
  if (name === 'solidstart') {
    assert.ok(
      files.some(
        (file) => join(file.parentPath, file.name) === join(out, 'server/entry-server.js'),
      ),
      'Missing SSR entry',
    );
    assert.ok(
      files.some(
        (file) =>
          file.parentPath.startsWith(join(out, 'client') + sep) && file.name.endsWith('.js'),
      ),
      'Missing client bundle',
    );
  } else {
    assert.ok(
      files.some((file) => file.name === 'index.html'),
      'Missing production page',
    );
  }
  for (const file of files) {
    const path = join(file.parentPath, file.name);
    const content = readFileSync(path, 'utf8');
    if (content.trim() || path.endsWith('.html')) assertClean(content, path);
  }
  console.log(name, 'PASS: production assets contain no editor markers');
}

export function verifyNextProduction({ app, turbo }) {
  execFileSync(
    process.execPath,
    [join(app, 'node_modules/next/dist/bin/next'), 'build', turbo ? '--turbopack' : '--webpack'],
    {
      cwd: app,
      stdio: 'inherit',
      timeout: 120000,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    },
  );
  for (const path of ['index', 'details']) {
    const html = readFileSync(join(app, '.next/server/app', path + '.html'), 'utf8');
    assert.match(html, /<h1>/);
    // Flight serializes the layout's undefined defer prop even when absent from the DOM.
    assert.doesNotMatch(html, /data-source(?:-revision)?[=\\"]|data-tenaoshi[\w-]*=|__tenaoshi/);
  }
  checkBundle(join(app, '.next/static'));
  console.log(
    'next',
    turbo ? 'Turbopack' : 'webpack',
    'PASS: production routes and client assets without editor stamps',
  );
}

export function assertClean(source, file) {
  assert.ok(source.trim(), file);
  assert.doesNotMatch(
    source,
    /data-source(?:-revision)?[="'\s:]|__tenaoshi|data-tenaoshi|tenaoshi:(?:hydrated|navigat|overlay|dom-tree)|tenaoshi\/vite-plugin|\/__tenaoshi\//i,
    file,
  );
}
export function checkBundle(dir) {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(
    (f) =>
      f.isFile() &&
      /\.(?:html|[cm]?js|css)$/.test(f.name) &&
      !f.parentPath.split(sep).includes('node_modules'),
  );
  let foundScript = false;
  for (const f of files) {
    const path = join(f.parentPath, f.name);
    const content = readFileSync(path, 'utf8');
    if (!content.trim()) continue;
    if (/\.[cm]?js$/.test(f.name)) foundScript = true;
    assertClean(content, path);
  }
  assert.ok(foundScript, 'Missing JavaScript in ' + dir);
}
export async function verifySsrProduction(project, browser, signal) {
  const { app, name } = project;
  const nuxt = name === 'nuxt';
  const entry = nuxt ? 'nuxt/bin/nuxt.mjs' : 'vite/bin/vite.js';
  const out = join(app, nuxt ? '.output' : 'build');
  execFileSync(process.execPath, [join(app, 'node_modules', entry), 'build'], {
    cwd: app,
    stdio: 'inherit',
    timeout: 180000,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      NUXT_TELEMETRY_DISABLED: '1',
      NITRO_PRESET: 'node-server',
    },
  });
  checkBundle(join(out, nuxt ? 'public' : 'client'));
  checkBundle(join(out, 'server'));
  const production = nuxt ? '.output/server/index.mjs' : 'build/index.js';
  assertClean(readFileSync(join(app, production), 'utf8'), production);
  await withServers({ ...project, production }, signal, async (url) => {
    const page = await browser.newPage();
    try {
      for (const route of ['/', '/details']) {
        const res = await page.request.get(url + route);
        assert.equal(res.status(), 200);
        const html = await res.text();
        assertClean(html, route);
        assert.ok(
          html.includes(route === '/' ? 'プロジェクト概要' : nuxt ? 'Details' : 'Same label'),
        );
      }
      await page.goto(url);
      await expect(page.locator('#overview h1')).toHaveText('プロジェクト概要');
      await page.getByRole('button', { name: '完了', exact: true }).click();
      await expect(page.locator('tbody tr:visible')).toHaveCount(1);
      const origin = await page.evaluate(() => performance.timeOrigin);
      await page.getByRole('link', { name: 'Details', exact: true }).click();
      await expect(page.locator(nuxt ? 'main h1' : '#details h2')).toHaveText(
        nuxt ? 'Details' : 'Same label',
      );
      assert.equal(await page.evaluate(() => performance.timeOrigin), origin);
      assertClean(await page.content(), '/details after navigation');
      console.log(name, 'PASS: production server, client, SSR HTML and navigation');
    } finally {
      await page.close();
    }
  });
}
