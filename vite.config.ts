import { defineConfig } from 'vite-plus';

// Vite+ reads only the fmt, staged and lint blocks here. Tests keep their own vitest.config.ts,
// and Tenaoshi's own Vite plugin is built by scripts/build-single-package.js.
const ignorePatterns = [
  'dist/**',
  '.harness/**',
  // A copy that the build synchronises from skills/.
  '.agents/skills/**',
  // Eval fixtures are compared byte for byte by their graders.
  'skills/*/evals/**',
  'package-lock.json',
];

export default defineConfig({
  fmt: {
    ignorePatterns,
    singleQuote: true,
  },
  // Run by .vite-hooks/pre-commit through `vp staged`, on the staged files only.
  staged: {
    '*.{ts,tsx,js,mjs,cjs}': ['vp fmt', 'vp lint --fix --deny-warnings'],
    '*.{json,md,yml,yaml,css}': 'vp fmt',
  },
  lint: {
    ignorePatterns,
    rules: {
      // A leading underscore marks a binding that is unused on purpose.
      'no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
});
