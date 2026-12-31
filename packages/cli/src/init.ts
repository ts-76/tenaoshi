import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { diagnose } from './doctor.js';
import { frameworkPlan } from './framework-setup.js';
import { planSetup } from './setup.js';
import { applyInitFiles, readInitFile, unchangedInitFile, type InitFile } from './init-files.js';
import {
  command,
  dependencies,
  findProject,
  lockfiles,
  managerFor,
  type Project,
} from './package-project.js';

function framework(project: Project) {
  const deps = dependencies(project.manifest);
  if (
    deps.next &&
    ['app', 'src/app'].some((name) =>
      lstatSync(join(project.directory, name), { throwIfNoEntry: false })?.isDirectory(),
    )
  )
    return 'Next.js';
  if (deps['@sveltejs/kit']) return 'SvelteKit';
  if (deps['@solidjs/start']) return 'SolidStart';
  if (deps.nuxt) return 'Nuxt';
  if (deps.astro) return 'Astro';
  if (deps.vite || deps['vite-plus']) return 'Vite';
}

const manual = 'https://github.com/ts-76/tenaoshi/blob/main/docs/INSTALL.md';

export async function init(directory: string, version: string) {
  const controller = new AbortController();
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const replies = input[Symbol.asyncIterator]();
  const stop = () => {
    controller.abort(new Error('Initialization canceled.'));
    input.close();
  };
  process.on('SIGINT', stop);
  input.on('SIGINT', stop);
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
    let frameworkSetup: ReturnType<typeof frameworkPlan>;
    try {
      frameworkSetup = frameworkPlan(app);
    } catch {
      print('Cannot verify a static setup. Run tenaoshi doctor for manual steps.');
    }
    if (frameworkSetup) print(frameworkSetup.message);
    const plan = !frameworkSetup && label !== 'Next.js' ? planSetup(app, true) : undefined;
    const setupChange = plan && 'change' in plan ? plan.change : undefined;
    const configFile = setupChange && readInitFile(setupChange.path);
    if (configFile && setupChange && !configFile.bytes.equals(Buffer.from(setupChange.source)))
      throw new Error('The project config changed while preparing the setup. Run init again.');
    if (plan) print(plan.message);
    if (!frameworkSetup && !plan?.ok)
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
    if (!installed || setupChange || frameworkSetup?.changes.length) {
      if (!/^(?:y|yes)$/i.test((await ask('Apply these changes? [y/N]')) ?? '')) {
        print('Canceled. No project files changed.');
        return true;
      }
      const sourceInputs = projects.map(({ file }) => file);
      const changes: { before: InitFile; bytes: Buffer }[] =
        configFile && setupChange
          ? [{ before: configFile, bytes: Buffer.from(setupChange.next) }]
          : [];
      if (frameworkSetup) changes.push(...frameworkSetup.changes);
      const verify = () => {
        if (
          frameworkSetup &&
          (!frameworkSetup.inputs.every(unchangedInitFile) ||
            frameworkPlan(app)?.hash !== frameworkSetup.hash)
        )
          throw new Error('Framework files changed. Run init again.');
        controller.signal.throwIfAborted();
        if (setupChange) {
          const latest = planSetup(app, true);
          if (!('change' in latest) || latest.change?.hash !== setupChange.hash)
            throw new Error('The active config changed after review. Run init again.');
        }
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
    if (label === 'Nuxt' || label === 'SvelteKit' || label === 'SolidStart')
      print(
        'Start the app in development mode, then run ' +
          exec +
          ' tenaoshi <app-port> in another terminal.',
      );
    else if (label === 'Next.js')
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
