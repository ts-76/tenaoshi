import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, basename } from 'node:path';
import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  renameSync,
  existsSync,
} from 'node:fs';
import { checkSetupTypes } from './setup-types.mjs';
import { repo } from './fixtures.mjs';

export function setupFixture(project) {
  const { app, name } = project;
  if (name === 'sveltekit' || (name === 'next' && !project.turbo)) checkSetupTypes(project);
  const read = (file) => readFileSync(join(app, file), 'utf8');
  const write = (file, code) => writeFileSync(join(app, file), code);
  project.base = '/';
  const manifest = JSON.parse(read('package.json'));
  manifest.devDependencies = { tenaoshi: 'link:' + repo };
  write('package.json', JSON.stringify(manifest));
  let files;
  if (name === 'next') {
    if (project.turbo) {
      mkdirSync(join(app, 'src'));
      renameSync(join(app, 'app'), join(app, 'src/app'));
    }
    const root = project.turbo ? 'src/app' : 'app';
    project.target = join(app, root, 'Overview.jsx');
    project.details = join(app, root, 'details/page.jsx');
    write('next.config.js', 'module.exports = { reactStrictMode: true };\n');
    write(
      root + '/layout.jsx',
      'export default function Layout({children}) {return <html lang="ja"><body>{children}</body></html>}\n',
    );
    rmSync(join(app, root, 'preview-ready.jsx'), { force: true });
    rmSync(join(app, root, 'tenaoshi-preview-ready.jsx'), { force: true });
    files = ['next.config.js', root + '/layout.jsx', root + '/tenaoshi-preview-ready.jsx'];
  }
  if (name === 'nuxt') {
    const root = project.srcDir === '.' ? '' : project.srcDir.replace(/\/$/, '') + '/';
    rmSync(join(app, root, 'plugins/tenaoshi.client.js'));
    rmSync(join(app, root, 'tenaoshi.client.js'), { force: true });
    write(
      'nuxt.config.mjs',
      "export default defineNuxtConfig({ compatibilityDate:'2025-07-15',devtools:{enabled:false},srcDir:" +
        JSON.stringify(project.srcDir) +
        ",app:{head:{htmlAttrs:{lang:'ja'},title:'Studio Board'}},nitro:{},vite:{plugins:[]} });",
    );
    files = ['nuxt.config.mjs', root + 'tenaoshi.client.js'];
  }
  if (name === 'sveltekit') {
    const layout = 'src/routes/+layout.svelte';
    const hook = 'src/hooks.server.js';
    write(
      'vite.config.mjs',
      "import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit()] };\n",
    );
    write(hook, 'export const handle = async ({event, resolve}) => resolve(event);\n');
    write(
      layout,
      '<script>let { children } = $props();</script>' + read(layout).split('</script>')[1],
    );
    project.details = join(app, 'src/routes/details/+page.svelte');
    files = ['vite.config.mjs', layout, hook];
  }
  if (name === 'solidstart') {
    const root = project.tsx ? 'client' : 'src';
    if (project.tsx) {
      renameSync(join(app, 'src'), join(app, root));
      renameSync(join(app, root, 'routes/index.jsx'), join(app, root, 'routes/index.tsx'));
      project.target = join(app, root, 'board/Overview.tsx');
      project.details = join(app, root, 'routes/details.tsx');
    }
    const original = (file) =>
      readFileSync(join(repo, 'scripts/dashboard/apps/solidstart/src', file), 'utf8');
    write(
      'vite.config.mjs',
      "import { solidStart } from '@solidjs/start/config';\nexport default { plugins: [solidStart(" +
        (project.tsx ? "{appRoot:'client'}" : '') +
        ')] };\n',
    );
    write(
      root + '/app.jsx',
      original('app.jsx').replace(/  if \(import\.meta\.env\.DEV\) \{[\s\S]*?\n  \}\n/, ''),
    );
    write(
      root + '/entry-server.jsx',
      original('entry-server.jsx').replace(/ \{\.\.\.\(import\.meta\.env\.DEV.*\)\}/, ''),
    );
    files = ['vite.config.mjs', root + '/app.jsx', root + '/entry-server.jsx'];
  }
  const assets = join(app, name === 'sveltekit' ? 'static' : 'public');
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, 'probe.txt'), 'board-asset');
  cpSync(project.target, join(app, basename(project.target)));
  const state = () => files.map((f) => (existsSync(join(app, f)) ? read(f) : null));
  const before = state();
  const cli = (...args) =>
    execFileSync(process.execPath, [join(repo, 'dist/cli.js'), ...args], {
      cwd: app,
      input: 'n\n',
      encoding: 'utf8',
      timeout: 30000,
    });
  assert.match(cli('init'), /Canceled. No project files changed/);
  assert.deepEqual(state(), before);
  const preview = cli('setup');
  const hash = preview.match(/--apply ([a-f0-9]{64})/)?.[1];
  assert.ok(hash, preview);
  assert.equal(cli('setup'), preview);
  assert.deepEqual(state(), before);
  for (const file of files) assert.ok(preview.includes('+++ b/' + file), file);
  cli('setup', '--apply', hash);
  const after = state();
  assert.match(cli('setup'), /already present/);
  assert.deepEqual(state(), after);
  console.log(name, 'PASS: framework config preview, init cancellation, approved setup and repeat');
}
