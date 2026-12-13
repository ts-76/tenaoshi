import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, realpath, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';

export const gitCommand = z.strictObject({
  action: z.literal('git'),
  operation: z.enum(['status', 'branch', 'preview', 'commit', 'push', 'pr']),
  revision: z.string().max(200).optional(),
  paths: z.array(z.string().min(1).max(1024)).max(100).optional(),
  text: z.string().trim().min(1).max(500).optional(),
  review: z.string().length(64).optional(),
});
type Command = z.infer<typeof gitCommand>;
const run = promisify(execFile);
const stale = 'Git changed. Refresh and review again.';
const conflict = 'Finish or abort the merge, rebase or cherry-pick in your terminal, then refresh.';
const network =
  'Check origin and Git authentication in your terminal. Fetch and reconcile divergent branches before retrying.';
type Branch = {
  name: string;
  base: string;
  start: string;
  head: string;
  pushed?: string;
  url?: string;
};

export class GitReview {
  private busy = false;
  private branch?: Branch;
  constructor(private root: string) {}
  private async exec(program: string, args: string[], index?: string) {
    const env = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GH_PROMPT_DISABLED: '1',
      GIT_LITERAL_PATHSPECS: '1',
      LC_ALL: 'C',
      GIT_OPTIONAL_LOCKS: '0',
      ...(index ? { GIT_INDEX_FILE: index } : {}),
    };
    const { stdout } = await run(program, args, {
      cwd: this.root,
      env,
      timeout: 30000,
      maxBuffer: 1024 * 1024,
      encoding: 'utf8',
    });
    return stdout;
  }
  private git(...args: string[]) {
    return this.exec('git', args);
  }
  private async status() {
    const top = (await this.git('rev-parse', '--show-toplevel').catch(() => '')).trimEnd();
    if (!top || (await realpath(top)) !== (await realpath(this.root)))
      throw Error('Open the Git repository root with Git installed.');
    const branch = (await this.git('branch', '--show-current')).trim();
    const head = (await this.git('rev-parse', '--verify', 'HEAD').catch(() => '')).trim();
    if (!branch || !head) throw Error('Check out a branch with an initial commit, then refresh.');
    const dir = resolve(this.root, (await this.git('rev-parse', '--git-dir')).trimEnd());
    for (const name of [
      'MERGE_HEAD',
      'rebase-apply',
      'rebase-merge',
      'CHERRY_PICK_HEAD',
      'REVERT_HEAD',
      'sequencer',
      'index.lock',
    ]) {
      if (
        await access(join(dir, name)).then(
          () => true,
          () => false,
        )
      )
        throw Error(conflict);
    }
    const raw = await this.git(
      'status',
      '--porcelain=v1',
      '-z',
      '--no-renames',
      '--untracked-files=all',
    );
    const files = raw
      .split('\0')
      .filter(Boolean)
      .map((row) => ({ path: row.slice(3), status: row.slice(0, 2) }));
    if (files.some((f) => /U|AA|DD/.test(f.status))) throw Error(conflict);
    const managed =
      this.branch?.name === branch && this.branch.head === head ? this.branch : undefined;
    return { branch, head, revision: head + ':' + branch, files, managed };
  }
  async execute(cmd: Command) {
    if (this.busy) throw Error('Another Git action is running. Refresh shortly.');
    this.busy = true;
    try {
      return await this.perform(cmd);
    } catch (error) {
      // Never return Git stderr, command arguments or credential-bearing URLs.
      if (error instanceof Error && !('code' in error)) throw error;
      throw Error(
        'Git failed. Check git status, hooks and author identity in your terminal. Keep the diff under 1 MiB.',
      );
    } finally {
      this.busy = false;
    }
  }
  private async perform(cmd: Command) {
    const { operation, text, paths } = cmd;
    const state = await this.status();
    if (operation === 'status') return state;
    if (cmd.revision !== state.revision) throw Error(stale);
    const { managed, branch, head } = state;
    if (operation === 'branch') {
      if (!text || !this.validBranch(text) || !this.validBranch(branch))
        throw Error(
          'Use a branch name starting with a letter and containing letters, numbers, /, -, _ or .',
        );
      await this.git('switch', '-c', text, head).catch(() => {
        throw Error('Cannot create branch. Choose an unused valid name and refresh.');
      });
      this.branch = { name: text, base: branch, start: head, head };
      return this.status();
    }
    if (operation === 'preview' || operation === 'commit') {
      if (
        !paths?.length ||
        paths.some(
          (path) =>
            !state.files.some((file) => file.path === path && [' ', '?'].includes(file.status[0])),
        )
      )
        throw Error('Select unstaged files only. Review existing staged changes in your terminal.');
      const temp = await mkdtemp(join(tmpdir(), 'tenaoshi-git-'));
      const index = join(temp, 'index');
      const isolated = (...args: string[]) => this.exec('git', args, index);
      try {
        await isolated('read-tree', head);
        await isolated('add', '--', ...paths);
        const changed = (
          await isolated('diff', '--cached', '--no-renames', '--name-only', '-z', head, '--')
        )
          .split('\0')
          .filter(Boolean);
        if (changed.length !== paths.length || changed.some((path) => !paths.includes(path)))
          throw Error(stale);
        const tree = (await isolated('write-tree')).trim();
        const diff = await isolated(
          'diff',
          '--cached',
          '--no-ext-diff',
          '--no-textconv',
          '--no-color',
          head,
          '--',
        );
        if (!diff || diff.includes('Binary files ') || diff.includes('Subproject commit '))
          throw Error(
            'Select changed text files. Review binary files and submodules in your terminal.',
          );
        const review = createHash('sha256')
          .update(JSON.stringify([branch, head, tree, paths]))
          .digest('hex');
        if (operation === 'preview') return { diff, review };
        if (!text || cmd.review !== review) throw Error(stale);
        const current = await this.status();
        if (
          current.revision !== state.revision ||
          current.files.some((f) => paths.includes(f.path) && ![' ', '?'].includes(f.status[0]))
        )
          throw Error(stale);
        const entries = () => this.git('ls-files', '--stage', '-z', '--', ...paths);
        const initial = await entries();
        await isolated('commit', '-m', text);
        const next = (await this.git('rev-parse', 'HEAD')).trim();
        if (
          (await this.git('rev-parse', 'HEAD^{tree}')).trim() !== tree ||
          (await this.git('rev-parse', 'HEAD^')).trim() !== head ||
          (await entries()) !== initial
        )
          throw Error(
            'The commit or index changed unexpectedly. Inspect HEAD and the index in your terminal before continuing.',
          );
        await this.git('reset', '-q', next, '--', ...paths);
        if (managed) managed.head = next;
        return this.status();
      } finally {
        await rm(temp, { recursive: true, force: true });
      }
    }
    if (!managed || managed.start === head)
      throw Error('Create a branch here and commit selected files first.');
    const origin = (await this.git('remote', 'get-url', 'origin').catch(() => '')).trim();
    const pushUrl = (
      await this.git('remote', 'get-url', '--push', '--all', 'origin').catch(() => '')
    ).trim();
    if (!origin || origin !== pushUrl)
      throw Error('Configure one matching fetch and push URL for origin.');
    const ref = 'refs/heads/' + branch;
    const baseRef = 'refs/heads/' + managed.base;
    const remote = await this.git('ls-remote', '--heads', 'origin', baseRef, ref).catch(() => {
      throw Error(network);
    });
    const refs = new Map(
      remote
        .trim()
        .split('\n')
        .map((line) => {
          const [sha, name] = line.split('\t');
          return [name, sha];
        }),
    );
    if (refs.get(baseRef) !== managed.start)
      throw Error(
        'The origin base differs from the branch starting point. Sync and review in your terminal.',
      );
    if (operation === 'push') {
      if (refs.get(ref) !== managed.pushed)
        throw Error(
          'Remote branch changed or already exists. Fetch and inspect it in your terminal.',
        );
      await this.git('push', '--no-follow-tags', 'origin', head + ':' + ref).catch(() => {
        throw Error(network);
      });
      managed.pushed = head;
      return this.status();
    }
    if (!text || managed.pushed !== head || refs.get(ref) !== head || managed.url)
      throw Error('Push the reviewed branch first and supply a PR title.');
    const repo = origin.match(
      /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/,
    )?.[1];
    if (!repo) throw Error('PR creation requires a github.com origin.');
    const output = await this.exec('gh', [
      'pr',
      'create',
      '--repo',
      repo,
      '--base',
      managed.base,
      '--head',
      branch,
      '--title',
      text,
      '--body',
      '',
    ]).catch(() => {
      throw Error(
        'Check gh auth status, permissions and existing PRs in your terminal. Sign in with gh auth login if needed.',
      );
    });
    const url = output.trim();
    if (!url.startsWith('https://github.com/' + repo + '/pull/'))
      throw Error('Check GitHub for the created PR.');
    managed.url = url;
    return this.status();
  }
  private validBranch(value: string) {
    return /^[a-zA-Z][a-zA-Z0-9._/-]{0,99}$/.test(value);
  }
}
