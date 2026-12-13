import { test, expect } from 'vite-plus/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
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

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'git-hooks-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.hooksPath', '.git/hooks');
  writeFileSync(join(root, 'file'), 'base');
  git('add', 'file');
  git('commit', '-qm', 'base');
  const head = git('rev-parse', 'HEAD');
  const service = new GitReview(root);
  return { root, git, head, service, revision: head + ':main' };
}

test('a restaging formatter requires fresh review before moving HEAD', async () => {
  const { root, git, head, service, revision } = fixture();
  try {
    writeFileSync(join(root, 'other'), 'staged');
    git('add', 'other');
    const index = git('ls-files', '--stage');
    writeFileSync(join(root, 'file'), 'unformatted');
    writeFileSync(
      join(root, '.git/hooks/pre-commit'),
      '#!/bin/sh\nprintf formatted > file\ngit add file\n',
      { mode: 0o755 },
    );
    const input = { action: 'git' as const, revision, paths: ['file'] };
    const preview = async () => {
      const result = await service.execute({ ...input, operation: 'preview' });
      if (!('review' in result)) throw Error();
      return result;
    };
    const commit = (review: string) =>
      service.execute({ ...input, operation: 'commit', text: 'edit', review });
    await expect(commit((await preview()).review)).rejects.toThrow(/hook changed/);
    expect(git('rev-parse', 'HEAD')).toBe(head);
    expect(git('ls-files', '--stage')).toBe(index);
    const updated = await preview();
    expect(updated.diff).toContain('+formatted');
    await commit(updated.review);
    expect(git('show', 'HEAD:file')).toBe('formatted');
    expect(git('diff', '--cached', '--name-only')).toBe('other');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test('submodule log format cannot hide a gitlink update', async () => {
  const { root, git, service } = fixture();
  try {
    git('clone', '-q', '.', 'module');
    git('add', 'module');
    git('commit', '-qm', 'gitlink');
    git(
      '-C',
      'module',
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--allow-empty',
      '-qm',
      'update',
    );
    git('config', 'diff.submodule', 'log');
    const revision = git('rev-parse', 'HEAD') + ':main';
    await expect(
      service.execute({ action: 'git', operation: 'preview', revision, paths: ['module'] }),
    ).rejects.toThrow(/submodule/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

async function reviewedFile(service: GitReview, root: string, revision: string) {
  writeFileSync(join(root, 'file'), 'edited');
  const input = { action: 'git' as const, revision, paths: ['file'] };
  const result = await service.execute({ ...input, operation: 'preview' });
  if (!('review' in result)) throw Error();
  return () =>
    service.execute({ ...input, operation: 'commit', text: 'edit', review: result.review });
}

test('a checkout at the same HEAD just before index locking aborts the commit', async () => {
  const { root, git, service, revision, head } = fixture();
  try {
    git('branch', 'other');
    const commit = await reviewedFile(service, root, revision);
    const original = service['exec'].bind(service);
    service['exec'] = async (program, args, ...rest) => {
      const result = await original(program, args, ...rest);
      if (args.join(' ') === 'rev-parse --git-path index') git('switch', '-q', 'other');
      return result;
    };
    await expect(commit()).rejects.toThrow(/Refresh/);
    expect(git('branch', '--show-current')).toBe('other');
    expect(git('rev-parse', 'main')).toBe(head);
    expect(git('diff', '--cached', '--name-only')).toBe('');
    expect(git('diff', '--name-only')).toBe('file');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test('commit hooks receive the noninteractive editor marker', async () => {
  const { root, git, service, revision } = fixture();
  try {
    for (const hook of ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit']) {
      writeFileSync(
        join(root, '.git/hooks', hook),
        '#!/bin/sh\ntest "$GIT_EDITOR" = : || exit 1\necho ' + hook + ' >> ran\n',
        { mode: 0o755 },
      );
    }
    await (
      await reviewedFile(service, root, revision)
    )();
    expect(git('log', '-1', '--format=%s')).toBe('edit');
    expect(readFileSync(join(root, 'ran'), 'utf8').trim().split('\n')).toEqual([
      'pre-commit',
      'prepare-commit-msg',
      'commit-msg',
      'post-commit',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test('commit-msg cannot leave a blank subject and its replacement is cleaned', async () => {
  const { root, git, service, revision, head } = fixture();
  try {
    const commit = await reviewedFile(service, root, revision);
    const hook = join(root, '.git/hooks/commit-msg');
    writeFileSync(hook, '#!/bin/sh\nprintf "  \\n\\t\\n" > "$1"\n', { mode: 0o755 });
    await expect(commit()).rejects.toThrow(/empty/i);
    expect(git('rev-parse', 'HEAD')).toBe(head);
    expect(git('diff', '--cached', '--name-only')).toBe('');
    writeFileSync(hook, '#!/bin/sh\nprintf "\\n\\nRevised   \\n\\n\\nbody\\n" > "$1"\n');
    await commit();
    expect(git('log', '-1', '--format=%B')).toBe('Revised\n\nbody');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a checkout finishing after the index check cannot publish to the old branch', async () => {
  const { root, git, service, revision, head } = fixture();
  try {
    git('branch', 'other');
    const commit = await reviewedFile(service, root, revision);
    const original = service['exec'].bind(service);
    service['exec'] = async (program, args, ...rest) => {
      const result = await original(program, args, ...rest);
      if (args[0] === 'reset') git('symbolic-ref', 'HEAD', 'refs/heads/other');
      return result;
    };
    await expect(commit()).rejects.toThrow(/Refresh/);
    expect(git('branch', '--show-current')).toBe('other');
    expect(git('rev-parse', 'main')).toBe(head);
    expect(git('rev-parse', 'other')).toBe(head);
    expect(git('diff', '--cached', '--name-only')).toBe('');
    expect(git('diff', '--name-only')).toBe('file');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test('hook message bytes survive cleanup with a legacy commit encoding', async () => {
  const { root, git, service, revision } = fixture();
  try {
    git('config', 'i18n.commitEncoding', 'ISO-8859-1');
    writeFileSync(
      join(root, '.git/hooks/commit-msg'),
      '#!/bin/sh\nprintf "caf\\351   \\n" > "$1"\n',
      { mode: 0o755 },
    );
    await (
      await reviewedFile(service, root, revision)
    )();
    expect(git('log', '-1', '--encoding=UTF-8', '--format=%s')).toBe('café');
    expect(git('reflog', '-1', '--encoding=UTF-8', '--format=%gs')).toBe('commit: café');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test.each(['verbose', 'slow'])(
  'a %s committed reference hook leaves the index usable',
  async (mode) => {
    const { root, git, revision } = fixture();
    const service = new GitReview(root, 1000);
    try {
      writeFileSync(join(root, 'other'), 'unrelated');
      git('add', 'other');
      writeFileSync(
        join(root, '.git/hooks/reference-transaction'),
        '#!/bin/sh\nif test "$1" = committed; then\n' +
          (mode === 'verbose' ? 'head -c 2097152 /dev/zero >&2' : 'sleep 3') +
          '\nfi\n',
        { mode: 0o755 },
      );
      const commit = await reviewedFile(service, root, revision);
      const result = await commit();
      expect(result).toMatchObject({ branch: 'main', head: git('rev-parse', 'HEAD') });
      expect(git('show', 'HEAD:file')).toBe('edited');
      expect(git('diff', '--cached', '--name-only')).toBe('other');
      expect(git('diff', '--name-only')).toBe('');
      await expect(service.execute({ action: 'git', operation: 'status' })).resolves.toMatchObject({
        branch: 'main',
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  10000,
);

test.each(['acknowledged', 'interrupted', 'in-progress'])(
  'branch rename preserves the reviewed index (%s)',
  async (mode) => {
    const { root, git, revision } = fixture();
    const service = new GitReview(root, mode === 'acknowledged' ? 10000 : 1000);
    try {
      writeFileSync(join(root, 'other'), 'staged');
      git('add', 'other');
      writeFileSync(join(root, 'other'), 'unstaged');
      writeFileSync(
        join(root, '.git/hooks/reference-transaction'),
        '#!/bin/sh\nif test "$1" = committed; then\n' +
          (mode === 'in-progress'
            ? // Reproduce the gap between moving the ref and retargeting HEAD.
              'git -c core.hooksPath=/dev/null branch renamed\n' +
              'git -c core.hooksPath=/dev/null update-ref -d refs/heads/main\n' +
              'sleep 1.3\n' +
              'git -c core.hooksPath=/dev/null symbolic-ref HEAD refs/heads/renamed\n'
            : 'git -c core.hooksPath=/dev/null branch -m renamed\n') +
          (mode === 'interrupted' ? 'sleep 3\n' : '') +
          'fi\n',
        { mode: 0o755 },
      );
      const commit = await reviewedFile(service, root, revision);
      const result = await commit();
      expect(result).toMatchObject({ branch: 'renamed', head: git('rev-parse', 'HEAD') });
      expect(git('show', 'HEAD:file')).toBe('edited');
      expect(git('show', ':file')).toBe('edited');
      expect(git('show', ':other')).toBe('staged');
      expect(git('status', '--porcelain')).toBe('AM other');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  15000,
);

test('binary marker text in a hunk stays reviewable while binary patches are refused', async () => {
  const { root, git, service, revision } = fixture();
  try {
    const input = { action: 'git' as const, revision, paths: ['file'] };
    const preview = () => service.execute({ ...input, operation: 'preview' });
    writeFileSync(join(root, 'file'), 'binary\0data');
    await expect(preview()).rejects.toThrow(/binary files/);
    const line = [
      'Binary files need a separate viewer.',
      ...['\r', '\u2028', '\u2029'].map(
        (separator) => separator + 'Binary files are mentioned here.',
      ),
    ].join('');
    writeFileSync(join(root, 'file'), line);
    const result = await preview();
    if (!('review' in result)) throw Error();
    expect(result.diff).toContain('+' + line);
    await service.execute({ ...input, operation: 'commit', text: 'edit', review: result.review });
    expect(git('show', 'HEAD:file')).toBe(line);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('refuses lossy Latin-1 patches before preview and commit', async () => {
  const { root, git, service } = fixture();
  try {
    writeFileSync(join(root, 'file'), Buffer.from('cafè', 'latin1'));
    git('commit', '-qam', 'Latin-1 base');
    const head = git('rev-parse', 'HEAD');
    writeFileSync(join(root, 'file'), Buffer.from('café', 'latin1'));
    for (const operation of ['preview', 'commit'] as const) {
      await expect(
        service.execute({
          action: 'git',
          operation,
          revision: head + ':main',
          paths: ['file'],
          text: 'edit',
        }),
      ).rejects.toThrow(/UTF-8/);
    }
    expect(git('rev-parse', 'HEAD')).toBe(head);
    expect(git('diff', '--cached', '--name-only')).toBe('');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
