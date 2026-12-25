import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vite-plus/test';
import { GitReview } from '../../../packages/server/src/git-review.js';

function gitIn(root: string) {
  return (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function withTemporaryDirectory<T>(
  prefix: string,
  onCleanup: (cleanup: () => void) => void,
  setup: (root: string) => T,
) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const cleanup = () => rmSync(root, { recursive: true, force: true });
  try {
    const value = setup(root);
    onCleanup(cleanup);
    return value;
  } catch (error) {
    cleanup();
    throw error;
  }
}

export const gitReviewTest = test
  // oxlint-disable-next-line no-empty-pattern -- Vitest requires destructuring the file fixture context.
  .extend('template', { scope: 'file' }, ({}, { onCleanup }) =>
    withTemporaryDirectory('git-review-template-', onCleanup, (root) => {
      const git = gitIn(root);
      git('init', '-q', '-b', 'main', '--template=');
      mkdirSync(join(root, '.git/hooks'));
      git('config', 'user.email', 'test@example.com');
      git('config', 'user.name', 'Test');
      git('config', 'commit.gpgsign', 'false');
      git('config', 'core.hooksPath', '.git/hooks');
      writeFileSync(join(root, 'file'), 'base');
      git('add', 'file');
      git('commit', '-qm', 'base');
      return { root, head: git('rev-parse', 'HEAD') };
    }),
  )
  .extend('repo', ({ template }, { onCleanup }) =>
    withTemporaryDirectory('git-review-case-', onCleanup, (root) => {
      // Copy the worktree and all Git metadata so each case can change refs and hooks independently.
      cpSync(template.root, root, { recursive: true });
      const { head } = template;
      return {
        root,
        git: gitIn(root),
        head,
        service: new GitReview(root),
        revision: head + ':main',
      };
    }),
  );
