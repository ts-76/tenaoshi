import { defineConfig } from 'playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: ['visual-regression.spec.mjs', 'visual-diagnostics.spec.mjs'],
  outputDir: '../.tmp/visual-regression',
  snapshotPathTemplate: '{testDir}/visual-baselines/{platform}/{arg}{ext}',
  updateSnapshots: 'none',
  preserveOutput: 'failures-only',
  // Shared local dev servers and npm installs can compete with other browser tests.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 240_000,
  expect: {
    // Independent Ubuntu captures matched exactly. macOS rounded some colors by one level.
    toMatchSnapshot: { threshold: process.platform === 'darwin' ? 0.005 : 0, maxDiffPixels: 0 },
  },
});
