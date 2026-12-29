import { execFileSync } from 'node:child_process';
import {
  accessSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import {
  prepare,
  repo,
  setups,
  useMixedComponent,
  useNuxtRoot,
  usePageStylesheet,
} from './dashboard/fixtures.mjs';
import {
  verifySsrProduction,
  verifyNextProduction,
  verifyProduction,
  verifySetup,
} from './dashboard/production.mjs';
import { withServers } from './dashboard/servers.mjs';
import { verifyDashboard } from './dashboard/verify.mjs';

import { dynamicFixture, checkDynamic } from './dashboard/dynamic.mjs';
import { installPacked, upstreamFixture, checkUpstream } from './dashboard/upstream.mjs';
import { islandFixture, checkIslands } from './dashboard/islands.mjs';
import { configureRoutes, checkRoutes } from './dashboard/roots.mjs';
const engines = { chromium, firefox, webkit };
const engine = process.env.TENAOSHI_DASHBOARD_BROWSER ?? 'chromium';
if (!Object.hasOwn(engines, engine)) throw new Error('Unsupported dashboard browser: ' + engine);
const requested = process.argv.slice(2);
const manual = requested[0] === '--manual';
if (manual && requested.length !== 2) throw new Error('Pass --manual followed by one app.');
const upstream = requested[0] === '--upstream';
const routes = ['--base', '--layout'].includes(requested[0]) ? requested[0] : undefined;
const dynamic = requested[0] === '--dynamic';
const modern = requested[0] === '--compat-vite8';
const compat = modern || requested[0] === '--compat';
const scenario = compat || manual || upstream || dynamic || routes;
if (scenario) requested.shift();
const routedNames = ['next', 'nuxt', 'sveltekit', 'solidstart'];
const matrix = ['react', 'vue', 'svelte', 'astro', 'solid', ...routedNames];
const names = requested.length
  ? [...new Set(requested)]
  : compat
    ? matrix
    : routes
      ? routedNames
      : scenario
        ? ['vue', 'svelte', 'solid', 'astro']
        : Object.keys(setups);
if (
  names.some(
    (name) =>
      !Object.hasOwn(setups, name) ||
      (compat && !matrix.includes(name)) ||
      (routes && !routedNames.includes(name)) ||
      ((dynamic || upstream) && !['vue', 'svelte', 'solid', 'astro'].includes(name)),
  )
) {
  throw new Error('Expected one or more of ' + Object.keys(setups).join(', '));
}
for (const file of ['cli.js', 'vite-plugin.js', 'next-loader.cjs'])
  accessSync(join(repo, 'dist', file));

const root = realpathSync(mkdtempSync(join(tmpdir(), 'tenaoshi-dashboard-')));
const controller = new AbortController();
let browser;
function interrupt() {
  controller.abort();
  void browser?.close();
}
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
try {
  const projects = prepare(root, names, modern);
  console.log('Installing frozen dashboard dependencies on', process.version, names);
  execFileSync('vp', ['install', '--frozen-lockfile'], {
    cwd: root,
    stdio: 'inherit',
    timeout: 180000,
  });
  // Resolve the public plugin and loader exports from this checkout's build.
  symlinkSync(
    upstream ? installPacked(root) : repo,
    join(root, 'node_modules/tenaoshi'),
    'junction',
  );
  if (manual) {
    const [project] = projects;
    if (project.name === 'nuxt') useNuxtRoot({ ...project, srcDir: 'app' });
    if (project.island) islandFixture(project);
    await withServers(project, controller.signal, async (url, editor) => {
      console.log('Temporary sources:', project.app, '\nApp:', url, '\nEditor:', editor);
      const input = createInterface({ input: process.stdin, output: process.stdout });
      input.on('SIGINT', interrupt);
      try {
        await input.question('Press Enter to stop and discard the copy. ', {
          signal: controller.signal,
        });
      } finally {
        input.close();
      }
    });
  } else await runChecks(projects);
} finally {
  try {
    await browser?.close();
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function runChecks(projects) {
  // macOS Nightly can fail at startup if a user has never opened Firefox.
  const isolated = engine === 'firefox' && process.platform === 'darwin';
  const home = join(root, 'browser-home');
  // Create these first so macOS does not add deny-delete ACLs to the temporary home.
  if (isolated) {
    for (const path of ['Library/Application Support/Firefox/Profiles', 'Documents', 'Downloads'])
      mkdirSync(join(home, path), { recursive: true });
  }
  browser = await engines[engine].launch({
    handleSIGINT: false,
    handleSIGTERM: false,
    env: isolated
      ? { ...process.env, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home }
      : undefined,
  });
  console.log('Dashboard runtime:', process.version, engine, browser.version());
  for (const project of projects.flatMap((app) =>
    compat && app.name === 'next'
      ? [app, { ...app, turbo: true }]
      : compat && app.name === 'nuxt'
        ? [{ ...app, srcDir: 'app' }]
        : scenario
          ? [app]
          : app.name === 'next'
            ? [app, { ...app, turbo: true }, { ...app, pageStylesheet: true }]
            : app.name === 'nuxt'
              ? ['app', 'src/', '.'].map((srcDir) => ({ ...app, srcDir }))
              : ['solid', 'solidstart'].includes(app.name)
                ? [app, { ...app, tsx: true }]
                : ['vue', 'svelte'].includes(app.name)
                  ? [app, { ...app, mixed: true }]
                  : [app],
  )) {
    controller.signal.throwIfAborted();
    const label = project.srcDir
      ? 'nuxt (' + project.srcDir + ')'
      : project.turbo
        ? 'next (Turbopack)'
        : project.pageStylesheet
          ? 'next (page CSS only)'
          : project.tsx
            ? project.name + ' (TSX)'
            : project.name + (project.mixed ? ' (same component)' : '');
    console.log('Checking dashboard:', label);
    let phase = 'setup';
    try {
      if (project.srcDir) useNuxtRoot(project);
      if (project.tsx) {
        for (const field of ['target', 'details']) {
          if (!project[field]) continue;
          const tsx = project[field].replace(/\.jsx$/, '.tsx');
          renameSync(project[field], tsx);
          project[field] = tsx;
        }
      }
      if (project.pageStylesheet) usePageStylesheet(project);
      if (project.mixed) project.target = useMixedComponent(project);
      if (project.island) islandFixture(project);
      if (routes) configureRoutes(project, routes);
      else if (upstream) upstreamFixture(project, root);
      else if (dynamic) dynamicFixture(project);
      else if (!project.cli) verifySetup(project);
      if (!scenario && (!project.cli || project.name === 'solidstart')) verifyProduction(project);
      phase = 'server startup';
      await withServers(project, controller.signal, async (url, editor) => {
        phase = 'browser';
        const page = await browser.newPage({
          locale: 'en-US',
          viewport: { width: 1560, height: 960 },
        });
        try {
          await (
            routes
              ? checkRoutes
              : project.island
                ? checkIslands
                : upstream
                  ? checkUpstream
                  : dynamic
                    ? checkDynamic
                    : verifyDashboard
          )(project, page, url, editor, { compat });
        } finally {
          await page.close();
        }
      });
      phase = 'production';
      if (project.turbo && !compat) verifyNextProduction(project);
      if (!scenario && (project.srcDir === 'app' || project.name === 'sveltekit'))
        await verifySsrProduction(project, browser, controller.signal);
    } catch (error) {
      console.error('FAIL:', label, phase, error);
      if (project.name === 'next') prepare(root, ['next']);
      process.exitCode = 1;
    }
  }
  controller.signal.throwIfAborted();
}
