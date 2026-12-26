import { spawn } from 'node:child_process';
import { existsSync, globSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { readInitFile, type InitFile } from './init-files.js';

type Manifest = {
  name?: string;
  packageManager?: string;
  workspaces?: string[] | { packages?: string[] };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
};

export type Project = { directory: string; manifest: Manifest; file: InitFile };

function readManifest(directory: string): Project | undefined {
  const file = readInitFile(join(directory, 'package.json'));
  if (!file.exists) return;
  const manifest: Manifest = JSON.parse(file.bytes.toString('utf8'));
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
    throw new Error('Invalid package.json in ' + directory);
  return { directory, manifest, file };
}

export function dependencies(manifest: Manifest) {
  return {
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.optionalDependencies,
  };
}

function workspace(project: Project) {
  const { workspaces } = project.manifest;
  const npmPatterns = Array.isArray(workspaces) ? workspaces : workspaces?.packages;
  const config = readInitFile(join(project.directory, 'pnpm-workspace.yaml'));
  if (!config.exists) return { patterns: npmPatterns, config };
  const text = config.bytes.toString('utf8');
  const block = /^packages:\s*\r?\n((?:[ \t]+[^\r\n]*\r?\n?)+)/m.exec(text)?.[1];
  const patterns = block?.split(/\r?\n/).flatMap((line) => {
    const match = /^[ \t]+-\s*(['"]?)([!\w.*?/{},-]+)\1\s*(?:#.*)?$/.exec(line);
    if (match) return [match[2]];
    if (!line.trim() || line.trimStart().startsWith('#')) return [];
    throw new Error('Unsupported workspace patterns. Configure the app manually.');
  });
  if (!patterns?.length && /^packages:/m.test(text))
    throw new Error(
      'Cannot read pnpm workspace patterns automatically. Run from a supported standalone app or configure it manually.',
    );
  return { patterns: patterns?.length ? patterns : ['**'], config };
}

function workspaceProjects(root: Project, patterns?: string[]) {
  if (!patterns) return [root];
  if (
    !patterns.every(
      (pattern) =>
        typeof pattern === 'string' &&
        /^[!\w.*?/{},-]+$/.test(pattern) &&
        !pattern.startsWith('/') &&
        !pattern.split('/').includes('..'),
    )
  )
    throw new Error('Unsupported workspace patterns. Configure the app manually.');
  const options = {
    cwd: root.directory,
    exclude: (name: string) => /^(?:\.|node_modules$|dist$|build$)/.test(name),
  };
  const excluded = new Set(
    patterns
      .filter((pattern) => pattern.startsWith('!'))
      .flatMap((pattern) => globSync(pattern.slice(1), options)),
  );
  const directories = new Set(
    patterns
      .filter((pattern) => !pattern.startsWith('!'))
      .flatMap((pattern) => globSync(pattern, options)),
  );
  const members = [...directories].sort().flatMap((directory) => {
    if (directory === '.' || excluded.has(directory)) return [];
    const absolute = join(root.directory, directory);
    const path = relative(root.directory, absolute);
    if (!path) return [];
    if (path === '..' || path.startsWith('..' + sep) || isAbsolute(path))
      throw new Error('Workspace member outside the project. Configure the app manually.');
    if (!lstatSync(absolute).isDirectory() || realpathSync(absolute) !== absolute) return [];
    const member = readManifest(absolute);
    return member ? [member] : [];
  });
  return [root, ...members];
}

export function findProject(directory: string, verb = 'init') {
  let current = realpathSync(directory);
  let nearest: Project | undefined;
  while (true) {
    const project = readManifest(current);
    if (project) {
      nearest ??= project;
      const { patterns, config } = workspace(project);
      if (patterns)
        return { root: project, projects: workspaceProjects(project, patterns), nearest, config };
    }
    if (current === dirname(current)) break;
    current = dirname(current);
  }
  if (!nearest)
    throw new Error(`Run tenaoshi ${verb} from an app or workspace containing package.json.`);
  return { root: nearest, projects: [nearest], nearest, config: workspace(nearest).config };
}

export const lockfiles = {
  pnpm: 'pnpm-lock.yaml',
  npm: 'package-lock.json',
  yarn: 'yarn.lock',
  bun: 'bun.lock',
} as const;
type Manager = keyof typeof lockfiles;

export function managerFor(root: Project, config: InitFile) {
  const declared = root.manifest.packageManager?.split('@')[0];
  if (declared && !Object.hasOwn(lockfiles, declared))
    throw new Error('Unsupported package manager: ' + declared);
  const locks = (Object.keys(lockfiles) as Manager[]).filter((manager) =>
    existsSync(join(root.directory, lockfiles[manager])),
  );
  if (existsSync(join(root.directory, 'bun.lockb')) && !locks.includes('bun')) locks.push('bun');
  if (!declared && locks.length > 1)
    throw new Error(
      'Multiple package-manager lockfiles found. Set packageManager in the workspace manifest or install manually.',
    );
  return (declared as Manager | undefined) ?? locks[0] ?? (config.exists ? 'pnpm' : 'npm');
}

export function command(manager: 'pnpm' | 'npm', args: string[], cwd: string, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const process = spawn(manager, args, {
      cwd,
      signal,
      stdio: 'inherit',
      windowsHide: true,
      shell: globalThis.process.platform === 'win32',
    });
    let failure: Error | undefined;
    process.on('error', (error) => {
      failure = error;
    });
    process.once('close', (status) => {
      if (failure) reject(failure);
      else if (status !== 0) reject(new Error(manager + ' installation did not complete.'));
      else resolve();
    });
  });
}
