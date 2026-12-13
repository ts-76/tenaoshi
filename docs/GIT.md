# Git checks and recovery / Git 操作の検証と復旧

## Local verification / ローカル検証

Run from the checkout after installing dependencies with Vite+. The first test needs only Git and installed dependencies. It creates a temporary repository and a local bare origin, checks literal filenames, rejects stale diffs, leaves unrelated staged content intact, pushes locally and blocks a simulated merge. No GitHub account or external repository is needed.

依存関係の導入後、最初のテストは Git とローカルファイルだけで実行できます。一時リポジトリとローカルの bare リポジトリを使い、差分確認後の変更、ステージ済みファイルの保持、Push、競合時の停止を検証します。

```sh
vp test src/__tests__/git-review.test.ts
```

For a browser check, install Chromium and build the package. This also downloads sample dependencies. The isolated project commits only the reviewed CSS and leaves another file staged. Neither command publishes a package or creates a GitHub PR.

ブラウザ検証では Chromium とサンプルの依存関係を導入します。画面から選択した CSS だけをコミットし、別のファイルがステージに残ることを確認します。外部への Push、PR 作成、npm 公開は行いません。

```sh
vp exec playwright install chromium
vp run build
node scripts/first-edit-acceptance.mjs
```

## Recovery / 復旧

- **Identity and hooks** — Check `git status`, `git log -1` and `git diff --cached` before retrying. Configure the repository's author identity and resolve hook errors in the terminal. Use a Git installation with `git hook run` support. If a formatter restages changes in the temporary index, the editor stops before moving the branch. Check the working files, choose **Refresh**, select the files and use **Review diff** again. Handle submodule changes in the terminal.
- **Authentication** — Check the destination with `git remote -v`. Configure Git credentials in the terminal. For a github.com origin, install GitHub CLI, check `gh auth status` and use `gh auth login` if necessary. Check `gh pr list --head <branch>` before retrying after a timeout. Never enter credentials in the commit message or title.
- **Conflicts** — Run `git status`. Resolve or abort the current operation in the terminal as appropriate. If the remote moved, run `git fetch origin` and review the history with your team. Finish externally if the branch no longer matches the editor session. The editor does not force push.

認証がない場合もローカルの差分確認とコミットはできます。コミット失敗時は `git status`、`git log -1`、`git diff --cached` で結果を確認し、作者設定やフックのエラーを解消してください。`git hook run` に対応した Git を使ってください。整形フックが一時インデックスの内容を変更すると、ブランチを更新する前に処理が止まります。作業ファイルを確認し、**Refresh** でファイルを選び直して **Review diff** で再確認してください。サブモジュールはターミナルで操作します。

送信先は `git remote -v` で確認します。Git の認証はターミナルで行い、PR 作成には GitHub CLI の `gh auth status`、必要なら `gh auth login` を使います。タイムアウト後は再実行前に送信先と既存 PR を確認してください。

競合時は `git status` の案内に従い、進行中の操作をターミナルで完了または中止します。リモートが進んだ場合は `git fetch origin` で履歴を確認し、必要に応じてターミナルで作業を続けてください。エディタから強制 Push は行いません。
