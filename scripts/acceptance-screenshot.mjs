import { join } from 'node:path';

export const visualAcceptance = Boolean(process.env.TENAOSHI_VISUAL_CAPTURE);

export async function captureAcceptance(page, name) {
  if (!visualAcceptance) return;
  const output = process.env.TENAOSHI_ACCEPTANCE_OUTPUT;
  if (!output) throw new Error('Set TENAOSHI_ACCEPTANCE_OUTPUT for visual capture');

  await page.clock.setFixedTime(new Date('2026-01-01T12:00:00Z'));
  if (name === 'hmr-recovered') {
    if (process.env.TENAOSHI_VISUAL_PROBE === 'shift') {
      await page.addStyleTag({ content: '.workbench-header { margin-left: 16px }' });
    }
    if (process.env.TENAOSHI_VISUAL_PROBE === 'timeout') {
      await page.locator('[data-fixture-never-ready]').waitFor({ timeout: 750 });
    }
  }
  await page.mouse.move(0, 0);
  await Promise.all(
    page.frames().map((frame) => frame.evaluate(() => document.fonts.ready.then(() => {}))),
  );
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await page.screenshot({
    path: join(output, name + '.png'),
    animations: 'disabled',
    caret: 'hide',
    scale: 'css',
  });
}
