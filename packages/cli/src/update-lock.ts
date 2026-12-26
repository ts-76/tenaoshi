import { posix, relative, sep } from 'node:path';
import { parseAllDocuments } from 'yaml';

interface PackageEntry {
  version?: string;
  integrity?: string;
  link?: boolean;
  inBundle?: boolean;
}

interface NpmLock {
  lockfileVersion: number;
  packages?: Record<string, PackageEntry>;
  dependencies?: Record<string, PackageEntry>;
}

interface PnpmLock {
  importers?: Record<string, Record<string, Record<string, { version?: string }>>>;
  packages?: Record<string, { resolution?: { integrity?: string; type?: string } }>;
}

function npmEntry(lock: NpmLock, app: string) {
  if (lock.lockfileVersion === 1 && app === '.') return lock.dependencies?.tenaoshi;
  if (!Object.hasOwn(lock.packages ?? {}, app === '.' ? '' : app)) return;
  for (let directory = app; ; directory = posix.dirname(directory)) {
    const entry = lock.packages?.[posix.join(directory, 'node_modules/tenaoshi')];
    if (entry) return entry;
    if (directory === '.') return;
  }
}

export function lockedTenaoshi(
  target: { manager: 'npm' | 'pnpm'; root: string; app: string; group: string },
  bytes: Buffer,
) {
  const app = relative(target.root, target.app).split(sep).join('/') || '.';
  const text = bytes.toString();
  if (target.manager === 'npm') {
    const entry = npmEntry(JSON.parse(text), app);
    if (typeof entry?.version === 'string' && !entry.link && !entry.inBundle)
      return { version: entry.version, integrity: entry.integrity };
  } else {
    // pnpm 12 can store package-manager metadata in a separate first document.
    const project = parseAllDocuments(text).at(-1);
    if (project?.errors.length) throw project.errors[0];
    const lock: PnpmLock | undefined = project?.toJS({ maxAliasCount: 0 });
    const reference = lock?.importers?.[app]?.[target.group]?.tenaoshi?.version;
    if (typeof reference === 'string') {
      // An importer can select a peer-specific snapshot of the registry package.
      const version = reference.split('(', 1)[0];
      const resolution = lock?.packages?.['tenaoshi@' + version]?.resolution;
      if (resolution && !resolution.type) return { version, integrity: resolution.integrity };
    }
  }
  throw new Error('Cannot identify the selected app’s locked Tenaoshi release.');
}
