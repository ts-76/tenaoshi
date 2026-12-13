# Tenaoshi の導入

[English](INSTALL.md)

2026年12月13日の確認時点で、[公開 npm レジストリ](https://registry.npmjs.org/tenaoshi) は `tenaoshi` に対して 404 を返しました。[Vite+](https://viteplus.dev)（`vp`）、Node.js 24.11 以上、pnpm 12 を使い、手元で配布ファイルを作ります。既存のワークスペースの外で、`tenaoshi` と `tenaoshi-first-edit` が存在しないディレクトリから始めます。

```sh
git clone https://github.com/ts-76/tenaoshi.git
cd tenaoshi
vp install
vp run build
vp pm pack -- --ignore-scripts
```

## 最初の編集

リポジトリのルートから [React サンプル](../examples/first-edit) を隣のディレクトリにコピーします。作成されたファイル名が異なる場合は読み替えてください。サンプルでは esbuild のインストールスクリプトを許可しています。エージェント用スキルの承認はこの操作には不要です。

```sh
cp -R examples/first-edit ../tenaoshi-first-edit
cd ../tenaoshi-first-edit
pnpm add -D ../tenaoshi/tenaoshi-0.1.0.tgz
pnpm run dev
```

1. ターミナルの `[Tenaoshi] Editor:` に続く URL を開きます。
2. **Desktop** と **Instant** を選び、プレビューの **First edit** ボタンをクリックします。
3. **Width** に `240` を入力し、Enter を押します。
4. `card.css` の幅が `180px` から `240px` に変わり、`App.jsx` に変更がないことを確認します。再読み込みしてボタンを選び直しても幅は 240px です。終了時は Ctrl+C でサーバーを止めます。

## 既存のアプリに導入する

アプリのルートで `pnpm add -D /absolute/path/to/tenaoshi-0.1.0.tgz` を実際のパスに置き換えて実行します。再インストールに備えて配布ファイルは残してください。

`vite.config.ts` で既存のプラグインを残して次のように追加します。

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  plugins: [tenaoshiSourceStamping() /* existing plugins */],
});
```

Astro では `astro.config.mjs` の `vite.plugins` に追加します。

```js
import { defineConfig } from 'astro/config';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  vite: { plugins: [tenaoshiSourceStamping()] },
});
```

`pnpm run dev` で起動して表示された編集用 URL を開きます。別プロセスで開く場合は、アプリを起動したまま別のターミナルで `pnpm exec tenaoshi 4321` を実行します。4321 はアプリのポートに合わせます。どちらもソース位置の特定にプラグインを使います。[CLI と MCP の詳細（英語）](INSTALL.md#separate-editor-process)

## 編集範囲と開発への参加

[フレームワーク別の対応表](../README.ja.md#画面上で編集する)を確認してください。React で `main` をフォーム内に移すとき、フォーム名の参照先が存在する可能性があると移動を拒否します。たとえば `h(Panel, {style: {color: "red"}})` のスタイルを `const style = {color: "red"}` に切り出して `h(Panel, {style})` にすると、プロパティを書き換えられるため、実際にはラベルがなくても拒否されることがあります。[判定の詳細（英語）](TEMPLATE-EDITING.md)

変更を提案するにはリポジトリのルートで作業ブランチを作り、変更と回帰テストを追加します。`vp exec playwright install chromium` でブラウザーを用意し、`vp run verify:release` で初回編集を含む検証を実行します。PR には変更点と確認結果を記載してください。[開発ガイド（英語）](../CONTRIBUTING.md)
