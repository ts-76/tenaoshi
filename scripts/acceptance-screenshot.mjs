import { join } from 'node:path';

export const visualAcceptance = Boolean(process.env.TENAOSHI_VISUAL_CAPTURE);

export async function captureAcceptance(page, name) {
  if (!visualAcceptance) return;
  const output = process.env.TENAOSHI_ACCEPTANCE_OUTPUT;
  if (!output) throw new Error('Set TENAOSHI_ACCEPTANCE_OUTPUT for visual capture');

  if (name === 'hmr-recovered') {
    if (process.env.TENAOSHI_VISUAL_PROBE === 'shift') {
      await page.addStyleTag({ content: '.workbench-header { margin-left: 16px }' });
    }
    if (process.env.TENAOSHI_VISUAL_PROBE === 'timeout') {
      await page.locator('[data-fixture-never-ready]').waitFor({ timeout: 750 });
    }
  }
  await page.mouse.move(-1, -1);
  await Promise.all(
    page.frames().map((frame) =>
      frame.evaluate(async () => {
        let timer;
        try {
          await Promise.race([
            document.fonts.ready,
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error('Fixture fonts did not load')), 5000);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }),
    ),
  );
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  const time = await page.evaluate(() => Date.now());
  const start = performance.now();
  await page.clock.setFixedTime(new Date('2026-01-01T12:00:00Z'));
  try {
    await page.screenshot({
      path: join(output, name + '.png'),
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      // Keep ephemeral checkout paths and native overlay scrollbars out of the baseline.
      style: `
        * { scrollbar-color: transparent transparent !important; }
        .property-overview strong[title^="/"] { font-size: 0 !important; }
        .property-overview strong[title^="/"]::after {
          content: "(fixture path)";
          font-size: 12px;
        }
      `,
      timeout: 10_000,
    });
  } finally {
    // HMR and the remaining acceptance operations need a progressing clock.
    await page.clock.setSystemTime(time + Math.round(performance.now() - start));
  }
}
