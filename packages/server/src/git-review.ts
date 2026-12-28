import { setTimeout as delay } from 'node:timers/promises';
import { createInterface } from 'node:readline';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import {
  mkdtemp,
  rm,
  realpath,
  access,
  readFile,
  writeFile,
  copyFile,
  rename,
  open,
} from 'node:fs/promises';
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
  constructor(
    private root: string,
    private readonly refTimeout = 30000,
  ) {}
  private async exec(program: string, args: string[], index?: string, input?: Buffer) {
    return (await this.execBytes(program, args, index, input)).toString('utf8');
  }
  private async execBytes(program: string, args: string[], index?: string, input?: Buffer) {
    const env = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GH_PROMPT_DISABLED: '1',
      GIT_LITERAL_PATHSPECS: '1',
      LC_ALL: 'C',
      GIT_OPTIONAL_LOCKS: '0',
      ...(program === 'git' && args[0] === 'hook' ? { GIT_EDITOR: ':' } : {}),
      ...(index ? { GIT_INDEX_FILE: index } : {}),
    };
    const processResult = run(program, args, {
      cwd: this.root,
      env,
      timeout: 30000,
      maxBuffer: 1024 * 1024,
      encoding: 'buffer',
    });
    if (input !== undefined) {
      const stdin = processResult.child.stdin!;
      stdin.on('error', () => {
        /* Process failures are reported by execFile. */
      });
      stdin.end(input);
    }
    return (await processResult).stdout;
  }
  private git(...args: string[]) {
    return this.exec('git', args);
  }
  private async publishHead(branch: string, head: string, next: string, subject: string) {
    // prepare locks HEAD and its referent. A checkout that has already released
    // index.lock may still be about to change HEAD, even at the same object ID.
    // Hook diagnostics must not fill an execFile buffer. Only the protocol on
    // stdout is needed. A hook can outlive Git and keep its pipes open.
    const transaction = spawn('git', ['update-ref', '--stdin', '-m', 'commit: ' + subject], {
      cwd: this.root,
      timeout: this.refTimeout,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
    });
    const exited = new Promise<void>((resolve) => {
      transaction.once('exit', () => resolve());
      transaction.once('error', () => resolve());
    });
    const { stdin, stdout } = transaction;
    const reader = createInterface({ input: stdout });
    const lines = reader[Symbol.asyncIterator]();
    const response = () => Promise.race([lines.next().then((line) => line.value), exited]);
    stdin.on('error', () => {
      /* Exit and the resulting ref determine the outcome. */
    });
    try {
      stdin.write(`start\nupdate HEAD ${next} ${head}\nprepare\n`);
      if ((await response()) !== 'start: ok' || (await response()) !== 'prepare: ok')
        throw Error(stale);
      const ref = await this.git('symbolic-ref', '-q', 'HEAD').catch(() => '');
      if (ref.trim() !== 'refs/heads/' + branch) throw Error(stale);
      stdin.end('commit\n');
      // The committed hook can rename the branch after Git has written the
      // ref. Trust the transaction acknowledgement, not the old branch name.
      if ((await response()) === 'commit: ok') return;
      // A timeout may interrupt acknowledgement after the update succeeded.
      // Follow HEAD across a rename and reconcile only the exact reviewed commit.
      await exited;
      // A rename can briefly leave HEAD pointing at the removed ref. Retry
      // only a missing HEAD, never a successfully resolved different commit.
      for (const wait of [0, 50, 100, 200, 400, 800]) {
        if (wait) await delay(wait);
        const current = await this.git('rev-parse', '--verify', 'HEAD').catch(() => '');
        if (!current) continue;
        if (current.trim() === next) return;
        break;
      }
      throw Error(stale);
    } finally {
      if (!stdin.writableEnded) stdin.end('abort\n');
      await exited;
      reader.close();
      stdout.destroy();
      stdin.destroy();
    }
  }
  private async status(ownsIndexLock = false) {
    const top = (await this.git('rev-parse', '--show-toplevel').catch(() => '')).trimEnd();
    if (!top || (await realpath(top)) !== (await realpath(this.root)))
      throw Error('Open the Git repository root with Git installed.');
    const branch = (await this.git('branch', '--show-current')).trim();
    const head = (await this.git('rev-parse', '--verify', 'HEAD').catch(() => '')).trim();
    if (!branch || !head) throw Error('Check out a branch with an initial commit, then refresh.');
    const dir = resolve(this.root, (await this.git('rev-parse', '--git-dir')).trimEnd());
    const markers = [
      'MERGE_HEAD',
      'rebase-apply',
      'rebase-merge',
      'CHERRY_PICK_HEAD',
      'REVERT_HEAD',
      'sequencer',
      ...(ownsIndexLock ? [] : ['index.lock']),
    ];
    const present = await Promise.all(
      markers.map((name) =>
        access(join(dir, name)).then(
          () => true,
          () => false,
        ),
      ),
    );
    if (present.some(Boolean)) throw Error(conflict);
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
        // With -z and no renames, each raw mode record has one literal path.
        const records = (
          await isolated(
            'diff',
            '--cached',
            '--raw',
            '--no-renames',
            '--ignore-submodules=none',
            '-z',
            head,
            '--',
          )
        ).split('\0');
        const selectedPaths = new Set(paths);
        const changed: string[] = [];
        for (let i = 0; i < records.length - 1; i += 2) {
          const [before, after] = records[i].slice(1).split(' ');
          if (before === '160000' || after === '160000')
            throw Error('Review submodules in your terminal.');
          changed.push(records[i + 1]);
        }
        if (changed.length !== paths.length || changed.some((path) => !selectedPaths.has(path)))
          throw Error(stale);
        const tree = (await isolated('write-tree')).trim();
        const patch = await this.execBytes(
          'git',
          ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', head, '--'],
          index,
        );
        let diff: string;
        try {
          diff = new TextDecoder('utf-8', { fatal: true }).decode(patch);
        } catch {
          throw Error('Cannot display this diff as UTF-8. Review and commit it in your terminal.');
        }
        // Git separates patch lines with LF. CR and Unicode separators can be hunk text.
        if (!diff || /(?:^|\n)Binary files /.test(diff))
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
          current.files.some((f) => selectedPaths.has(f.path) && ![' ', '?'].includes(f.status[0]))
        )
          throw Error(stale);
        // A normal commit advances HEAD before its tree can be checked. Run the
        // commit hooks on the private index, then publish only the reviewed tree.
        const message = join(temp, 'COMMIT_EDITMSG');
        await writeFile(message, text + '\n');
        const hook = (name: string, ...args: string[]) =>
          isolated(
            'hook',
            'run',
            '--ignore-missing',
            name,
            ...(args.length ? ['--', ...args] : []),
          );
        await hook('pre-commit');
        await hook('prepare-commit-msg', message, 'message');
        await hook('commit-msg', message);
        if ((await isolated('write-tree')).trim() !== tree)
          throw Error(
            'A Git hook changed the selected files. Refresh and review the formatted changes before committing again.',
          );
        // git commit -m defaults to whitespace cleanup after commit-msg.
        // Feed the validated bytes to commit-tree, never reread the hook file.
        const raw = await readFile(message);
        const cleanup = (
          await this.git('config', '--get', 'commit.cleanup').catch(() => '')
        ).trim();
        const cleaned =
          cleanup === 'verbatim'
            ? raw
            : await this.execBytes(
                'git',
                ['stripspace', ...(cleanup === 'strip' ? ['--strip-comments'] : [])],
                index,
                raw,
              );
        if (!cleaned.some((byte) => byte !== 32 && (byte < 9 || byte > 13)) || cleaned.includes(0))
          throw Error(
            'The commit message is empty or invalid after Git hooks. Check commit-msg and retry.',
          );
        const sign = await this.git('config', '--bool', '--get', 'commit.gpgsign').catch(() => '');
        const next = (
          await this.exec(
            'git',
            ['commit-tree', tree, '-p', head, ...(sign.trim() === 'true' ? ['-S'] : [])],
            index,
            cleaned,
          )
        ).trim();
        const subject = (
          await this.git(
            'log',
            '-1',
            '--no-show-signature',
            '--encoding=UTF-8',
            '--format=%s',
            next,
          )
        ).trimEnd();
        // Prepare the real index update under Git's lock. Preserve unrelated
        // staged entries and never overwrite a ref that moved during review.
        const realIndex = resolve(
          this.root,
          (await this.git('rev-parse', '--git-path', 'index')).trimEnd(),
        );
        const lock = realIndex + '.lock';
        const reservation = await open(lock, 'wx');
        try {
          await reservation.close();
          const latest = await this.status(true);
          if (
            latest.revision !== state.revision ||
            latest.files.some((f) => selectedPaths.has(f.path) && ![' ', '?'].includes(f.status[0]))
          )
            throw Error(stale);
          await copyFile(realIndex, lock);
          const locked = (...args: string[]) => this.exec('git', args, lock);
          await locked('diff', '--cached', '--quiet', head, '--', ...paths);
          await locked('reset', '-q', next, '--', ...paths);
          await this.publishHead(branch, head, next, subject);
          await rename(lock, realIndex);
        } catch (error) {
          await rm(lock, { force: true });
          throw error;
        }
        if (managed) managed.head = next;
        // A post-commit hook cannot veto a completed commit.
        await this.git('hook', 'run', '--ignore-missing', 'post-commit').catch(() => {});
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
