import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { compare, prerelease, valid } from 'semver';
import { z } from 'zod';
import type { CheckResult, InstalledBuild, Release, UpdateReport } from '@tenaoshi/core';
import { commitSha, installedBuild, restartStatus, runningBuild } from './build-identity.js';
import { releaseData, releaseVersions } from './release-notes-schema.js';

const registry = 'https://registry.npmjs.org';
const repository = 'https://github.com/ts-76/tenaoshi';
const github = 'https://api.github.com/repos/ts-76/tenaoshi';
const taggedSource = 'https://raw.githubusercontent.com/ts-76/tenaoshi/refs/tags/v';
const oneDay = 24 * 60 * 60 * 1000;
const sha = z.string().refine((value) => !!commitSha(value));
const published = z.object({
  version: z.string().refine((value) => !!valid(value)),
  sha: sha.optional(),
  provenance: z.boolean().optional(),
});
const mainVersion = z.object({
  sha,
  source: sha.optional(),
  relation: z.enum(['ahead', 'same', 'unknown']),
});
const versions = z.array(z.string().refine((version) => valid(version) === version));
const packageHistory = z.object({
  name: z.literal('tenaoshi'),
  versions: z.record(z.string(), z.unknown()),
});
type Publication = z.infer<typeof published>;
type CheckMode = 'local' | 'auto' | 'manual';

async function getJson(
  url: string,
  absent = false,
  accept = 'application/json',
  signal = AbortSignal.timeout(4000),
) {
  // Keep lookup URLs, headers and identifiers independent of the edited app.
  const response = await fetch(url, {
    redirect: 'error',
    signal,
    headers: { Accept: accept },
  });
  if (response.status === 404 && absent) return null;
  if (!response.ok) throw new Error('Public version lookup failed.');
  return response.json();
}

async function npmMetadata(selector: string) {
  const data = await getJson(
    registry + '/tenaoshi/' + encodeURIComponent(selector),
    selector === 'next',
  );
  if (data === null && selector === 'next') return null;
  if (data?.name !== 'tenaoshi') throw new Error('Unexpected registry package.');
  return data;
}

function publication(data: Awaited<ReturnType<typeof npmMetadata>>) {
  const upstream = data.repository?.url === 'git+' + repository + '.git';
  return published.parse({
    version: data.version,
    sha: upstream ? commitSha(data.gitHead) : undefined,
    provenance: upstream && !!data.dist?.attestations?.provenance,
  });
}

async function npmVersion(selector: 'latest' | 'next') {
  const data = await npmMetadata(selector);
  return data === null ? null : publication(data);
}

// The CLI needs a fresh public answer without writing a cache or consulting GitHub.
export async function lookupUpdateVersion(version?: string) {
  if (version !== undefined && valid(version) !== version)
    throw new Error('Specify an exact published version, for example 1.2.3.');
  const data = await npmMetadata(version ?? 'latest');
  const release = publication(data);
  if (version !== undefined && release.version !== version)
    throw new Error('The registry did not return the requested version.');
  if (version === undefined && prerelease(release.version))
    throw new Error('npm latest is a prerelease. Specify its exact version to opt in.');
  const integrity = data.dist?.integrity;
  return { ...release, integrity: typeof integrity === 'string' ? integrity : undefined };
}

async function sourceCommit(release: Publication) {
  if (release.sha || !release.provenance) return release.sha;
  const packageId = 'tenaoshi@' + release.version;
  const data = await getJson(registry + '/-/npm/v1/attestations/' + encodeURIComponent(packageId));
  for (const attestation of data.attestations ?? []) {
    if (attestation.predicateType !== 'https://slsa.dev/provenance/v1') continue;
    const statement = JSON.parse(
      Buffer.from(attestation.bundle.dsseEnvelope.payload, 'base64').toString(),
    );
    if (
      !statement.subject?.some(
        (subject: { name?: string }) => subject.name === 'pkg:npm/' + packageId,
      )
    )
      continue;
    const definition = statement.predicate?.buildDefinition;
    const workflow = definition?.externalParameters?.workflow;
    if (workflow?.repository !== repository || typeof workflow.ref !== 'string') continue;
    for (const dependency of definition.resolvedDependencies ?? []) {
      const commit = commitSha(dependency.digest?.gitCommit);
      if (dependency.uri === 'git+' + repository + '@' + workflow.ref && commit) return commit;
    }
  }
  return undefined;
}

async function githubMain(release: Publication | undefined) {
  const [head, base] = await Promise.all([
    getJson(github + '/git/ref/heads/main'),
    release ? sourceCommit(release) : undefined,
  ]);
  const headSha = sha.parse(head?.object?.sha);
  if (!base) return { sha: headSha, relation: 'unknown' as const };
  if (base === headSha) return { sha: headSha, source: base, relation: 'same' as const };
  const comparison = await getJson(github + '/compare/' + base + '...' + headSha + '?per_page=1');
  return {
    sha: headSha,
    source: base,
    relation:
      comparison.status === 'ahead' && comparison.behind_by === 0 && comparison.ahead_by > 0
        ? ('ahead' as const)
        : ('unknown' as const),
  };
}

export function updateStatus(
  installed: InstalledBuild | undefined,
  available: Publication | null | undefined,
  preview: boolean,
): UpdateReport['update'] {
  if (!installed || installed.local || !available || (!preview && prerelease(available.version)))
    return 'unknown';
  const order = compare(available.version, installed.version);
  if (order > 0) return 'available';
  if (order < 0) return 'ahead';
  return 'current';
}

interface CachedCheck<T> {
  scope: string;
  attemptedAt: number;
  result: CheckResult<T>;
}

function cachedResult<T>(entry: CachedCheck<T> | undefined): CheckResult<T> {
  if (!entry) return {};
  const { result, attemptedAt } = entry;
  return {
    ...result,
    attemptedAt,
    ...(result.checkedAt && Date.now() - result.checkedAt >= oneDay && { previous: true }),
  };
}

class PublicCheck<T> {
  private cache?: CachedCheck<T>;
  private pending?: { mode: CheckMode; scope: string; result: Promise<CheckResult<T>> };
  private readonly schema;

  constructor(
    private readonly file: string,
    value: z.ZodType<T>,
  ) {
    this.schema = z.object({
      scope: z.string(),
      attemptedAt: z.number(),
      result: z.object({
        value: value.optional(),
        checkedAt: z.number().optional(),
        previous: z.boolean().optional(),
      }),
    });
  }

  async read(mode: CheckMode, scope: string, refresh: () => Promise<T>): Promise<CheckResult<T>> {
    if (mode === 'local') return cachedResult(await this.load(scope));
    if (this.pending) {
      if (this.pending.scope === scope && (mode !== 'manual' || this.pending.mode === 'manual'))
        return this.pending.result;
      await this.pending.result;
      return this.read(mode, scope, refresh);
    }
    const pending = this.refresh(mode, scope, refresh);
    this.pending = { mode, scope, result: pending };
    try {
      return await pending;
    } finally {
      this.pending = undefined;
    }
  }

  private async load(scope: string) {
    try {
      const stored = this.schema.parse(JSON.parse(await readFile(this.file, 'utf8')));
      if (!this.cache || stored.attemptedAt > this.cache.attemptedAt) this.cache = stored;
    } catch {
      // Storage is optional. A failed disk read still leaves the session cache available.
    }
    return this.cache?.scope === scope ? this.cache : undefined;
  }

  private async refresh(mode: CheckMode, scope: string, lookup: () => Promise<T>) {
    const existing = await this.load(scope);
    const now = Date.now();
    if (
      mode === 'auto' &&
      existing &&
      now >= existing.attemptedAt &&
      now - existing.attemptedAt < oneDay
    )
      return cachedResult(existing);

    let result: CheckResult<T>;
    try {
      result = { value: await lookup(), checkedAt: Date.now() };
    } catch {
      result = existing?.result.checkedAt ? { ...existing.result, previous: true } : {};
    }
    const updated = { scope, attemptedAt: Date.now(), result };
    this.cache = updated;
    const temporary = this.file + '.' + randomUUID();
    try {
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(temporary, JSON.stringify(updated), { mode: 0o600 });
      await rename(temporary, this.file);
    } catch {
      await rm(temporary, { force: true }).catch(() => {});
    }
    return cachedResult(updated);
  }
}

export class UpdateChecks {
  private readonly latest: PublicCheck<Publication>;
  private readonly next: PublicCheck<Publication | null>;
  private readonly main: PublicCheck<z.infer<typeof mainVersion>>;
  private readonly history: PublicCheck<string[]>;
  private readonly releaseNotes = new Map<string, PublicCheck<Release[]>>();

  constructor(
    private readonly directory = join(
      process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
      'tenaoshi',
      'updates',
    ),
  ) {
    this.latest = new PublicCheck(join(directory, 'latest.json'), published);
    this.next = new PublicCheck(join(directory, 'next.json'), published.nullable());
    this.main = new PublicCheck(join(directory, 'main.json'), mainVersion);
    this.history = new PublicCheck(join(directory, 'history.json'), versions);
  }

  publishedVersions(mode: CheckMode) {
    return this.history.read(mode, '', async () => {
      const data = packageHistory.parse(
        await getJson(registry + '/tenaoshi', false, 'application/vnd.npm.install-v1+json'),
      );
      return versions.parse(Object.keys(data.versions));
    });
  }

  async publishedNotes(mode: CheckMode, published: string[], preview: boolean) {
    const running = valid(runningBuild?.version);
    const candidates = published
      .filter(
        (version) =>
          valid(version) === version &&
          (preview || !prerelease(version)) &&
          (!running || compare(version, running) > 0),
      )
      .sort((a, b) => compare(b, a));
    const wanted = new Set(candidates);
    const notes = new Map<string, Release>();
    const deadline = AbortSignal.timeout(5000);
    let previous = false;
    // A tag normally carries the cumulative history. Look up older tags only
    // for gaps, including backports published after a newer release's tag.
    for (let index = 0; index < candidates.length;) {
      const batch: string[] = [];
      const batchSize = index === 0 ? 1 : 4;
      while (index < candidates.length && batch.length < batchSize) {
        const version = candidates[index++];
        if (!notes.has(version)) batch.push(version);
      }
      // The network deadline only stops new requests. Cached notes stay visible.
      const cacheOnly = deadline.aborted && mode !== 'local';
      const results = await Promise.all(
        batch.map((version) => this.taggedNotes(version, cacheOnly ? 'local' : mode, deadline)),
      );
      for (const result of results) {
        for (const release of result.value ?? []) {
          if (!wanted.has(release.version) || notes.has(release.version)) continue;
          notes.set(release.version, release);
          previous ||= cacheOnly || result.previous === true;
        }
      }
    }
    return { value: [...notes.values()], previous };
  }

  private taggedNotes(version: string, mode: CheckMode, deadline: AbortSignal) {
    let check = this.releaseNotes.get(version);
    if (!check) {
      check = new PublicCheck(join(this.directory, `notes-${version}.json`), releaseVersions);
      this.releaseNotes.set(version, check);
    }
    return check.read(mode, version, async () => {
      const url = taggedSource + version + '/packages/overlay/src/react-editor/release-notes.json';
      const signal = AbortSignal.any([deadline, AbortSignal.timeout(4000)]);
      const { releases } = releaseData.parse(await getJson(url, false, 'application/json', signal));
      if (!releases.some((release) => release.version === version))
        throw new Error('The tag has no release notes for its own version.');
      return releases;
    });
  }

  async report(
    root: string,
    mode: CheckMode,
    preview: boolean,
    { includeHistory = false } = {},
  ): Promise<UpdateReport> {
    const [latest, next, history] = await Promise.all([
      this.latest.read(mode, '', async () => published.parse(await npmVersion('latest'))),
      preview ? this.next.read(mode, '', () => npmVersion('next')) : undefined,
      includeHistory ? this.publishedVersions(mode) : undefined,
    ]);
    const release = latest.value;
    const target = preview ? next?.value : release;
    const scope = JSON.stringify(release ?? null);
    // The selected npm tag confirms its own version even when the version list
    // is unavailable. Keep the list separate so the guide can report the gap.
    const candidates = new Set(history?.value);
    if (target) candidates.add(target.version);
    const [main, releaseNotes] = await Promise.all([
      this.main.read(mode, scope, () => githubMain(release)),
      history ? this.publishedNotes(mode, [...candidates], preview) : undefined,
    ]);
    const installed = installedBuild(root);
    return {
      running: runningBuild,
      installed,
      restart: restartStatus(runningBuild, installed),
      update: updateStatus(installed, target, preview),
      latest,
      next,
      main: latest.previous && main.value ? { ...main, previous: true } : main,
      ...(history && { history, releaseNotes }),
    };
  }
}
