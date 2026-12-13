import { test, expect } from 'vite-plus/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitReview } from '../../packages/server/src/git-review.js';

test('review binds selected literal paths to the commit and preserves the index', async () => {
  const root = mkdtempSync(join(tmpdir(), 'git-review-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const write = (name: string, data: string) => writeFileSync(join(root, name), data);
  const review = new GitReview(root);
  const execute = (
    operation: Parameters<GitReview['execute']>[0]['operation'],
    args: Record<string, unknown> = {},
  ) => review.execute({ action: 'git', operation, ...args });
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'commit.gpgsign', 'false');
    write('card[1].css', 'old');
    write('card1.css', 'base');
    git('add', '.');
    git('commit', '-qm', 'base');
    git('init', '-q', '--bare', '.git/remote');
    git('remote', 'add', 'origin', join(root, '.git/remote'));
    git('push', '-q', 'origin', 'main');
    write('card1.css', 'unrelated');
    git('add', 'card1.css');
    write('card1.css', 'also unrelated');
    write('card[1].css', 'new');
    write('new file', 'added');
    const initial = await execute('status');
    if (!('revision' in initial)) throw Error();
    const branch = await execute('branch', { revision: initial.revision, text: 'feature/test' });
    if (!('revision' in branch)) throw Error();
    const revision = branch.revision;
    for (const file of ['card1.css', '../outside', '*'])
      await expect(execute('preview', { revision, paths: [file] })).rejects.toThrow(/unstaged/);
    const paths = ['card[1].css', 'new file'];
    const result = await execute('preview', { revision, paths });
    if (!('diff' in result)) throw Error();
    expect(result.diff).not.toContain('unrelated');
    const commit = { revision, paths, text: 'only selected', review: result.review };
    write('new file', 'different');
    await expect(execute('commit', commit)).rejects.toThrow(/Refresh/);
    write('new file', 'added');
    const done = await execute('commit', commit);
    if (!('revision' in done)) throw Error();
    expect(git('diff', '--name-only', 'HEAD^', 'HEAD')).toBe('card[1].css\nnew file');
    expect(git('show', ':card1.css')).toBe('unrelated');
    expect(git('diff', '--cached', '--name-only')).toBe('card1.css');
    expect(git('ls-remote', 'origin', 'refs/heads/feature/test')).toBe('');
    await expect(execute('pr', { revision: done.revision, text: 'Title' })).rejects.toThrow(/Push/);
    await execute('push', { revision: done.revision });
    expect(git('ls-remote', 'origin', 'refs/heads/feature/test')).toContain(done.head);
    await expect(execute('pr', { revision: done.revision, text: 'Title' })).rejects.toThrow(
      /github.com/,
    );
    write('.git/MERGE_HEAD', done.head + '\n');
    await expect(execute('status')).rejects.toThrow(/abort/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 20000);
