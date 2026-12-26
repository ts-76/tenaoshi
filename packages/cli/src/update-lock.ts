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

type PnpmImporter = Partial<
  Record<
    'dependencies' | 'devDependencies' | 'optionalDependencies',
    Record<string, { version?: string }>
  >
>;

interface PnpmLock extends PnpmImporter {
  lockfileVersion?: number | string;
  importers?: Record<string, PnpmImporter>;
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
  target: { manager: 'npm' | 'pnpm'; root: string; app: string; group: keyof PnpmImporter },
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
    const v6 = lock?.lockfileVersion === '6.0' || lock?.lockfileVersion === 6;
    // A standalone v6 project keeps its dependency groups at the top level.
    const importer = v6 && app === '.' && !lock?.importers ? lock : lock?.importers?.[app];
    const reference = importer?.[target.group]?.tenaoshi?.version;
    if (typeof reference === 'string') {
      // v6 stores each peer variant in packages. Newer formats put variants in snapshots.
      const version = reference.split('(', 1)[0];
      const key = v6 ? '/tenaoshi@' + reference : 'tenaoshi@' + version;
      const resolution = lock?.packages?.[key]?.resolution;
      if (resolution && !resolution.type) return { version, integrity: resolution.integrity };
    }
  }
  throw new Error('Cannot identify the selected app’s locked Tenaoshi release.');
}
