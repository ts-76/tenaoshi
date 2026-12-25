import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'playwright/test';
import { runVisualAcceptance } from './visual-acceptance-process.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const cases = {
  'first-edit': ['first-edit-en-light'],
  'editor-improvements': ['boards-dark', 'narrow-ja-dark'],
  'project-health': ['hmr-recovered'],
  annotation: ['proposal-ja', 'proposal-applied', 'proposal-undone'],
};
// Repeated macOS captures showed small toolbar differences at fractional zoom and behind the modal.
const pixelBudgets = process.platform === 'darwin' ? { 'boards-dark': 40, 'proposal-ja': 8 } : {};

// Pass only the runtime environment needed by these synthetic fixtures. In
// particular, browser traces must not inherit registry tokens or agent keys.
const runtime = ['PATH', 'HOME', 'TMPDIR', 'PLAYWRIGHT_BROWSERS_PATH', 'CI'];
const env = Object.fromEntries(
  runtime
    .filter((name) => process.env[name] !== undefined)
    .map((name) => [name, process.env[name]]),
);

for (const [fixture, snapshots] of Object.entries(cases)) {
  test(fixture, async () => {
    const testInfo = test.info();
    const output = testInfo.outputPath('acceptance');
    const probe = testInfo.retry === 0 ? process.env.TENAOSHI_VISUAL_PROBE : '';
    await runVisualAcceptance(['scripts/' + fixture + '-acceptance.mjs'], output, {
      cwd: repo,
      env: {
        ...env,
        TZ: 'UTC',
        TENAOSHI_VISUAL_CAPTURE: '1',
        TENAOSHI_ACCEPTANCE_OUTPUT: output,
        TENAOSHI_VISUAL_PROBE: probe ?? '',
      },
      timeout: 220_000,
    });
    for (const name of snapshots) {
      const image = await readFile(testInfo.outputPath('acceptance', name + '.png'));
      expect.soft(image).toMatchSnapshot(name + '.png', { maxDiffPixels: pixelBudgets[name] ?? 0 });
    }
  });
}
