import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { repo } from './fixtures.mjs';

// The runner links the checkout after installing the frozen app packages.
// Declare that local dependency for doctor in the disposable app only.
export function verifySetup({ app, name }) {
  const path = join(app, 'package.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  manifest.devDependencies = { ...manifest.devDependencies, tenaoshi: 'link:' + repo };
  writeFileSync(path, JSON.stringify(manifest));
  execFileSync(process.execPath, [join(repo, 'dist/cli.js'), 'doctor'], {
    cwd: app,
    stdio: 'inherit',
    timeout: 30000,
  });
  console.log(name, 'PASS: doctor');
}

export function verifyProduction({ app, name }) {
  const entry =
    name === 'astro' || name === 'astro-react' ? 'astro/bin/astro.mjs' : 'vite/bin/vite.js';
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
    assert.doesNotMatch(
      readFileSync(path, 'utf8'),
      /data-source(?:-revision)?[="'\s:]|__tenaoshi|data-tenaoshi|tenaoshi:hydrated|tenaoshi:navigate|tenaoshi\/vite-plugin/i,
      path,
    );
  }
  console.log(name, 'PASS: production assets contain no editor markers');
}

export function verifyNextProduction({ app }) {
  execFileSync(
    process.execPath,
    [join(app, 'node_modules/next/dist/bin/next'), 'build', '--turbopack'],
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
  console.log('next PASS: production routes without editor stamps');
}
