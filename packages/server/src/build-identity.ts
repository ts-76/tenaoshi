import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { valid, validRange } from 'semver';
import type { BuildIdentity, InstalledBuild, UpdateReport } from '@tenaoshi/core';

declare const __TENAOSHI_BUILD__: BuildIdentity | undefined;

export function commitSha(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) ? value : undefined;
}

function readJson(file: string | URL) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

function sourceBuild(): BuildIdentity | undefined {
  const version = readJson(new URL('../../../package.json', import.meta.url))?.version;
  return typeof version === 'string' && valid(version) ? { version, clean: false } : undefined;
}

// Freeze the running build even when a package manager replaces files under dist.
export const runningBuild =
  typeof __TENAOSHI_BUILD__ !== 'undefined' ? __TENAOSHI_BUILD__ : sourceBuild();

function hasLocalDependency(root: string, packageRoot: string) {
  for (let directory = root; ; directory = dirname(directory)) {
    const manifest = readJson(join(directory, 'package.json'));
    for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      const spec = manifest?.[group]?.tenaoshi;
      if (typeof spec === 'string') {
        return !/^[\w.-]+$/.test(spec) && validRange(spec) === null;
      }
    }
    if (packageRoot.startsWith(join(directory, 'node_modules') + sep)) return false;
    if (dirname(directory) === directory) return false;
  }
}

export function installedBuild(root: string): InstalledBuild | undefined {
  // Walk Node's ancestor node_modules locations without its process-lifetime
  // resolution cache, so a pnpm symlink changed during editing is visible.
  for (let directory = root; ; directory = dirname(directory)) {
    const candidate = join(directory, 'node_modules', 'tenaoshi');
    const manifest = readJson(join(candidate, 'package.json'));
    if (manifest !== undefined) {
      if (
        manifest?.name !== 'tenaoshi' ||
        typeof manifest.version !== 'string' ||
        !valid(manifest.version)
      )
        return undefined;
      const marker = readJson(join(candidate, 'dist', 'build-info.json'));
      const build = marker?.version === manifest.version ? marker : undefined;
      let packageRoot: string;
      try {
        packageRoot = realpathSync(candidate);
      } catch {
        return undefined;
      }
      return {
        version: manifest.version,
        sha: commitSha(build?.sha) ?? commitSha(manifest.gitHead),
        clean: build ? build.clean === true : !!commitSha(manifest.gitHead),
        local:
          !packageRoot.split(sep).includes('node_modules') ||
          hasLocalDependency(root, packageRoot) ||
          (build !== undefined && build.clean !== true),
      };
    }
    if (dirname(directory) === directory) return undefined;
  }
}

export function restartStatus(
  running: BuildIdentity | undefined,
  installed: InstalledBuild | undefined,
): UpdateReport['restart'] {
  if (!running || !installed) return 'unknown';
  if (running.version !== installed.version) return 'pending';
  if (!running.clean || !installed.clean || !running.sha || !installed.sha) return 'unknown';
  return running.sha === installed.sha ? 'current' : 'pending';
}
