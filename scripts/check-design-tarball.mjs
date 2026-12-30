import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

assert.equal(process.argv.length, 3, 'Usage: node scripts/check-design-tarball.mjs <package.tgz>');
const tarball = await realpath(process.argv[2]);
const consumer = await realpath(await mkdtemp(join(tmpdir(), 'tenaoshi-design-package-')));
try {
  await writeFile(
    join(consumer, 'package.json'),
    JSON.stringify({ private: true, type: 'module' }),
  );
  execFileSync(
    'npm',
    ['install', '--ignore-scripts', '--no-fund', '--no-audit', '--prefer-offline', tarball],
    {
      cwd: consumer,
      stdio: 'inherit',
      timeout: 180000,
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !/^npm_config_allow[-_]scripts$/i.test(key)),
      ),
    },
  );
  const resolve = createRequire(join(consumer, 'package.json')).resolve;
  const entry = await realpath(resolve('tenaoshi/vite-plugin'));
  assert.ok(
    entry.startsWith(join(consumer, 'node_modules', 'tenaoshi') + sep),
    'Expected installed plugin',
  );
  for (const script of ['validate-design-onboarding.mjs', 'validate-design-keyboard.mjs']) {
    const check = fileURLToPath(new URL(script, import.meta.url));
    execFileSync(process.execPath, [check], {
      cwd: consumer,
      stdio: 'inherit',
      timeout: 180000,
      env: {
        ...process.env,
        TENAOSHI_DESIGN_PLUGIN_URL: pathToFileURL(entry).href,
        TENAOSHI_BROWSER: 'chromium',
      },
    });
  }
} finally {
  await rm(consumer, { recursive: true, force: true });
}
