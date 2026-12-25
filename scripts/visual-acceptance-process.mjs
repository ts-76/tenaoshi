import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export async function runVisualAcceptance(args, output, { cwd, env, timeout }) {
  const start = performance.now();
  const killSignal = 'SIGKILL';
  try {
    await exec(process.execPath, args, { cwd, env, timeout, killSignal });
  } catch (error) {
    // execFile reports other causes, including an exceeded output buffer, with a code.
    const timedOut = error.killed && error.code === null && error.signal === killSignal;
    const elapsedMs = Math.round(performance.now() - start);
    const steps = await readFile(join(output, 'steps.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => ({}));
    const last = steps.stages?.at(-1);
    const result = {
      status: timedOut ? 'child-timeout' : 'child-failure',
      elapsedMs,
      timeoutMs: timeout,
      lastStage: last?.name ?? null,
    };
    await mkdir(output, { recursive: true, mode: 0o700 });
    await writeFile(join(output, 'runner.json'), JSON.stringify(result, null, 2) + '\n', {
      mode: 0o600,
    });

    // Keep stdout and stderr out of both the test error and its artifacts.
    const location = last ? ` at "${last.name}"` : '';
    const reason = timedOut
      ? `child process timed out after ${elapsedMs} ms (limit ${timeout} ms)`
      : 'child process failed';
    const details =
      last && last.status !== 'running' ? ` (${last.status}, ${last.durationMs} ms)` : '';
    throw new Error(`Acceptance ${reason}${location}${details}. See the acceptance artifacts.`);
  }
}
