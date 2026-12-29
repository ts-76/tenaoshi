import { structureFixture, checkStructure } from './dashboard/project-structure.mjs';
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

import { setupFixture } from './dashboard/framework-setup.mjs';
import { checkComponentStyles, componentStylesFixture } from './dashboard/component-styles.mjs';
import { dynamicClassesFixture, checkDynamicClasses } from './dashboard/dynamic-classes.mjs';
import {
  dimensionFixture,
  dynamicStylesFixture,
  checkDynamicStyles,
} from './dashboard/dynamic-styles.mjs';
import {
  constRowsFixture,
  rowsFixture,
  checkRows,
  dynamicFixture,
  checkDynamic,
} from './dashboard/dynamic.mjs';
import { installPacked, upstreamFixture, checkUpstream } from './dashboard/upstream.mjs';
import {
  islandFixture,
  checkIslands,
  islandStylesFixture,
  checkIslandStyles,
} from './dashboard/islands.mjs';
import { configureRoutes, checkRoutes } from './dashboard/roots.mjs';
import { projectRoutesFixture, checkProjectRoutes } from './dashboard/project-routes.mjs';
import { callerFixture, checkCaller } from './dashboard/caller.mjs';
import { classFixture, checkClasses } from './dashboard/shared-classes.mjs';
import { batchFixture, checkBatch } from './dashboard/component-batch.mjs';
import { mixedFixture, checkMixed } from './dashboard/mixed-text.mjs';
const engines = { chromium, firefox, webkit };
const engine = process.env.TENAOSHI_DASHBOARD_BROWSER ?? 'chromium';
if (!Object.hasOwn(engines, engine)) throw new Error('Unsupported dashboard browser: ' + engine);
const requested = process.argv.slice(2);
const mode = requested[0]?.startsWith('--') ? requested.shift() : undefined;
const manual = mode === '--manual';
const upstream = mode === '--upstream';
const frameworkSetup = mode === '--framework-setup';
const routes = frameworkSetup || mode === '--base' || mode === '--layout';
const lifecycle = mode?.match(/^--island-(idle|media|only)$/)?.[1];
const scoped = mode === '--scoped';
const setup = mode === '--setup';
const projectRoutes = mode === '--project-routes';
const dynamic = lifecycle
  ? {
      fixture: (project) => islandStylesFixture(Object.assign(project, { lifecycle })),
      check: checkIslandStyles,
    }
  : new Map([
      ['--shared-classes', { fixture: classFixture, check: checkClasses }],
      ['--component-batch', { fixture: batchFixture, check: checkBatch }],
      ['--mixed-text', { fixture: mixedFixture, check: checkMixed }],
      ['--project-structure', { fixture: structureFixture, check: checkStructure }],
      ['--caller', { fixture: callerFixture, check: checkCaller }],
      ['--project-routes', { fixture: projectRoutesFixture, check: checkProjectRoutes }],
      ['--island-styles', { fixture: islandStylesFixture, check: checkIslandStyles }],
      ['--const-rows', { fixture: constRowsFixture, check: checkRows }],
      ['--rows', { fixture: rowsFixture, check: checkRows }],
      ['--dynamic', { fixture: dynamicFixture, check: checkDynamic }],
      ['--dynamic-classes', { fixture: dynamicClassesFixture, check: checkDynamicClasses }],
      ['--dimensions', { fixture: dimensionFixture, check: checkDynamicStyles }],
      ['--dynamic-styles', { fixture: dynamicStylesFixture, check: checkDynamicStyles }],
    ]).get(mode);
const modern = mode === '--compat-vite8';
const compat = modern || mode === '--compat';
if (mode && !manual && !upstream && !routes && !scoped && !setup && !dynamic && !compat)
  throw new Error('Unknown dashboard mode: ' + mode);
if (manual && requested.length !== 1) throw new Error('Pass --manual followed by one app.');

function supportedApps() {
  const routed = ['next', 'nuxt', 'sveltekit', 'solidstart'];
  const templates = ['vue', 'svelte', 'solid', 'astro'];
  if (mode === '--shared-classes') return ['solid'];
  if (mode === '--mixed-text') return ['astro', 'solid'];
  if (mode === '--caller') return ['vue', 'svelte'];
  if (projectRoutes) return ['vue', 'solid', 'astro'];
  if (frameworkSetup) return routed;
  if (routes) return routed;
  if (scoped || mode === '--component-batch') return ['vue', 'svelte', 'astro'];
  if (lifecycle || mode === '--island-styles')
    return ['astro-react', 'astro-vue', 'astro-svelte', 'astro-solid'];
  if (mode === '--const-rows') return ['react', ...templates];
  if (mode === '--rows') return ['react', 'astro', 'solid'];
  if (dynamic || setup || upstream) return templates;
  if (compat) return ['react', ...templates, ...routed];
  return Object.keys(setups);
}
const supported = supportedApps();
const names = requested.length ? [...new Set(requested)] : supported;
if (names.some((name) => !supported.includes(name)))
  throw new Error('Expected one or more of ' + supported.join(', '));

function variants(app) {
  if ((compat || frameworkSetup) && app.name === 'next') return [app, { ...app, turbo: true }];
  if (frameworkSetup && app.name === 'solidstart') return [app, { ...app, tsx: true }];
  if (frameworkSetup && app.name === 'nuxt')
    return ['app', 'src/', '.'].map((srcDir) => ({ ...app, srcDir }));
  if (compat && app.name === 'nuxt') return [{ ...app, srcDir: 'app' }];
  if (projectRoutes && app.name === 'solid')
    return [
      { ...app, split: false },
      { ...app, split: true },
    ];
  if (mode) return [app];
  switch (app.name) {
    case 'next':
      return [app, { ...app, turbo: true }, { ...app, pageStylesheet: true }];
    case 'nuxt':
      return ['app', 'src/', '.'].map((srcDir) => ({ ...app, srcDir }));
    case 'solid':
    case 'solidstart':
      return [app, { ...app, tsx: true }];
    case 'vue':
    case 'svelte':
      return [app, { ...app, mixed: true }];
    default:
      return [app];
  }
}

function dashboardCheck(project) {
  if (routes) return checkRoutes;
  if (lifecycle || mode === '--island-styles') return checkIslandStyles;
  if (project.island) return checkIslands;
  if (upstream) return checkUpstream;
  if (scoped) return checkComponentStyles;
  if (dynamic) return dynamic.check;
  return verifyDashboard;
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
  const projects = prepare(root, names, mode);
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
  for (const project of projects.flatMap(variants)) {
    controller.signal.throwIfAborted();
    const label =
      project.split !== undefined
        ? 'solid (autoCodeSplitting=' + project.split + ')'
        : project.srcDir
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
      if (frameworkSetup) setupFixture(project);
      else if (routes) configureRoutes(project, mode);
      else if (upstream) upstreamFixture(project, root);
      else if (scoped) componentStylesFixture(project);
      else if (dynamic) dynamic.fixture(project);
      else if (!project.cli) verifySetup(project, setup);
      if (
        (!mode || setup || projectRoutes || frameworkSetup) &&
        (!project.cli || project.name === 'solidstart')
      )
        verifyProduction(project);
      phase = 'server startup';
      await withServers(project, controller.signal, async (url, editor) => {
        phase = 'browser';
        const page = await browser.newPage({
          locale: 'en-US',
          viewport: { width: 1560, height: 960 },
        });
        try {
          const check = dashboardCheck(project);
          await check(project, page, url, editor, { compat });
        } finally {
          await page.close();
        }
      });
      phase = 'production';
      if (project.name === 'next' && (frameworkSetup || (project.turbo && !compat)))
        verifyNextProduction(project);
      if ((!mode || frameworkSetup) && (project.srcDir === 'app' || project.name === 'sveltekit'))
        await verifySsrProduction(project, browser, controller.signal);
    } catch (error) {
      console.error('FAIL:', label, phase, error);
      if (project.name === 'next') prepare(root, ['next']);
      process.exitCode = 1;
    }
  }
  controller.signal.throwIfAborted();
}
