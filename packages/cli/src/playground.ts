import { spawn, spawnSync } from 'node:child_process';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const windows = process.platform === 'win32';
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const template = join(packageRoot, 'examples', 'first-edit');
const sampleFiles = ['App.jsx', 'card.css', 'index.html', 'package.json', 'vite.config.js'];

async function runChild(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  finishOnExit = false,
) {
  signal.throwIfAborted();
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: !windows,
    shell: windows && command === 'pnpm',
  });
  const exited = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (finishOnExit && code === 0) resolve();
      else reject(new Error(`${command} exited (${signal ?? code})`));
    });
  });
  let interrupt: () => void;
  const interrupted = new Promise<void>((resolve) => {
    interrupt = resolve;
    signal.addEventListener('abort', interrupt, { once: true });
  });

  try {
    await Promise.race([exited, interrupted]);
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', interrupt!);
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const pid = child.pid;
      if (windows) {
        spawnSync('taskkill.exe', ['/pid', String(pid), '/t', '/f'], { windowsHide: true });
        child.kill();
        await exited.catch(() => {});
      } else {
        const kill = (signal: NodeJS.Signals) => {
          try {
            process.kill(-pid, signal);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
          }
        };
        kill('SIGTERM');
        const force = setTimeout(() => kill('SIGKILL'), 3000);
        try {
          await exited.catch(() => {});
        } finally {
          clearTimeout(force);
        }
      }
    }
  }
}

export async function playground() {
  const stop = new AbortController();
  const onInterrupt = () => stop.abort(130);
  const onTerminate = () => stop.abort(143);
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onTerminate);
  let directory: string | undefined;
  let input: ReturnType<typeof createInterface> | undefined;

  try {
    const manifest = JSON.parse(await readFile(join(template, 'package.json'), 'utf8'));
    directory = await mkdtemp(join(await realpath(tmpdir()), 'tenaoshi-playground-'));
    // Install the sample's React dependencies once. Reuse the Vite and editor from this package.
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({ private: true, dependencies: manifest.dependencies }),
    );
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/^(git_|(?:pnpm|npm)_config_)/i.test(key)),
    );
    env.GIT_CEILING_DIRECTORIES = dirname(directory);
    const annotations = join(directory, 'annotations');
    env.TENAOSHI_ANNOTATION_STATE_DIR = annotations;
    env.TENAOSHI_PLAYGROUND = '1';
    delete env.TENAOSHI_MCP_TOKEN;
    console.log('[Tenaoshi] Preparing playground dependencies…');
    await runChild(
      'pnpm',
      [
        'install',
        '--ignore-scripts',
        '--ignore-pnpmfile',
        '--ignore-workspace',
        '--lockfile-dir=.',
        '--config.modules-dir=node_modules',
        '--config.virtual-store-dir=node_modules/.pnpm',
        '--no-frozen-lockfile',
        '--prod',
      ],
      directory,
      env,
      stop.signal,
      true,
    );
    const vite = dirname(createRequire(import.meta.url).resolve('vite/package.json'));
    const linkType = windows ? 'junction' : 'dir';
    await symlink(vite, join(directory, 'node_modules', 'vite'), linkType);
    await symlink(packageRoot, join(directory, 'node_modules', 'tenaoshi'), linkType);

    const app = join(directory, 'app');
    let reset = new AbortController();
    input = createInterface({ input: process.stdin, terminal: false });
    input.on('line', (line) => {
      if (line.trim() === 'reset') reset.abort();
    });
    while (!stop.signal.aborted) {
      await Promise.all(
        [app, annotations].map((path) => rm(path, { recursive: true, force: true })),
      );
      await mkdir(app);
      await Promise.all(sampleFiles.map((file) => copyFile(join(template, file), join(app, file))));
      console.log(`[Tenaoshi] Playground files: ${app}`);
      console.log('[Tenaoshi] Enter reset to start over, or press Ctrl+C to exit.');
      const signal = AbortSignal.any([stop.signal, reset.signal]);
      try {
        await runChild(
          process.execPath,
          [join(vite, 'bin', 'vite.js'), '--host', '127.0.0.1'],
          app,
          env,
          signal,
        );
      } catch (error) {
        if (!signal.aborted) throw error;
      }
      reset = new AbortController();
    }
  } catch (error) {
    if (!stop.signal.aborted) {
      console.error(
        `[Tenaoshi] Playground failed: ${error instanceof Error ? error.message : error}`,
      );
      process.exitCode = 1;
    }
  } finally {
    input?.close();
    process.stdin.pause();
    try {
      if (directory) await rm(directory, { recursive: true, force: true });
    } finally {
      if (stop.signal.aborted) process.exitCode = stop.signal.reason;
      process.off('SIGINT', onInterrupt);
      process.off('SIGTERM', onTerminate);
    }
  }
}
