import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import {
  existsSync,
  globSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { diagnose } from './doctor.js';
import { planSetup } from './setup.js';
import { applyInitFiles, readInitFile, unchangedInitFile, type InitFile } from './init-files.js';

type Manifest = {
  name?: string;
  packageManager?: string;
  workspaces?: string[] | { packages?: string[] };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
};

type Project = { directory: string; manifest: Manifest; file: InitFile };

function readManifest(directory: string): Project | undefined {
  const file = readInitFile(join(directory, 'package.json'));
  if (!file.exists) return;
  const manifest: Manifest = JSON.parse(file.bytes.toString('utf8'));
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
    throw new Error('Invalid package.json in ' + directory);
  return { directory, manifest, file };
}

function dependencies(manifest: Manifest) {
  return {
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.optionalDependencies,
  };
}

function framework(project: Project) {
  const deps = dependencies(project.manifest);
  if (
    deps.next &&
    ['app', 'src/app'].some((name) =>
      lstatSync(join(project.directory, name), { throwIfNoEntry: false })?.isDirectory(),
    )
  )
    return 'Next.js';
  if (deps.astro) return 'Astro';
  if (deps.vite || deps['vite-plus']) return 'Vite';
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
      'Cannot read pnpm workspace patterns automatically. Run init from a supported standalone app or configure it manually.',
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

function findProject(directory: string) {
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
    throw new Error('Run tenaoshi init from an app or workspace containing package.json.');
  return { root: nearest, projects: [nearest], nearest, config: workspace(nearest).config };
}

const lockfiles = {
  pnpm: 'pnpm-lock.yaml',
  npm: 'package-lock.json',
  yarn: 'yarn.lock',
  bun: 'bun.lock',
} as const;
type Manager = keyof typeof lockfiles;

function managerFor(root: Project, config: InitFile) {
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

function command(manager: 'pnpm' | 'npm', args: string[], cwd: string, signal: AbortSignal) {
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

const manual = 'https://github.com/ts-76/tenaoshi/blob/main/docs/INSTALL.md';

export async function init(directory: string, version: string) {
  const controller = new AbortController();
  const stop = () => controller.abort(new Error('Initialization canceled.'));
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const replies = input[Symbol.asyncIterator]();
  process.on('SIGINT', stop);
  input.on('SIGINT', () => {
    stop();
    input.close();
  });
  const print = (text: string) => console.log(stripVTControlCharacters(text));
  async function ask(prompt: string) {
    print(prompt);
    return (await replies.next()).value?.trim();
  }
  try {
    const { root, projects, nearest, config } = findProject(directory);
    const candidates = projects.filter(framework);
    if (!candidates.length)
      throw new Error('No Vite, Astro or Next.js App Router app was found. See ' + manual);
    let selected = candidates[0];
    if (nearest.directory !== root.directory) {
      const member = candidates.find((candidate) => candidate.directory === nearest.directory);
      if (!member)
        throw new Error('Run init from a supported workspace app or the workspace root.');
      selected = member;
    } else if (candidates.length > 1) {
      candidates.forEach((app, index) =>
        print(
          `${index + 1}. ${relative(root.directory, app.directory) || '.'} (${framework(app)})`,
        ),
      );
      const choice = await ask('Select an app number. Press Enter to cancel.');
      if (!choice) return true;
      if (!/^\d+$/.test(choice) || !candidates[Number(choice) - 1])
        throw new Error('Choose one of the listed app numbers.');
      selected = candidates[Number(choice) - 1];
    }
    const manager = managerFor(root, config);
    const app = selected.directory;
    const label = framework(selected)!;
    print(`${relative(root.directory, app) || '.'} · ${label} · ${manager}`);
    const plan = label === 'Vite' ? planSetup(app, true) : undefined;
    const setupChange = plan && 'change' in plan ? plan.change : undefined;
    const configFile = setupChange && readInitFile(setupChange.path);
    if (configFile && setupChange && !configFile.bytes.equals(Buffer.from(setupChange.source)))
      throw new Error('The Vite config changed while preparing the setup. Run init again.');
    if (plan) print(plan.message);
    if (!plan?.ok || label !== 'Vite')
      print(
        'Review the framework setup instructions: ' +
          manual +
          (label === 'Next.js' ? '#nextjs-app-router' : '#add-to-an-existing-app'),
      );

    const declared = !!dependencies(selected.manifest).tenaoshi;
    let installed = false;
    if (declared) {
      try {
        createRequire(selected.file.path).resolve(
          label === 'Next.js' ? 'tenaoshi/next-loader' : 'tenaoshi/vite-plugin',
        );
        installed = true;
      } catch {
        // A declared package can still need installation.
      }
    }
    if (!installed && (manager === 'yarn' || manager === 'bun')) {
      print(
        `Run ${manager} ${declared ? 'install' : 'add -D tenaoshi'} in the selected app, then follow ${manual}`,
      );
      return true;
    }
    if (!installed)
      print(
        declared
          ? `Install the declared dependencies with ${manager} install.`
          : `Add tenaoshi@${version} to devDependencies using ${manager}. Update ${lockfiles[manager]}.`,
      );
    if (!installed || setupChange) {
      if (!/^(?:y|yes)$/i.test((await ask('Apply these changes? [y/N]')) ?? '')) {
        print('Canceled. No project files changed.');
        return true;
      }
      const sourceInputs = projects.map(({ file }) => file);
      const changes: { before: InitFile; bytes: Buffer }[] =
        configFile && setupChange
          ? [{ before: configFile, bytes: Buffer.from(setupChange.next) }]
          : [];
      const verify = () => {
        controller.signal.throwIfAborted();
        for (const file of sourceInputs)
          if (!unchangedInitFile(file)) throw new Error('Project file changed: ' + file.path);
      };
      if (!installed && (manager === 'pnpm' || manager === 'npm')) {
        if (
          ['.pnpmfile.cjs', '.pnpmfile.mjs', 'npm-shrinkwrap.json'].some((file) =>
            existsSync(join(root.directory, file)),
          ) ||
          projects.some(({ manifest }) =>
            Object.values(dependencies(manifest)).some((value) =>
              /^(?:file|link|portal|patch):/.test(value),
            ),
          )
        )
          throw new Error(
            'Local dependency files or package-manager hooks need manual setup. See ' + manual,
          );
        const lock = readInitFile(join(root.directory, lockfiles[manager]));
        const npmrc = readInitFile(join(root.directory, '.npmrc'));
        const appNpmrc = app === root.directory ? npmrc : readInitFile(join(app, '.npmrc'));
        const inputs = [...new Set([...sourceInputs, lock, config, npmrc, appNpmrc])];
        verify();
        const scratch = mkdtempSync(join(tmpdir(), 'tenaoshi-init-'));
        try {
          const scratchPath = (file: string) => join(scratch, relative(root.directory, file));
          for (const file of inputs.filter((file) => file.exists)) {
            const destination = scratchPath(file.path);
            mkdirSync(dirname(destination), { recursive: true });
            writeFileSync(destination, file.bytes, { mode: 0o600 });
          }
          const dry =
            manager === 'pnpm'
              ? ['--lockfile-only', '--ignore-scripts']
              : ['--package-lock-only', '--ignore-scripts'];
          const args = declared
            ? ['install', ...dry]
            : [manager === 'pnpm' ? 'add' : 'install', '-D', ...dry, 'tenaoshi@' + version];
          if (manager === 'pnpm' && !declared && config.exists && app === root.directory)
            args.push('--workspace-root');
          await command(manager, args, scratchPath(app), controller.signal);
          const stagedManifest = readInitFile(scratchPath(selected.file.path));
          const stagedLock = readInitFile(scratchPath(lock.path));
          if (!stagedManifest.exists || !stagedLock.exists)
            throw new Error(
              'The package manager did not generate the expected manifest and lockfile.',
            );
          for (const file of inputs)
            if (!unchangedInitFile(file)) throw new Error('Project file changed: ' + file.path);
          changes.push(
            { before: selected.file, bytes: stagedManifest.bytes },
            { before: lock, bytes: stagedLock.bytes },
          );
          await applyInitFiles(changes, verify, () =>
            command(
              manager,
              manager === 'pnpm'
                ? ['install', '--frozen-lockfile', '--ignore-scripts']
                : ['install', '--no-save', '--ignore-scripts'],
              app,
              controller.signal,
            ),
          );
        } finally {
          rmSync(scratch, { recursive: true, force: true });
        }
      } else await applyInitFiles(changes, verify, async () => {});
    }
    const result = diagnose(app);
    print(`[Tenaoshi] ${result.status}: ${result.message}`);
    if (app !== directory) print('Start from ' + app + '.');
    const exec = manager === 'npm' ? 'npx' : manager + ' exec';
    if (label === 'Next.js')
      print(
        `Run ${exec} next dev --webpack, then ${exec} tenaoshi <app-port> in another terminal.`,
      );
    else
      print(
        selected.manifest.scripts?.dev
          ? `Run ${manager} run dev and open the printed editor URL.`
          : `Run ${exec} ${label === 'Astro' ? 'astro' : 'vite'} dev and open the printed editor URL.`,
      );
    print(
      `Optional: ${exec} tenaoshi install-skills. MCP setup: ${manual}#separate-editor-process`,
    );
    return true;
  } catch (error) {
    print(error instanceof Error ? error.message : String(error));
    return false;
  } finally {
    input.close();
    process.off('SIGINT', stop);
  }
}
