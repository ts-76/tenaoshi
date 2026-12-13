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
pnpm exec tenaoshi doctor
pnpm run dev
```

1. ターミナルの `[Tenaoshi] Editor:` に続く URL を開きます。
2. **Desktop** と **Instant** を選び、プレビューの **First edit** ボタンをクリックします。
3. **Width** に `240` を入力し、Enter を押します。
4. `card.css` の幅が `180px` から `240px` に変わり、`App.jsx` に変更がないことを確認します。再読み込みしてボタンを選び直しても幅は 240px です。終了時は Ctrl+C でサーバーを止めます。

## 起動前に設定を確認する

導入済みのアプリで `pnpm exec tenaoshi doctor` を実行します。導入前は、ビルド済みの Tenaoshi リポジトリから `node dist/cli.js doctor ../my-app` を実行し、パスを対象アプリに合わせます。診断はプロジェクトのコードを実行せず、スキルの導入、サーバーの起動、ファイルの書き込みも行いません。

- `configured` は、依存パッケージを解決でき、Vite または Astro の標準的な設定で `tenaoshiSourceStamping()` の呼び出しを確認できた状態です。実際の動作は初回編集で確認します。
- `missing` の場合は、案内に従って実行場所、配布ファイル、依存パッケージ、プラグインの設定を確認します。
- `unsupported` は対応する構成を検出できなかった場合です。ワークスペース内ではアプリのディレクトリを指定してください。Next.js は App Router が必要です。
- `review` は手動確認が必要な場合です。独自の設定やラッパー、オプション付きの呼び出し、Next.js の設定を確認してください。すでに動作するアプリでプラグインを重複して追加しないようにします。

終了コードは `configured` が 0、それ以外が 1 です。

## Next.js App Router

上記の手順で配布ファイルを作成したら、リポジトリのルートで次を実行します。Next.js 16.5.1、React 19.3.1、Node.js 24 のローカル開発環境で検証しました。

```sh
cp -R examples/next-app ../tenaoshi-next
cd ../tenaoshi-next
pnpm add -D ../tenaoshi/tenaoshi-0.1.0.tgz
pnpm run dev
```

別のターミナルで同じアプリのディレクトリに移動し、`pnpm run editor` を実行します。開発サーバーが 3000 番以外で起動した場合は `pnpm exec tenaoshi 3001` のように実際のポートを指定します。http://127.0.0.1:7777 を開き、**First Next edit** を選択します。**Properties → Text content** を変更して **Apply text** を押し、画面と `app/page.jsx` の両方が変わることを確認します。**Undo** で元に戻せます。終了時は両方のターミナルで Ctrl+C を押します。

既存のアプリでは [webpack のルール](../examples/next-app/next.config.js) を既存の設定に追加し、[ルートレイアウト](../examples/next-app/app/layout.jsx) の開発時の属性と [PreviewReady](../examples/next-app/app/preview-ready.jsx) を一緒に導入します。React が画面を初期化してから編集を有効にするため、属性だけを追加すると編集画面は待機したままになります。

対象は `next dev --webpack` で起動するアプリです。Vite プラグインは不要です。Turbopack と本番ビルドは対象外です。ローダーは元ファイルと一致する JSX の HTML 要素に位置とハッシュを付けます。コンポーネントの呼び出しには付けません。位置や内容を検証できない場合は保存せず、再読み込みして要素を選び直してください。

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

## MCP で編集画面を確認する

編集サーバーの環境変数 `TENAOSHI_MCP_TOKEN` を設定し、編集用 URL のオリジンに `/__tenaoshi/mcp` を付けた HTTP エンドポイントに同じ値を Bearer トークンとして指定します。

**Annotations → Share with MCP** を1つのタブでオンにすると、トークンを持つクライアントが編集画面を読み取れます。初期状態はオフです。パネルを切り替えても共有は続きます。停止するにはオフにするかタブを閉じます。共有中のタブが複数ある場合や未接続の場合、取得は失敗します。

- `get_selection` で表示サイズと選択中の ID を確認します。主選択の `instanceId` と `revision` を `inspect_element` に渡すとファイル名、ソース位置、要素の座標や寸法、レイアウトや文字の一部のスタイルを取得できます。選択が古い場合は再取得します。
- `get_tree` はレイヤーのタグと親子関係を最大300件返します。これらの情報には本文、入力値、クエリ、フラグメントを含めません。
- 画像は領域キャプチャに対応した Chromium で **Capture board** を押し、編集中のタブを選択します。表示範囲に入力値や重なった画面などの機密情報がないか確認して **Share image** を押すと、撮影から最大60秒間、現在の `revision` を指定した `capture_screenshot` で JPEG を取得できます。自動マスクはありません。取得済みの画像はクライアント側に残る場合があります。

ソースの変更は従来どおり注釈を送信し、返された差分を確認して適用します。

### デザイントークンの変更を1回だけ許可する

**Design tokens** で編集可能な共通定義を選び、**MCP permission** で60秒間の許可を与えます。表示されたラベルをエージェントに渡してください。MCP の認証情報を持つクライアントが `apply_permitted_token` にその `label` と同じ種類の新しい値 `value` を指定すると、共通定義とその利用箇所に反映されます。**Revoke MCP** で解除でき、切断や再起動でも失効します。保存結果は **History** から確認・取り消しできます。画面共有とは別の許可で、エージェント自身が持つファイル操作権限には影響しません。

## 編集範囲と開発への参加

[フレームワーク別の対応表](../README.ja.md#画面上で編集する)を確認してください。React で `main` をフォーム内に移すとき、フォーム名の参照先が存在する可能性があると移動を拒否します。たとえば `h(Panel, {style: {color: "red"}})` のスタイルを `const style = {color: "red"}` に切り出して `h(Panel, {style})` にすると、プロパティを書き換えられるため、実際にはラベルがなくても拒否されることがあります。[判定の詳細（英語）](TEMPLATE-EDITING.md)

変更を提案するにはリポジトリのルートで作業ブランチを作り、変更と回帰テストを追加します。`vp exec playwright install chromium` でブラウザーを用意し、`vp run verify:release` で初回編集を含む検証を実行します。PR には変更点と確認結果を記載してください。[開発ガイド（英語）](../CONTRIBUTING.md)

## npm 版への切り替え

公開後に、配布元とバージョンを確認し、クリーンな環境で初回編集と再読み込みが成功してから、日英の導入ガイドを同時に切り替えます。それまでは上記のローカル配布ファイルを使ってください。[公開手順と確認項目（英語）](RELEASE.md)
