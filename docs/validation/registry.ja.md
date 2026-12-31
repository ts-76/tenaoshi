# 公開 npm からの初回導入

2026年12月31日 00:57〜01:00（日本時間）、公開レジストリ `https://registry.npmjs.org/` に対して検証した。リポジトリ外の一時プロジェクトと検証用 HOME を使い、開発版 `684b0271ee15` の配布物は混ぜていない。Node.js 26.15.1、導入時の pnpm 12.21.0、React / React DOM 19.3.1、Vite 6.4.6 を使用した。

## 初回に止まる場所

- [単体 CLI の手順](../../packages/token-discovery/README.md#quick-start)の `pnpm add -D @tenaoshi/token-discovery` は HTTP 404 で終了した。`npm view @tenaoshi/token-discovery@latest` も 404。匿名での取得はできず、公開版の `tenaoshi-design init` は未検証。
- `npm view tenaoshi@latest` は 0.3.0 だった。00:57 の空プロジェクトで `pnpm add -D tenaoshi` を実行すると 0.2.0 を解決し、esbuild 0.25.12 のビルドが保留されて `ERR_PNPM_IGNORED_BUILDS`（終了コード 1）になった。ファイルは配置された。React と Vite を同時に追加した別のプロジェクトでも同じ結果だった。
- 0.3.0 の公開は前日 01:00:05 で、この時点では公開から 24 時間未満だった。別の一時プロジェクトで `pnpm add -D tenaoshi@0.3.0 --ignore-scripts` を実行すると成功し、pnpm が一時プロジェクト内の `pnpm-workspace.yaml` の `minimumReleaseAgeExclude` にこの版を追加した。
- 公開から 24 時間経過後の 01:00:07 に、同じ pnpm 12.21.0 で新しい空プロジェクトに `pnpm add -D tenaoshi` を再実行した。今度は 0.3.0 が選ばれたが、esbuild の保留による終了コード 1 は変わらなかった。先に作成したプロジェクトには `^0.2.0` が残るため、初回に選ばれた版は package.json で確認する。

## 既存のエディターでできたこと

両バージョンとも React + Vite の空のプラグイン一覧に対し、プロジェクト内の `node_modules/.bin/tenaoshi` で `doctor`（missing）→ `setup` → `setup --apply <表示されたハッシュ>` → `doctor`（configured）まで到達した。再度の `setup` は登録済みと判定した。どちらも `tenaoshi-design` は同梱していない。

両バージョンで Vite を起動し、日本語の Chromium で `/__tenaoshi/` を開いた。0.2.0 では「ツール」ボタンを 30 秒待っても見つけられず、0.3.0 では「ツール」に「デザイントークン」はあったが「デザインシステム」はなかった。ここでの確認範囲はメニューまでで、プレビューの読み込み完了やソース編集は検証していない。開発版と本体のバージョン番号が同じでも、[初回設定の手順](first-session.ja.md)をそのまま公開版で再現できない。リリース後は配布物から同じ操作を再確認する。

## 配布候補での確認

公開版での [pnpm の初回導入と復帰](pnpm.ja.md) を別途検証した。以降の確認は開発版から作った配布候補が対象。

`vp run build` の後、Chromium を用意して `node .github/pack-release.mjs` を実行した。アーカイブを一時プロジェクトにインストールし、公開エントリー `tenaoshi/vite-plugin` の実体がインストール先にあることを確認して読み込む。テスト用の Vite と Playwright はリポジトリのものを使用する。

- 日本語の Chromium で幅 1280、600、390px の初期設定、CSS 出力、移行、取り消しが成功した。[キーボード操作](keyboard.ja.md)も 2 幅で成功した。
- 同じ検証は `node scripts/check-design-tarball.mjs /path/to/tenaoshi.tgz` で単独実行できる。失敗すると公開用ファイルの引き渡し前に停止する。今回の本体は同じ版が既に公開済みのため、公開のドライランはスキップされた。
- [単体パッケージ](../../packages/token-discovery/README.md#verify-the-standalone-package) は別途、インストールしたアーカイブと npm のオフライン公開ドライランの ID と整合性値が一致した。どちらも公開していない。
