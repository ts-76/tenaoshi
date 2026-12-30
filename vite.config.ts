// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite-plus';

// Vite+ configuration for working on Tenaoshi: `vp fmt`, `vp lint`, `vp test` and `vp staged`.
// Tenaoshi's own package is built by scripts/build-single-package.js (`vp run build`), not `vp build`.

const packages = [
  'core',
  'ast-writer',
  'server',
  'token-discovery',
  'overlay',
  'babel-plugin',
  'vite-plugin',
  'adapters/vue',
  'adapters/svelte',
  'adapters/astro',
];

const ignorePatterns = [
  'dist/**',
  '.harness/**',
  // A copy that the build synchronises from skills/.
  '.agents/skills/**',
  // Eval fixtures are compared byte for byte by their graders.
  'skills/*/evals/**',
  'pnpm-lock.yaml',
  // Generated and updated by the Pullfrog console, which asks for it to be left as is.
  '.github/workflows/pullfrog.yml',
];

export default defineConfig({
  // Workspace tests must exercise current source, not a previous dist build.
  resolve: {
    alias: packages.map((directory) => ({
      find: JSON.parse(
        readFileSync(new URL(`./packages/${directory}/package.json`, import.meta.url), 'utf8'),
      ).name,
      replacement: fileURLToPath(new URL(`./packages/${directory}/src/index.ts`, import.meta.url)),
    })),
  },
  test: {
    // Only this checkout's suite: nested git worktrees hold copies that would fight over the same ports.
    include: ['src/__tests__/**/*.test.ts'],
    environment: 'node',
    globals: true,
  },
  fmt: {
    ignorePatterns,
    singleQuote: true,
  },
  lint: {
    ignorePatterns,
    // Any finding fails `vp lint`, so local runs, the hook and CI agree.
    categories: { correctness: 'error' },
    rules: {
      // A leading underscore marks a binding that is unused on purpose.
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
  // Run by .vite-hooks/pre-commit through `vp staged`, on the staged files only.
  // Staged files can all be ignored (a lockfile, an eval fixture), so an empty selection is not an error.
  staged: {
    '*.{ts,tsx,js,mjs,cjs}': [
      'vp fmt --no-error-on-unmatched-pattern',
      'vp lint --fix --no-error-on-unmatched-pattern',
    ],
    '*.{json,md,yml,yaml,css}': 'vp fmt --no-error-on-unmatched-pattern',
  },
});
