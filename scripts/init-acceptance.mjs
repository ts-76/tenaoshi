import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = mkdtempSync(join(tmpdir(), 'tenaoshi-init-acceptance-'));
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const commands = join(root, 'bin');
const initial =
  '{"name":"fixture","private":true,"type":"module","dependencies":{"vite":"*","react":"*"},"scripts":{"dev":"vite"}}\n';
const config = 'export default {};\n';
function write(path, contents) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}
function run(app, input, failure = '') {
  return spawnSync(process.execPath, [cli, 'init'], {
    cwd: app,
    input,
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      PATH: commands + delimiter + process.env.PATH,
      INIT_FIXTURE_FAILURE: failure,
    },
  });
}
async function interruptPrompt(app, prompt) {
  const child = spawn(process.execPath, [cli, 'init'], {
    cwd: app,
    timeout: 5000,
    killSignal: 'SIGKILL',
    env: { ...process.env, PATH: commands + delimiter + process.env.PATH },
  });
  // Keep stdin open so neither EOF nor a newline can release the prompt.
  let output = '';
  let interrupted = false;
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    output += chunk;
    if (!interrupted && output.includes(prompt)) interrupted = child.kill('SIGINT');
  });
  const [code, signal] = await once(child, 'close');
  assert.ok(interrupted, output);
  assert.equal(signal, null, output);
  assert.equal(code, 0, output);
}
function vite(name, source = config) {
  const app = join(root, name);
  write(join(app, 'package.json'), initial);
  write(join(app, 'vite.config.js'), source);
  return app;
}
try {
  mkdirSync(commands, { recursive: true });
  const install = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const manifest = 'package.json';
if (args.includes('--lockfile-only') || args.includes('--package-lock-only')) {
  const specifier = args.find((arg) => /^tenaoshi@/.test(arg));
  if (specifier) {
    const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    pkg.devDependencies = {...pkg.devDependencies, tenaoshi: specifier.split('@').at(-1)};
    fs.writeFileSync(manifest, JSON.stringify(pkg) + '\\n');
  }
  const lock = args.includes('--lockfile-only') ? 'pnpm-lock.yaml' : 'package-lock.json';
  const folder = args.includes('--lockfile-only') && fs.existsSync('../../pnpm-workspace.yaml') ? '../..' : '.';
  fs.writeFileSync(path.join(folder, lock), 'fixture lock\\n');
} else {
  if (process.env.INIT_FIXTURE_FAILURE === 'external') fs.appendFileSync('vite.config.js', '// external edit\\n');
  if (process.env.INIT_FIXTURE_FAILURE) process.exit(2);
  for (const [name, files] of [['vite', ['index.js']], ['next', ['index.js']], ['tenaoshi', ['vite-plugin.js','next-loader.js']]]) {
    fs.mkdirSync('node_modules/' + name, { recursive: true });
    for (const file of files) fs.writeFileSync('node_modules/' + name + '/' + file, '');
  }
}
`;
  for (const command of ['npm', 'pnpm'])
    writeFileSync(join(commands, command), install, { mode: 0o755 });
  const app = vite('first');
  await interruptPrompt(app, 'Apply these changes?');
  assert.deepEqual(readdirSync(app).sort(), ['package.json', 'vite.config.js']);
  assert.equal(readFileSync(join(app, 'package.json'), 'utf8'), initial);
  assert.equal(readFileSync(join(app, 'vite.config.js'), 'utf8'), config);
  let reply = run(app, 'n\n');
  assert.equal(reply.status, 0, reply.stderr + reply.stdout);
  assert.match(reply.stdout, /--- a\/vite\.config\.js/);
  assert.match(reply.stdout, /Canceled. No project files changed/);
  assert.deepEqual(readdirSync(app).sort(), ['package.json', 'vite.config.js']);
  assert.equal(readFileSync(join(app, 'package.json'), 'utf8'), initial);
  reply = run(app, 'y\n');
  assert.equal(reply.status, 0, reply.stderr + reply.stdout);
  assert.match(reply.stdout, /\[Tenaoshi\] configured/);
  const installed = readFileSync(join(app, 'package.json'), 'utf8');
  const configured = readFileSync(join(app, 'vite.config.js'), 'utf8');
  reply = run(app, '');
  assert.equal(reply.status, 0, reply.stdout);
  assert.doesNotMatch(reply.stdout, /Apply these changes/);
  assert.equal(readFileSync(join(app, 'package.json'), 'utf8'), installed);
  assert.equal(readFileSync(join(app, 'vite.config.js'), 'utf8'), configured);

  for (const interruption of ['failed', 'external']) {
    const failed = vite(interruption);
    reply = run(failed, 'y\n', interruption);
    assert.equal(reply.status, 1, reply.stdout);
    assert.equal(readFileSync(join(failed, 'package.json'), 'utf8'), initial);
    assert.deepEqual(readdirSync(failed).sort(), ['package.json', 'vite.config.js']);
    if (interruption === 'external') {
      assert.match(reply.stdout, /Review files left in place/);
      assert.match(readFileSync(join(failed, 'vite.config.js'), 'utf8'), /\/\/ external edit/);
    } else assert.equal(readFileSync(join(failed, 'vite.config.js'), 'utf8'), config);
  }

  const monorepo = join(root, 'mono');
  const web = vite('mono/apps/web');
  const next = join(monorepo, 'apps', 'next');
  const nextManifest = '{"name":"next-app","dependencies":{"next":"*","react":"*"}}\n';
  write(join(next, 'package.json'), nextManifest);
  write(join(next, 'app', 'layout.jsx'), 'export default function Layout() {}\n');
  write(join(monorepo, 'package.json'), '{"private":true,"packageManager":"pnpm@12.25.1"}\n');
  write(join(monorepo, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n");
  await interruptPrompt(monorepo, 'Select an app number');
  reply = run(web, 'n\n');
  assert.equal(reply.status, 0, reply.stdout);
  assert.match(reply.stdout, /apps\/web · Vite · pnpm/);
  assert.doesNotMatch(reply.stdout, /Select an app number/);
  assert.equal(readFileSync(join(web, 'vite.config.js'), 'utf8'), config);
  const library = join(monorepo, 'apps', 'library');
  write(join(library, 'package.json'), '{}\n');
  reply = run(library, 'y\n');
  assert.equal(reply.status, 1, reply.stdout);
  assert.match(reply.stdout, /supported workspace app/);
  reply = run(monorepo, '2\ny\n');
  assert.equal(reply.status, 0, reply.stdout);
  assert.match(reply.stdout, /apps\/web · Vite · pnpm/);
  assert.match(readFileSync(join(web, 'vite.config.js'), 'utf8'), /tenaoshiSourceStamping\(\)/);
  assert.equal(readFileSync(join(next, 'package.json'), 'utf8'), nextManifest);
  reply = run(monorepo, '1\ny\n');
  assert.equal(reply.status, 0, reply.stdout);
  assert.match(reply.stdout, /next dev --webpack/);
  assert.equal(
    readFileSync(join(next, 'app', 'layout.jsx'), 'utf8'),
    'export default function Layout() {}\n',
  );

  const dynamicConfig = 'export default () => ({ plugins: [] });\n';
  const dynamic = vite('dynamic', dynamicConfig);
  reply = run(dynamic, 'y\n');
  assert.equal(reply.status, 0, reply.stdout);
  assert.match(reply.stdout, /Cannot safely edit this configuration/);
  assert.equal(readFileSync(join(dynamic, 'vite.config.js'), 'utf8'), dynamicConfig);
  console.log(
    'PASS CLI init cancellation, first setup, idempotence, installation failure, concurrent edits, workspaces and manual setup',
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
