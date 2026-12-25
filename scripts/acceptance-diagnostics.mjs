import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { errors } from 'playwright';

// Only opt in from acceptance scripts that create their own synthetic workspace.
export function acceptanceDiagnostics() {
  const output = process.env.TENAOSHI_ACCEPTANCE_OUTPUT;
  const stages = [];
  const events = [];
  const omitted = {};
  const start = performance.now();
  let phase = 'fixture setup';
  let phaseStart = start;
  let page;
  let tracing = false;
  let finished = false;
  const elapsed = (since) => Math.round(performance.now() - since);

  function record(kind) {
    if (events.length < 200) events.push({ kind, phase, elapsedMs: elapsed(start) });
    else omitted[kind] = (omitted[kind] ?? 0) + 1;
  }

  return {
    step(name) {
      if (!output) return;
      stages.push({ name: phase, durationMs: elapsed(phaseStart), status: 'passed' });
      phase = name;
      phaseStart = performance.now();
    },
    async observe(browserPage) {
      if (!output) return;
      page = browserPage;
      await mkdir(output, { recursive: true, mode: 0o700 });
      // Console bodies, URLs, errors and stacks can carry tokens or personal paths.
      page.on('console', (message) => {
        const type = message.type();
        if (type === 'warning' || type === 'error') record('console ' + type);
      });
      page.on('pageerror', () => record('page error'));
      page.on('crash', () => record('page crash'));
      page.on('websocket', (socket) => {
        record('WebSocket opened');
        socket.on('close', () => record('WebSocket closed'));
        socket.on('socketerror', () => record('WebSocket error'));
      });
      await page.context().tracing.start({ screenshots: false, snapshots: true, sources: false });
      tracing = true;
    },
    async finish(error) {
      if (!output || finished) return;
      finished = true;
      const failure =
        error instanceof errors.TimeoutError
          ? 'timeout'
          : error?.code === 'ERR_ASSERTION'
            ? 'assertion'
            : 'error';
      stages.push({
        name: phase,
        durationMs: elapsed(phaseStart),
        status: error ? failure : 'passed',
      });
      const artifacts = {};
      if (error && page) {
        try {
          await page.screenshot({
            path: join(output, 'failure.png'),
            animations: 'disabled',
            caret: 'hide',
            timeout: 5000,
          });
          artifacts.screenshot = 'failure.png';
        } catch {
          artifacts.screenshot = 'unavailable';
        }
      }
      if (tracing) {
        try {
          await page.context().tracing.stop({ path: join(output, 'trace.zip') });
          artifacts.trace = 'trace.zip';
        } catch {
          artifacts.trace = 'unavailable';
        }
      }
      try {
        await mkdir(output, { recursive: true, mode: 0o700 });
        await writeFile(
          join(output, 'steps.json'),
          JSON.stringify(
            {
              elapsedMs: elapsed(start),
              stages,
              events,
              omitted,
              artifacts,
            },
            null,
            2,
          ) + '\n',
        );
      } catch {
        console.error('Could not save acceptance diagnostics');
      }
    },
  };
}
