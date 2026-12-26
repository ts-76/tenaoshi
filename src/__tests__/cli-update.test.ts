import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { update } from '../../packages/cli/src/update.js';

const prompt = vi.hoisted(() => ({ answer: 'yes', onRead: () => {} }));
vi.mock('node:readline', () => ({
  createInterface: () => ({
    close() {},
    async *[Symbol.asyncIterator]() {
      prompt.onRead();
      yield prompt.answer;
    },
  }),
}));

const previous = '0.1.1';
const next = '0.2.0';
let temp: string;
let messages: string[];

function write(path: string, contents: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

function fixture(manager: 'npm' | 'pnpm') {
  const root = join(temp, 'workspace');
  const app = join(root, 'apps', 'target');
  const sibling = join(root, 'apps', 'sibling');
  const manifest = join(app, 'package.json');
  const otherManifest = join(sibling, 'package.json');
  const lock = join(root, manager === 'npm' ? 'package-lock.json' : 'pnpm-lock.yaml');
  const packageFile = join(app, 'node_modules', 'tenaoshi', 'package.json');
  const original =
    JSON.stringify({ name: 'app', devDependencies: { tenaoshi: previous } }, null, 2) + '\n';
  write(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'test-workspace',
      private: true,
      packageManager: manager + '@12.0.0',
      ...(manager === 'npm' && { workspaces: ['apps/*'] }),
    }),
  );
  if (manager === 'pnpm') write(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
  write(manifest, original);
  write(otherManifest, JSON.stringify({ name: 'sibling' }));
  write(lock, previous);
  write(packageFile, JSON.stringify({ name: 'tenaoshi', version: previous }));
  write(join(root, '.gitignore'), 'node_modules/\n');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, stdio: 'pipe' });
  git('init', '-q');
  git('add', '.');
  git(
    '-c',
    'user.name=Update Test',
    '-c',
    'user.email=update@example.com',
    'commit',
    '-qm',
    'Initial',
  );

  const bin = join(temp, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, manager),
    `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const cwd = process.cwd();
const args = process.argv.slice(2);
const stage = args.includes('--package-lock-only') || args.includes('--lockfile-only');
const mode = process.env.TEST_UPDATE_MODE;
const live = process.env.TEST_UPDATE_ROOT;
const manifest = path.join('apps', 'target', 'package.json');
const lock = ${JSON.stringify(lock.split('/').at(-1))};
const version = JSON.parse(fs.readFileSync(manifest)).devDependencies.tenaoshi;
fs.appendFileSync(process.env.TEST_UPDATE_LOG, JSON.stringify({stage, cwd, args}) + '\\n');
if (stage) {
  if (cwd === live) process.exit(2);
  fs.writeFileSync(lock, version);
  if (mode === 'stage-failure') process.exit(3);
  if (mode === 'external-before-apply')
    fs.appendFileSync(path.join(live, lock), ' external');
} else {
  if (cwd !== live || fs.readFileSync(lock, 'utf8') !== version) process.exit(4);
  if (mode === 'install-failure') process.exit(5);
  if (mode === 'external-during-install')
    fs.appendFileSync(lock, ' external');
  fs.writeFileSync(path.join('apps', 'target', 'node_modules', 'tenaoshi', 'package.json'),
    JSON.stringify({name: 'tenaoshi', version}));
}
`,
    { mode: 0o755 },
  );
  vi.stubEnv('PATH', bin + delimiter + process.env.PATH);
  vi.stubEnv('TEST_UPDATE_ROOT', root);
  vi.stubEnv('TEST_UPDATE_LOG', join(temp, 'calls'));
  vi.stubEnv('TEST_UPDATE_MODE', '');
  return {
    root,
    app,
    manifest,
    otherManifest,
    lock,
    original,
    packageFile,
    cli: (...args: string[]) => update([app, ...args]),
    receipts: () =>
      readdirSync(join(root, '.git')).filter((name) => name.startsWith('tenaoshi-update-')),
    installed: () => JSON.parse(readFileSync(packageFile, 'utf8')).version,
    calls: () =>
      existsSync(join(temp, 'calls'))
        ? readFileSync(join(temp, 'calls'), 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line))
        : [],
  };
}

const simulatedRegistry = vi.fn(async () => Response.json({ name: 'tenaoshi', version: next }));

beforeEach(() => {
  temp = realpathSync(mkdtempSync(join(tmpdir(), 'tenaoshi-cli-update-test-')));
  messages = [];
  prompt.answer = 'yes';
  prompt.onRead = () => {};
  simulatedRegistry.mockReset();
  vi.stubGlobal('fetch', simulatedRegistry);
  vi.stubEnv('XDG_CACHE_HOME', join(temp, 'cache'));
  vi.spyOn(console, 'log').mockImplementation((line: string) => messages.push(line));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(temp, { recursive: true, force: true });
});

describe.each(['npm', 'pnpm'] as const)('%s update in a workspace', (manager) => {
  it('checks, previews and declines without running the package manager or changing project files', async () => {
    const f = fixture(manager);
    expect(await f.cli('--check')).toBe(true);
    expect(messages.join('\n')).toContain('Installed: ' + previous);
    expect(messages.join('\n')).toContain('npm latest: ' + next);
    expect(await f.cli('--dry-run', '--to', next)).toBe(true);
    expect(messages.join('\n')).toContain(f.lock);
    expect(messages.join('\n')).toContain('--ignore-scripts');
    expect(simulatedRegistry).toHaveBeenCalledWith(
      'https://registry.npmjs.org/tenaoshi/' + next,
      expect.anything(),
    );
    prompt.answer = 'no';
    expect(await f.cli('--to', next), messages.join('\n')).toBe(true);
    expect(readFileSync(f.manifest, 'utf8')).toBe(f.original);
    expect(readFileSync(f.lock, 'utf8')).toBe(previous);
    expect(f.installed()).toBe(previous);
    expect(f.calls()).toEqual([]);
    expect(f.receipts()).toEqual([]);
    expect(existsSync(join(temp, 'cache'))).toBe(false);
  });

  it('reports a failed registry lookup without installing or caching an answer', async () => {
    const f = fixture(manager);
    simulatedRegistry.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await f.cli('--check')).toBe(false);
    expect(messages.join('\n')).toContain('npm latest: unconfirmed');
    expect(f.calls()).toEqual([]);
    expect(existsSync(join(temp, 'cache'))).toBe(false);
  });

  it('pins the approved version, installs it, and restores the exact previous files on rollback', async () => {
    const f = fixture(manager);
    expect(await f.cli('--to', next), messages.join('\n')).toBe(true);
    expect(readFileSync(f.manifest, 'utf8')).toBe(f.original.replace(previous, next));
    expect(readFileSync(f.lock, 'utf8')).toBe(next);
    expect(readFileSync(f.otherManifest, 'utf8')).toBe('{"name":"sibling"}');
    expect(f.installed()).toBe(next);
    expect(f.calls().map(({ stage, cwd }) => [stage, cwd === f.root])).toEqual([
      [true, false],
      [false, true],
    ]);
    const [id] = f.receipts();
    expect(messages.join('\n')).toContain('--rollback ' + id);
    expect(messages.join('\n')).toContain('tenaoshi doctor');
    expect(await f.cli('--rollback', id)).toBe(true);
    expect(readFileSync(f.manifest, 'utf8')).toBe(f.original);
    expect(readFileSync(f.lock, 'utf8')).toBe(previous);
    expect(f.installed()).toBe(previous);
    expect(f.calls()).toHaveLength(3);
  });

  it('protects pre-existing edits and refuses an exact lookup that returns another version', async () => {
    const f = fixture(manager);
    write(f.lock, 'local edit');
    expect(await f.cli()).toBe(false);
    expect(messages.join('\n')).toContain('tracked, clean files');
    expect(await f.cli('--to', '9.9.9')).toBe(false);
    expect(messages.join('\n')).toContain('did not return the requested version');
    expect(readFileSync(f.lock, 'utf8')).toBe('local edit');
    expect(f.calls()).toEqual([]);
  });

  it.each(['stage-failure', 'install-failure', 'external-before-apply', 'external-during-install'])(
    'protects files on %s',
    async (mode) => {
      const f = fixture(manager);
      vi.stubEnv('TEST_UPDATE_MODE', mode);
      expect(await f.cli()).toBe(false);
      const after = mode === 'external-during-install' ? next : previous;
      expect(readFileSync(f.lock, 'utf8')).toBe(
        mode.startsWith('external') ? after + ' external' : previous,
      );
      expect(readFileSync(f.manifest, 'utf8')).toBe(f.original);
      expect(f.calls()).toHaveLength(
        mode.endsWith('install') || mode === 'install-failure' ? 2 : 1,
      );
      if (mode === 'external-during-install') {
        expect(messages.join('\n')).toContain('Review files left in place: ' + f.lock);
        expect(messages.join('\n')).toContain('Recovery copies:');
      }
    },
  );

  it('rechecks the reviewed files after approval and refuses rollback over subsequent edits', async () => {
    const f = fixture(manager);
    prompt.onRead = () => write(f.manifest, f.original + '\n');
    expect(await f.cli()).toBe(false);
    expect(f.calls()).toEqual([]);
    expect(readFileSync(f.manifest, 'utf8')).toBe(f.original + '\n');
    write(f.manifest, f.original);
    prompt.onRead = () => {};
    expect(await f.cli(), messages.join('\n')).toBe(true);
    write(f.lock, 'subsequent edit');
    expect(await f.cli('--rollback', f.receipts()[0])).toBe(false);
    expect(readFileSync(f.lock, 'utf8')).toBe('subsequent edit');
    expect(f.installed()).toBe(next);
    expect(f.calls()).toHaveLength(2);
  });
});
