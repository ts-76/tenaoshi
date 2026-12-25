import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { expect, test } from 'playwright/test';
import { acceptanceDiagnostics } from './acceptance-diagnostics.mjs';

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

  const steps = JSON.parse(await readFile(info.outputPath('acceptance', 'steps.json'), 'utf8'));
  expect(steps.stages.at(-1)).toMatchObject({ name: 'secondary tab wait', status: 'timeout' });
  expect(steps.events.filter((event) => event.kind === 'console error')).toHaveLength(1);
  expect(steps.artifacts).toEqual({ screenshot: 'failure.png', trace: 'trace.zip' });
  const actual = await readFile(info.outputPath('acceptance', 'failure.png'));
  assert.ok(actual.equals(expected), 'failure.png should show the active secondary tab');
  expect((await stat(info.outputPath('acceptance', 'trace.zip'))).size).toBeGreaterThan(0);
});
