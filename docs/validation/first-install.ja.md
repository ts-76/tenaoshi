# React + Vite アプリへの初回導入

2026年12月31日、Tenaoshi 0.3.0 を独立したアプリに導入した。設定を適用すると `doctor` が `configured` になり、Vite でもプラグインを読み込めた。次の操作は `pnpm run dev` で開発サーバーを起動し、ターミナルの `[Tenaoshi] Editor:` に続く URL を開くこと。

## 検証条件

- Node.js 24.24.0、pnpm 12.25.1、React と React DOM 19.3.1、Vite 6.4.6。空の HOME とリポジトリ外の一時ディレクトリを使用した。
- アプリは `index.html` とボタンを描画する `main.jsx` を用意し、`vite.config.ts` を `export default defineConfig({ plugins: [] });` とした。React 専用プラグインは使っていない。
- [README](../../README.ja.md) の `pnpm add -D tenaoshi` は、オフライン検証のため `pnpm add -D ../tenaoshi-0.3.0.tgz --offline --ignore-scripts` に置き換えた。公開レジストリからの取得、開発サーバーの起動、画面操作は今回の範囲外。

## [導入ガイド](../INSTALL.ja.md) に沿った操作と結果

1. 導入前にリポジトリの `node dist/cli.js doctor <アプリのパス>` を実行すると、`missing`（終了コード 1）とインストール手順が表示された。
2. 導入後、アプリのルートで `pnpm exec tenaoshi --help` を開き、`setup [--apply <hash>]` を確認した。`pnpm exec tenaoshi doctor` は `missing`（1）で、空のプラグイン一覧を指摘した。
3. `pnpm exec tenaoshi setup` で `tenaoshi/vite-plugin` からの import と `plugins: [tenaoshiSourceStamping()]` の差分が表示された。プレビュー前後で設定ファイル、package.json、pnpm-lock.yaml のハッシュは一致した。
4. 表示された `pnpm exec tenaoshi setup --apply <hash>` を実行し、`doctor` で `configured`（0）を確認した。`setup` を再実行すると登録済みと表示され、追加の差分は出なかった。依存関係の 2 ファイルは適用後も同じハッシュだった。
5. Vite の `loadConfigFromFile({ command: 'serve', mode: 'development' })` で設定を読み込むと、プラグイン一覧には `vite-plugin-tenaoshi-source-stamping` が 1 件あった。

## 迷った点と復帰方法

- README の Vite リンクは手動設定に進む。設定前の診断も手作業での追加を案内する。差分を見て適用したい場合は、[設定差分の確認](../INSTALL.ja.md#react--vite-の設定差分を確認する) に進むとよい。
- 検証用のアーカイブ作成時に npm 11.21.3 が pnpm 指定を検出し、`EBADDEVENGINES` で停止した。既存の dist を使い、梱包時だけ `npm pack --force --offline --ignore-scripts --pack-destination <一時ディレクトリ>` で回避した。
- アプリの依存解決時に `~/.cache/pnpm` では Rollup のメタデータ不足で `ERR_PNPM_NO_OFFLINE_META` になった。元のホームにある `Library/Caches/pnpm` と `.local/share/pnpm/store` の絶対パスを `--cache-dir` と `--store-dir` に指定して再試行した。これらの指定はオフライン検証用。
