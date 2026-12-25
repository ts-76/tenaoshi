import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'playwright/test';
import { acceptanceDiagnostics } from './acceptance-diagnostics.mjs';
import { runVisualAcceptance } from './visual-acceptance-process.mjs';

test('visual diagnostics capture the failing page after changing contexts', async ({ browser }) => {
  const info = test.info();
  const previous = process.env.TENAOSHI_ACCEPTANCE_OUTPUT;
  process.env.TENAOSHI_ACCEPTANCE_OUTPUT = info.outputPath('acceptance');
  const diagnostics = acceptanceDiagnostics();
  if (previous === undefined) delete process.env.TENAOSHI_ACCEPTANCE_OUTPUT;
  else process.env.TENAOSHI_ACCEPTANCE_OUTPUT = previous;

  const mainContext = await browser.newContext();
  const main = await mainContext.newPage();
  const firstVisit = await browser.newPage();
  await diagnostics.observe(firstVisit);
  await firstVisit.setContent('<h1>First visit fixture</h1>');
  await diagnostics.observe(main);
  await firstVisit.close();

  const otherTab = await mainContext.newPage();
  diagnostics.step('secondary tab wait');
  const stepsPath = info.outputPath('acceptance', 'steps.json');
  const running = JSON.parse(await readFile(stepsPath, 'utf8'));
  expect(running.stages.at(-1)).toEqual({ name: 'secondary tab wait', status: 'running' });
  await diagnostics.observe(otherTab);
  await otherTab.setContent('<h1>Secondary tab fixture</h1>');
  const consoleEvent = otherTab.waitForEvent('console');
  await otherTab.evaluate(() => console.error('Synthetic tab error'));
  await consoleEvent;
  const expected = await otherTab.screenshot({ animations: 'disabled', caret: 'hide' });
  const error = await otherTab
    .locator('#missing')
    .waitFor({ timeout: 100 })
    .catch((err) => err);
  await diagnostics.finish(error);

  const steps = JSON.parse(await readFile(stepsPath, 'utf8'));
  expect(steps.stages.at(-1)).toMatchObject({ name: 'secondary tab wait', status: 'timeout' });
  expect(steps.events.filter((event) => event.kind === 'console error')).toHaveLength(1);
  expect(steps.artifacts).toEqual({ screenshot: 'failure.png', trace: 'trace.zip' });
  const actual = await readFile(info.outputPath('acceptance', 'failure.png'));
  assert.ok(actual.equals(expected), 'failure.png should show the active secondary tab');
  expect((await stat(info.outputPath('acceptance', 'trace.zip'))).size).toBeGreaterThan(0);
});

test('visual diagnostics report the runner deadline for a stuck child', async () => {
  const info = test.info();
  const output = info.outputPath('acceptance');
  const timeout = 2000;
  const fixture = `
    import { mkdirSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    const output = process.env.TENAOSHI_ACCEPTANCE_OUTPUT;
    mkdirSync(output, { recursive: true });
    writeFileSync(join(output, 'steps.json'), JSON.stringify({
      stages: [{ name: 'waiting on the fixture', status: 'running' }],
    }));
    console.error('Synthetic child stderr');
    setInterval(() => {}, 1000);
  `;
  await expect(
    runVisualAcceptance(['--input-type=module', '-e', fixture], output, {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      env: { TENAOSHI_ACCEPTANCE_OUTPUT: output },
      timeout,
    }),
  ).rejects.toThrow(
    /^Acceptance child process timed out after \d+ ms \(limit 2000 ms\) at "waiting on the fixture"\. See the acceptance artifacts\.$/,
  );

  const read = async (name) =>
    JSON.parse(await readFile(info.outputPath('acceptance', name), 'utf8'));
  const steps = await read('steps.json');
  expect(steps.stages.at(-1)).toEqual({ name: 'waiting on the fixture', status: 'running' });
  const runner = await read('runner.json');
  expect(runner).toEqual({
    status: 'child-timeout',
    elapsedMs: expect.any(Number),
    timeoutMs: timeout,
    lastStage: 'waiting on the fixture',
  });
  expect(runner.elapsedMs).toBeGreaterThanOrEqual(timeout);
});
