import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { installedBuild, restartStatus } from '../../packages/server/src/build-identity.js';
import { UpdateChecks, updateStatus } from '../../packages/server/src/update-check.js';
import releaseNotes from '../../packages/overlay/src/react-editor/release-notes.json' with { type: 'json' };

const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const repo = 'https://github.com/ts-76/tenaoshi';
const registry = 'https://registry.npmjs.org';
const github = 'https://api.github.com/repos/ts-76/tenaoshi';
const latestUrl = registry + '/tenaoshi/latest';
const historyUrl = registry + '/tenaoshi';
const nextUrl = registry + '/tenaoshi/next';
const mainUrl = github + '/git/ref/heads/main';
const compareUrl = github + '/compare/' + base + '...' + head + '?per_page=1';
const attestationsUrl = registry + '/-/npm/v1/attestations/tenaoshi%401.1.0';
const tagNotes = (version: string) =>
  'https://raw.githubusercontent.com/ts-76/tenaoshi/refs/tags/v' +
  version +
  '/packages/overlay/src/react-editor/release-notes.json';

let root: string;
let app: string;
let cache: string;
const version = (number: string, gitHead: string | undefined = base) => ({
  name: 'tenaoshi',
  version: number,
  gitHead,
  repository: { url: 'git+' + repo + '.git' },
});

function json(file: string, data: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data));
}

function install(directory: string, packageVersion: string, commit: string) {
  json(join(directory, 'package.json'), { name: 'tenaoshi', version: packageVersion });
  json(join(directory, 'dist/build-info.json'), {
    version: packageVersion,
    sha: commit,
    clean: true,
  });
}

function publicResponses(responses: Record<string, unknown>) {
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    expect(options.redirect).toBe('error');
    expect(options.headers).toEqual({
      Accept: url === historyUrl ? 'application/vnd.npm.install-v1+json' : 'application/json',
    });
    if (!Object.hasOwn(responses, url)) throw new Error('Offline');
    const response = responses[url];
    return typeof response === 'number'
      ? new Response(null, { status: response })
      : Response.json(response);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tenaoshi-update-'));
  app = join(root, 'apps', 'private-app');
  cache = join(root, 'cache');
  json(join(app, 'package.json'), { name: 'private-app', devDependencies: { tenaoshi: '^1.0.0' } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('build and distribution comparison', () => {
  it('sees a pnpm link replacement in a monorepo, including same-version rebuilds', () => {
    const modules = join(root, 'node_modules');
    const one = join(modules, '.pnpm/first/node_modules/tenaoshi');
    const two = join(modules, '.pnpm/second/node_modules/tenaoshi');
    const link = join(modules, 'tenaoshi');
    install(one, '1.0.0', base);
    install(two, '1.0.0', head);
    symlinkSync(one, link, 'junction');
    const running = { version: '1.0.0', sha: base, clean: true };
    expect(installedBuild(app)).toEqual({ ...running, local: false });
    expect(restartStatus(running, installedBuild(app))).toBe('current');
    unlinkSync(link);
    symlinkSync(two, link, 'junction');
    expect(installedBuild(app)?.sha).toBe(head);
    expect(restartStatus(running, installedBuild(app))).toBe('pending');
    install(two, '1.1.0', head);
    expect(restartStatus(running, installedBuild(app))).toBe('pending');
  });

  it('chooses an app installation before a hoisted package and detects local installs', () => {
    install(join(root, 'node_modules/tenaoshi'), '1.0.0', base);
    const local = join(root, 'tenaoshi-checkout');
    install(local, '2.0.0', head);
    mkdirSync(join(app, 'node_modules'));
    symlinkSync(local, join(app, 'node_modules/tenaoshi'), 'junction');
    expect(installedBuild(app)).toMatchObject({ version: '2.0.0', local: true });
    expect(updateStatus(installedBuild(app), version('3.0.0'), false)).toBe('unknown');
    expect(restartStatus({ version: '2.0.0', clean: false, sha: head }, installedBuild(app))).toBe(
      'unknown',
    );
  });

  it('resolves the app installation through the module loader without ancestor node_modules', () => {
    const cached = join(root, '.yarn/cache/tenaoshi-npm-1.1.0.zip/node_modules/tenaoshi');
    install(cached, '1.1.0', base);
    const entry = join(cached, 'dist/vite-plugin.js');
    writeFileSync(entry, '');
    const issuer = pathToFileURL(join(app, 'package.json')).href;
    const loader = registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === 'tenaoshi/vite-plugin' && context.parentURL === issuer)
          return { url: pathToFileURL(entry).href, shortCircuit: true };
        return nextResolve(specifier, context);
      },
    });
    try {
      const installed = installedBuild(app);
      expect(installed).toEqual({ version: '1.1.0', sha: base, clean: true, local: false });
      expect(updateStatus(installed, version('1.2.0'), false)).toBe('available');
    } finally {
      loader.deregister();
    }
  });

  it('orders stable and preview versions using SemVer without suggesting downgrades', () => {
    const build = { version: '1.9.0', clean: true, local: false };
    expect(updateStatus(build, version('1.10.0'), false)).toBe('available');
    expect(updateStatus(build, version('1.9.0'), false)).toBe('current');
    expect(updateStatus(build, version('1.2.0'), false)).toBe('ahead');
    expect(updateStatus(build, version('2.0.0-rc.10'), false)).toBe('unknown');
    const preview = { ...build, version: '2.0.0-rc.2' };
    expect(updateStatus(preview, version('2.0.0-rc.10'), true)).toBe('available');
    expect(updateStatus(preview, version('1.9.0'), false)).toBe('ahead');
    expect(updateStatus(preview, version('2.0.0'), false)).toBe('available');
  });
});

describe('public update checks', () => {
  it.each([
    { preview: false, selected: '9.1.0', other: '9.2.0-rc.1' },
    { preview: true, selected: '9.2.0-rc.1', other: '9.1.0' },
  ])(
    'uses the selected channel when history is unavailable (preview: $preview)',
    async ({ preview, selected, other }) => {
      const entry = {
        version: selected,
        date: '2027-01-01',
        notes: { breaking: [{ en: 'Move the settings.', ja: '設定を移行します。', prs: [] }] },
      };
      const fetch = publicResponses({
        [latestUrl]: version('9.1.0'),
        [nextUrl]: version('9.2.0-rc.1'),
        [historyUrl]: 503,
        [mainUrl]: { object: { sha: base } },
        [tagNotes(selected)]: { headings: releaseNotes.headings, releases: [entry] },
      });
      const checker = new UpdateChecks(cache);
      const options = { includeHistory: true };
      expect((await checker.report(app, 'local', preview, options)).releaseNotes?.value).toEqual(
        [],
      );
      expect(fetch).not.toHaveBeenCalled();

      const report = await checker.report(app, 'auto', preview, options);
      expect(report.history?.value).toBeUndefined();
      expect(report.releaseNotes?.value).toEqual([entry]);
      const calls = fetch.mock.calls.map(([url]) => url);
      expect(calls).toContain(tagNotes(selected));
      expect(calls).not.toContain(tagNotes(other));
      expect(calls.includes(nextUrl)).toBe(preview);

      fetch.mockClear();
      const cached = await new UpdateChecks(cache).report(app, 'local', preview, options);
      expect(cached.history?.value).toBeUndefined();
      expect(cached.releaseNotes?.value).toEqual([entry]);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('validates tagged notes and serves only published versions, with local cache fallback', async () => {
    const entry = (version: string) => ({
      version,
      date: '2027-01-01',
      notes: { breaking: [{ en: 'Move the settings.', ja: '設定を移行します。', prs: [] }] },
    });
    const published = ['9.1.0', '9.0.1', '9.0.0', '9.2.0-rc.1'];
    const fetch = publicResponses({
      [tagNotes('9.1.0')]: {
        headings: releaseNotes.headings,
        releases: [entry('9.1.0'), entry('9.0.1'), entry('9.1.1')],
      },
      [tagNotes('9.0.0')]: {
        headings: releaseNotes.headings,
        releases: [
          { ...entry('9.0.0'), notes: { breaking: [{ en: 'Missing Japanese', prs: [] }] } },
        ],
      },
    });
    const checker = new UpdateChecks(cache);
    expect(await checker.publishedNotes('local', published, false)).toEqual({
      value: [],
      previous: false,
    });
    expect(fetch).not.toHaveBeenCalled();
    const loaded = await checker.publishedNotes('auto', published, false);
    expect(loaded).toEqual({ value: [entry('9.1.0'), entry('9.0.1')], previous: false });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([tagNotes('9.1.0'), tagNotes('9.0.0')]);
    expect(await new UpdateChecks(cache).publishedNotes('local', published, false)).toEqual(loaded);
    expect(fetch).toHaveBeenCalledTimes(2);
    publicResponses({ [tagNotes('9.1.0')]: 429, [tagNotes('9.0.0')]: 404 });
    expect(await checker.publishedNotes('manual', published, false)).toEqual({
      ...loaded,
      previous: true,
    });

    const deadline = new AbortController();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) =>
      ms === 5000 ? deadline.signal : timeout(ms),
    );
    const slow = vi.fn(async (_url: string) => {
      deadline.abort();
      return new Response(null, { status: 429 });
    });
    vi.stubGlobal('fetch', slow);
    expect(await checker.publishedNotes('manual', ['9.3.0', ...published], false)).toEqual({
      ...loaded,
      previous: true,
    });
    expect(slow.mock.calls).toEqual([[tagNotes('9.3.0'), expect.any(Object)]]);
  });

  it('uses a separate npm history cache and preserves versions after a failed refresh', async () => {
    const fetch = publicResponses({
      [historyUrl]: { name: 'tenaoshi', versions: { '1.1.0': {}, '1.0.0': {} } },
    });
    const checker = new UpdateChecks(cache);
    expect(await checker.publishedVersions('local')).toEqual({});
    expect(fetch).not.toHaveBeenCalled();
    const first = await checker.publishedVersions('auto');
    expect(first.value).toEqual(['1.1.0', '1.0.0']);
    expect(await new UpdateChecks(cache).publishedVersions('auto')).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
    publicResponses({ [historyUrl]: 429 });
    expect(await checker.publishedVersions('manual')).toMatchObject({
      value: first.value,
      previous: true,
    });
  });

  it('uses published provenance to distinguish main-only commits and only checks next on request', async () => {
    install(join(root, 'node_modules/tenaoshi'), '1.1.0', base);
    const statement = {
      subject: [{ name: 'pkg:npm/tenaoshi@1.1.0' }],
      predicate: {
        buildDefinition: {
          externalParameters: { workflow: { repository: repo, ref: 'refs/tags/v1.1.0' } },
          resolvedDependencies: [
            { uri: 'git+' + repo + '@refs/tags/v1.1.0', digest: { gitCommit: base } },
          ],
        },
      },
    };
    const fetch = publicResponses({
      [latestUrl]: {
        ...version('1.1.0'),
        gitHead: undefined,
        dist: { attestations: { provenance: {} } },
      },
      [attestationsUrl]: {
        attestations: [
          {
            predicateType: 'https://slsa.dev/provenance/v1',
            bundle: {
              dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString('base64') },
            },
          },
        ],
      },
      [mainUrl]: { object: { sha: head } },
      [compareUrl]: { status: 'ahead', behind_by: 0, ahead_by: 2 },
      [nextUrl]: version('1.2.0-rc.1'),
    });
    const checker = new UpdateChecks(cache);
    expect(await checker.report(app, 'local', false)).toMatchObject({ latest: {}, main: {} });
    expect(fetch).not.toHaveBeenCalled();
    const stable = await checker.report(app, 'auto', false);
    expect(stable).toMatchObject({
      update: 'current',
      latest: { value: { version: '1.1.0' } },
      main: { value: { sha: head, source: base, relation: 'ahead' } },
    });
    expect(stable.next).toBeUndefined();
    expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual(
      [latestUrl, mainUrl, compareUrl, attestationsUrl].sort(),
    );
    expect(await checker.report(app, 'auto', true)).toMatchObject({
      update: 'available',
      next: { value: { version: '1.2.0-rc.1' } },
    });
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('reuses the 24-hour cache across server instances and labels stale data after a failed manual check', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    const fetch = publicResponses({
      [latestUrl]: version('1.1.0'),
      [mainUrl]: { object: { sha: base } },
      [nextUrl]: 404,
    });
    const first = await new UpdateChecks(cache).report(app, 'auto', true);
    expect(first.next).toEqual({ value: null, checkedAt: 100_000, attemptedAt: 100_000 });
    expect(first.main.value?.relation).toBe('same');
    clock.mockReturnValue(100_000 + 24 * 60 * 60 * 1000 - 1);
    const restarted = new UpdateChecks(cache);
    expect(await restarted.report(app, 'auto', true)).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(3);
    clock.mockReturnValue(100_000 + 24 * 60 * 60 * 1000);
    const offline = publicResponses({ [latestUrl]: 429, [mainUrl]: 403 });
    const stale = await restarted.report(app, 'manual', true);
    expect(stale.latest).toEqual({ ...first.latest, previous: true, attemptedAt: Date.now() });
    expect(stale.main).toEqual({ ...first.main, previous: true, attemptedAt: Date.now() });
    expect(stale.next).toEqual({ ...first.next, previous: true, attemptedAt: Date.now() });
    expect(offline).toHaveBeenCalledTimes(3);
    expect(await restarted.report(app, 'auto', true)).toEqual(stale);
    expect(offline).toHaveBeenCalledTimes(3);
    expect((await new UpdateChecks(join(root, 'fresh')).report(app, 'auto', false)).latest).toEqual(
      { attemptedAt: Date.now() },
    );
  });

  it('refreshes after 24 hours and treats divergent main as incomparable', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    const fetch = publicResponses({
      [latestUrl]: version('1.1.0'),
      [mainUrl]: { object: { sha: head } },
      [compareUrl]: { status: 'diverged', behind_by: 1, ahead_by: 1 },
    });
    const checker = new UpdateChecks(cache);
    const first = await checker.report(app, 'auto', false);
    expect(first.main.value?.relation).toBe('unknown');
    clock.mockReturnValue(100_000 + 24 * 60 * 60 * 1000);
    expect((await checker.report(app, 'auto', false)).main.checkedAt).toBe(Date.now());
    expect(fetch).toHaveBeenCalledTimes(6);
  });
});
