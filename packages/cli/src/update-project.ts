import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { isRegistryDependency } from '@tenaoshi/server';
import { applyInitFiles, readInitFile, unchangedInitFile, type InitFile } from './init-files.js';
import { command, dependencies, findProject, lockfiles, managerFor } from './package-project.js';

const dependencyGroups = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

export function locateUpdate(directory: string, explicit: boolean) {
  const { root, projects, nearest, config } = findProject(directory, 'update');
  const candidates = projects.filter(({ manifest }) =>
    dependencyGroups.some((group) => Object.hasOwn(manifest[group] ?? {}, 'tenaoshi')),
  );
  const selected =
    explicit || nearest.directory !== root.directory
      ? candidates.find(({ directory }) => directory === nearest.directory)
      : candidates.length === 1
        ? candidates[0]
        : undefined;
  if (!selected && !explicit && nearest.directory === root.directory && candidates.length > 1)
    throw new Error(
      'Multiple apps declare tenaoshi. Pass an app directory: ' +
        candidates.map(({ directory }) => relative(root.directory, directory) || '.').join(', '),
    );
  if (!selected) throw new Error('Select an app that declares tenaoshi as a direct dependency.');
  return { root, projects, selected, config, manager: managerFor(root, config) };
}

const commands = {
  npm: {
    stage: [
      'install',
      '--package-lock-only',
      '--package-lock',
      '--no-global',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
    ],
    install: [
      'ci',
      '--no-global',
      '--no-dry-run',
      '--include=dev',
      '--include=optional',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
    ],
  },
  pnpm: {
    stage: [
      'install',
      '--lockfile-only',
      '--no-frozen-lockfile',
      '--ignore-pnpmfile',
      '--ignore-scripts',
    ],
    install: [
      'install',
      '--frozen-lockfile',
      '--prod=false',
      '--ignore-pnpmfile',
      '--ignore-scripts',
    ],
  },
};

export function planUpdate(target: ReturnType<typeof locateUpdate>) {
  const { manager, root, projects, selected, config } = target;
  if (manager !== 'npm' && manager !== 'pnpm')
    throw new Error(
      'Apply and rollback support npm and pnpm. Update this ' + manager + ' app manually.',
    );

  const groups = dependencyGroups.filter((group) =>
    Object.hasOwn(selected.manifest[group] ?? {}, 'tenaoshi'),
  );
  const group = groups[0];
  const spec = selected.manifest[group]?.tenaoshi;
  if (groups.length !== 1 || typeof spec !== 'string' || !isRegistryDependency(spec))
    throw new Error('Update requires a single registry dependency for tenaoshi.');

  const lock = readInitFile(join(root.directory, lockfiles[manager]));
  if (!lock.exists)
    throw new Error(
      'A committed ' + lockfiles[manager] + ' is required to recover the previous installation.',
    );
  const files = [selected.file, lock];
  const hooks = ['npm-shrinkwrap.json', '.pnpmfile.cjs', '.pnpmfile.mjs', '.pnpmfile.js'];
  const configs = projects.flatMap(({ directory }) =>
    ['.npmrc', ...hooks].map((name) => readInitFile(join(directory, name))),
  );
  if (
    configs.some((entry) => entry.exists && hooks.includes(basename(entry.path))) ||
    projects.some(({ manifest }) =>
      Object.entries(dependencies(manifest)).some(
        ([name, value]) =>
          /^(?:file|link|portal|patch|\.{1,2}\/|\/)/.test(value) ||
          (name === 'tenaoshi' && !isRegistryDependency(value)),
      ),
    )
  )
    throw new Error(
      'Projects using local dependency files, shrinkwrap, or package-manager hooks require manual updates.',
    );

  const inputs = [...projects.map(({ file }) => file), lock, config, ...configs];
  const { stage, install } = commands[manager];
  return {
    root: root.directory,
    app: selected.directory,
    files,
    inputs,
    manager,
    stage,
    install,
    group,
    spec,
  };
}

type Plan = ReturnType<typeof planUpdate>;

function git(plan: Plan, ...args: string[]) {
  return execFileSync('git', ['--no-optional-locks', '--literal-pathspecs', ...args], {
    cwd: plan.root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

export function requireCommittedFiles(plan: Plan) {
  const paths = plan.inputs
    .filter(
      ({ path, exists }) =>
        exists &&
        (basename(path) === 'package.json' ||
          path === plan.files[1].path ||
          basename(path) === 'pnpm-workspace.yaml'),
    )
    .map(({ path }) => relative(plan.root, path).split(sep).join('/'));
  try {
    const tracked = new Set(
      git(plan, 'ls-files', '-v', '-z', '--', ...paths)
        .split('\0')
        .filter((entry) => entry.startsWith('H '))
        .map((entry) => entry.slice(2)),
    );
    if (
      paths.every((path) => tracked.has(path)) &&
      !git(plan, 'status', '--porcelain=v1', '--', ...paths)
    )
      return;
  } catch {
    // A missing or unreadable index cannot establish that the inputs are clean.
  }
  throw new Error(
    'Commit or set aside changes to workspace package.json files, the workspace definition, and the shared lockfile before updating. Apply requires tracked, clean files in Git.',
  );
}

function verifyInputs(plan: Plan, expected = plan.inputs) {
  for (const file of expected)
    if (realpathSync(dirname(file.path)) !== dirname(file.path) || !unchangedInitFile(file))
      throw new Error('Project file changed: ' + file.path);
  const fresh = locateUpdate(plan.app, true);
  if (
    fresh.manager !== plan.manager ||
    fresh.root.directory !== plan.root ||
    fresh.projects.map(({ file }) => file.path).join('\0') !==
      plan.inputs
        .filter(({ path }) => basename(path) === 'package.json')
        .map(({ path }) => path)
        .join('\0')
  )
    throw new Error('The workspace or package manager changed. Review the plan again.');
}

export async function stageUpdate(plan: Plan, manifest: Buffer, signal: AbortSignal) {
  verifyInputs(plan);
  requireCommittedFiles(plan);
  const scratch = mkdtempSync(join(tmpdir(), 'tenaoshi-update-'));
  try {
    const inScratch = (file: InitFile) => join(scratch, relative(plan.root, file.path));
    for (const file of plan.inputs.filter(({ exists }) => exists)) {
      const destination = inScratch(file);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, file === plan.files[0] ? manifest : file.bytes, { mode: 0o600 });
    }
    await command(plan.manager, plan.stage, scratch, signal);
    const lock = readInitFile(inScratch(plan.files[1]));
    if (!lock.exists || !lock.bytes.length)
      throw new Error('The package manager did not generate a lockfile.');
    return [manifest, lock.bytes];
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const backupNames = ['package.json', 'lockfile'];

function requireUnstagedRollback(plan: Plan) {
  const paths = plan.files.map(({ path }) => relative(plan.root, path));
  if (git(plan, 'diff', '--cached', '--name-only', '--', ...paths))
    throw new Error(
      'Set aside staged changes to the target package.json and lockfile before rolling back.',
    );
}

export function readRollback(plan: Plan, id: string) {
  if (!/^tenaoshi-update-[0-9A-Za-z]{6}$/.test(id)) throw new Error('Invalid update receipt ID.');
  requireUnstagedRollback(plan);
  const receipt = join(git(plan, 'rev-parse', '--absolute-git-dir'), id);
  const meta = JSON.parse(readFileSync(join(receipt, 'receipt.json'), 'utf8'));
  if (meta.app !== plan.app || meta.root !== plan.root || meta.manager !== plan.manager)
    throw new Error('This receipt belongs to a different app or workspace.');
  const bytes = backupNames.map((name, index) => {
    const file = plan.files[index];
    if (
      file.mode !== meta.modes[index] ||
      !readFileSync(join(receipt, name + '.after')).equals(file.bytes)
    )
      throw new Error(
        'Project file changed since the update: ' +
          file.path +
          '\nCompare it with the backups in ' +
          receipt +
          ' before restoring.',
      );
    return readFileSync(join(receipt, name + '.before'));
  });
  return { receipt, bytes };
}

export async function applyUpdate(
  plan: Plan,
  bytes: Buffer[],
  signal: AbortSignal,
  verifyInstalled: () => void,
  rollbackReceipt?: string,
) {
  const gitDir = git(plan, 'rev-parse', '--absolute-git-dir');
  const mutex = join(gitDir, 'tenaoshi-update.lock');
  try {
    mkdirSync(mutex, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new Error(
      'An update or rollback holds ' +
        mutex +
        '. If it was interrupted, check that it has stopped before removing this directory.',
    );
  }
  let receipt = rollbackReceipt;
  try {
    signal.throwIfAborted();
    verifyInputs(plan);
    if (rollbackReceipt) requireUnstagedRollback(plan);
    else {
      requireCommittedFiles(plan);
      receipt = mkdtempSync(join(gitDir, 'tenaoshi-update-'));
      writeFileSync(
        join(receipt, 'receipt.json'),
        JSON.stringify({
          app: plan.app,
          root: plan.root,
          manager: plan.manager,
          modes: plan.files.map(({ mode }) => mode),
        }),
        { mode: 0o600 },
      );
      for (const [index, name] of backupNames.entries()) {
        writeFileSync(join(receipt, name + '.before'), plan.files[index].bytes, { mode: 0o600 });
        writeFileSync(join(receipt, name + '.after'), bytes[index], { mode: 0o600 });
      }
    }
    await applyInitFiles(
      plan.files.map((before, index) => ({ before, bytes: bytes[index] })),
      () => verifyInputs(plan),
      async () => {
        const written = new Set(plan.files);
        const expected = plan.inputs.map((file) =>
          written.has(file) ? readInitFile(file.path) : file,
        );
        await command(plan.manager, plan.install, plan.root, signal);
        verifyInputs(plan, expected);
        verifyInstalled();
      },
    );
    return basename(receipt!);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!receipt) throw error;
    throw new Error(
      message +
        '\nRecovery copies: ' +
        receipt +
        '\nCompare the files with these copies. Once the manifest and lockfile agree, reinstall from ' +
        plan.root +
        ' with ' +
        [plan.manager, ...plan.install].join(' ') +
        '.',
    );
  } finally {
    rmSync(mutex, { force: true, recursive: true });
  }
}
