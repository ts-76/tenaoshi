# pnpm 12 で esbuild のスクリプトを実行せずに導入する

2026年12月31日、macOS arm64、Node.js 26.15.1 で公開版 Tenaoshi 0.3.0 を検証した。空の検証用 HOME とリポジトリ外の一時プロジェクトを使用した。React と React DOM は 19.3.1、Vite は 6.4.6 に固定し、pnpm の版ごとに新規導入用と復帰用のディレクトリを分けた。

| 操作                                                                       | pnpm 12.21.0         | pnpm 12.25.1         |
| -------------------------------------------------------------------------- | -------------------- | -------------------- |
| `pnpm add -D tenaoshi`                                                     | esbuild の保留で失敗 | esbuild の保留で失敗 |
| 上記の直後に [復帰手順](../INSTALL.ja.md#err_pnpm_ignored_builds)を実行    | 成功                 | 成功                 |
| 復帰後に node_modules を削除して `pnpm install --frozen-lockfile`          | 成功                 | 成功                 |
| 別のプロジェクトで初回から `--allow-build='!esbuild@0.25.12'` を付けて導入 | 成功                 | 成功                 |

両版とも新規導入と復帰の各環境で `pnpm exec tenaoshi setup` の差分を適用し、`doctor` の `configured` を確認した。Vite の `createServer` で TypeScript 設定を読み込んで起動し、`/__tenaoshi/` から HTTP 200 と HTML が返った。画面操作は対象外。

`pnpm why esbuild` で Tenaoshi → Vite → esbuild 0.25.12 を確認した。アプリ側の Vite も同じ版を参照していた。Vite は Tenaoshi の playground の起動にも必要。今回の環境では `@esbuild/darwin-arm64@0.25.12` が入り、スクリプトなしで実行できた。

拒否を記録した 12.25.1 のプロジェクトで `pnpm add -D esbuild@0.28.2` を実行すると、別の版は引き続き `ERR_PNPM_IGNORED_BUILDS` で停止した。プロジェクトの一括許可やユーザー設定の変更は行っていない。
