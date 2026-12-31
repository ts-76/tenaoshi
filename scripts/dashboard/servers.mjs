import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { pollPreview } from '../acceptance-poll.mjs';
import { repo } from './fixtures.mjs';

const host = '127.0.0.1';
const origin = (port) => 'http://' + host + ':' + port;
async function availablePort() {
  const socket = createServer().listen(0, host);
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

// Next and Nuxt may spawn their own workers. Keep each server in its own process group.
function signalServer(child, signal) {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

async function stop(child) {
  if (child.exitCode !== null || child.signalCode) {
    signalServer(child, 'SIGKILL');
    return;
  }
  const exited = once(child, 'exit');
  const timer = setTimeout(() => signalServer(child, 'SIGKILL'), 5000);
  try {
    signalServer(child, 'SIGTERM');
    await exited;
  } finally {
    clearTimeout(timer);
    signalServer(child, 'SIGKILL');
  }
}

export async function withServers({ app, name, cli, turbo, production, base }, signal, check) {
  const children = [];
  async function start(entry, args, port, path = '/') {
    signal.throwIfAborted();
    const child = spawn(process.execPath, [entry, ...args], {
      cwd: app,
      stdio: ['ignore', 'pipe', 'inherit'],
      detached: process.platform !== 'win32',
      env: {
        ...process.env,
        PORT: String(port),
        ...(production && {
          NODE_ENV: 'production',
          HOST: host,
          NITRO_HOST: host,
          NITRO_PORT: String(port),
        }),
        ASTRO_DEV_BACKGROUND: '0',
        ASTRO_TELEMETRY_DISABLED: '1',
        NUXT_TELEMETRY_DISABLED: '1',
        NEXT_TELEMETRY_DISABLED: '1',
      },
    });
    await once(child, 'spawn');
    children.push(child);
    let startup = '';
    child.stdout.on('data', (chunk) => {
      if (startup.length < 4096) startup += chunk;
      process.stdout.write(chunk);
    });
    const status = await pollPreview(
      async () => {
        signal.throwIfAborted();
        if (child.exitCode !== null || child.signalCode) throw new Error(entry + ' exited early');
        try {
          const response = await fetch(origin(port) + path, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
          });
          await response.body?.cancel();
          return response.status;
        } catch {
          return 0;
        }
      },
      // Nuxt serves a temporary 503 while loading modules.
      (status) => status !== 0 && status !== 503,
      { timeout: 60000, interval: 200 },
    );
    assert.equal(status, 200, 'Server did not start at ' + origin(port));
    return stripVTControlCharacters(startup);
  }
  try {
    const port = await availablePort();
    if (production) {
      await start(join(app, production), [], port);
      return await check(origin(port));
    }
    const entry = name.startsWith('astro')
      ? 'astro/bin/astro.mjs'
      : ({
          next: 'next/dist/bin/next',
          nuxt: 'nuxt/bin/nuxt.mjs',
        }[name] ?? 'vite/bin/vite.js');
    const flags =
      name === 'next'
        ? ['dev', turbo ? '--turbopack' : '--webpack', '--hostname', host]
        : name.startsWith('astro') || name === 'nuxt'
          ? ['dev', '--host', host]
          : ['--host', host, '--strictPort'];
    const rspack = name === 'rsbuild' || name === 'rspack';
    const banner = await start(
      rspack ? join(app, 'compiler.mjs') : join(app, 'node_modules', entry),
      rspack ? [name, 'development'] : [...flags, '--port', String(port)],
      port,
      base,
    );
    if (name === 'next') {
      const bundler = turbo ? 'Turbopack' : 'webpack';
      assert.ok(banner.includes(`Next.js 16.5.1 (${bundler})`), banner);
    }
    let editor = origin(port) + '/__tenaoshi/';
    if (cli) {
      const editorPort = await availablePort();
      await start(join(repo, 'dist/cli.js'), [String(port), '--no-skills'], editorPort);
      editor = origin(editorPort);
    }
    await check(origin(port), editor);
  } finally {
    await Promise.all(children.map(stop));
  }
}
