import { mkdirSync, writeFileSync } from 'node:fs';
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
  let tracedContext;
  let finished = false;
  const observedPages = new WeakSet();
  const elapsed = (since) => Math.round(performance.now() - since);

  function report(status, artifacts = {}, durationMs = elapsed(phaseStart)) {
    try {
      mkdirSync(output, { recursive: true, mode: 0o700 });
      writeFileSync(
        join(output, 'steps.json'),
        JSON.stringify(
          {
            elapsedMs: elapsed(start),
            stages: [...stages, { name: phase, durationMs, status }],
            events,
            omitted,
            artifacts,
          },
          null,
          2,
        ) + '\n',
        { mode: 0o600 },
      );
    } catch {
      console.error('Could not save acceptance diagnostics');
    }
  }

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
      // Keep the latest checkpoint even if the outer runner kills a stuck child.
      report('running');
    },
    async observe(browserPage) {
      if (!output) return;
      page = browserPage;
      const context = page.context();
      if (tracedContext !== context) {
        await tracedContext?.tracing.stop();
        tracedContext = undefined;
        await context.tracing.start({ screenshots: false, snapshots: true, sources: false });
        tracedContext = context;
      }
      if (observedPages.has(page)) return;
      observedPages.add(page);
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
      const durationMs = elapsed(phaseStart);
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
      if (tracedContext) {
        try {
          await tracedContext.tracing.stop({ path: join(output, 'trace.zip') });
          artifacts.trace = 'trace.zip';
        } catch {
          artifacts.trace = 'unavailable';
        }
      }
      report(error ? failure : 'passed', artifacts, durationMs);
    },
  };
}
