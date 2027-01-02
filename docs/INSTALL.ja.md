# Tenaoshi の導入

[English](INSTALL.md)

Node.js 24.11 以上と pnpm 12 を使います。既存のアプリでは、アプリのルートで [npm 版](https://www.npmjs.com/package/tenaoshi) をインストールします。

```sh
pnpm add -D tenaoshi
```

pnpm が esbuild のビルドを保留した場合は、[初回導入とエラーからの復帰手順](#err_pnpm_ignored_builds)を確認してください。

続けて [Vite・Astro](#既存のアプリに導入する) または [Next.js App Router](#nextjs-app-router) の設定に進んでください。サンプルを試す場合は、以下の手順だけで始められます。

## 最初の編集

任意のディレクトリで playground を起動できます。[React サンプル](../examples/first-edit) は一時ディレクトリに展開され、その場所がターミナルに表示されます。

```sh
pnpm dlx tenaoshi playground
```

1. ターミナルの `[Tenaoshi] Editor:` に続く URL を開きます。
2. **Desktop** と **即時保存**（Instant）を選び、プレビューの **First edit** ボタンをクリックします。
3. **幅**（Width）に `240` を入力し、Enter を押します。
4. `card.css` の幅が `180px` から `240px` に変わり、`App.jsx` に変更がないことを確認します。
5. **ライブプレビューを開く** → **新しいタブで開く** を選び、新しく開いたタブだけを再読み込みします。ボタンの幅が 240px のままになっていることを確認します。
6. 元の編集タブで **元に戻す** を押します。両方のタブでボタンの幅が 180px に戻り、`card.css` の値も `180px` に戻ったことを確認します。
7. **Mobile** に切り替え、ボタンの余白が狭くなることを確認します。**デザイントークン**で `--button-accent` の変更を試せます。ボタンを選んで**注釈**を開き、**レイヤーに注釈**でローカルの下書きを作れます。

ターミナルで `reset` と入力して Enter を押すと、サンプルの編集と下書きが初期化されます。リセット後に表示された URL を開き直してください。Ctrl+C で終了すると、一時ファイルも削除されます。

## デザインシステムを初めて作る

1. エディターで **ツール → デザインシステム → 初期設定 → トークンを提案** を選択します。
2. 既定では 2 回以上使った値が候補です。提案がない場合は **1回だけ使った値も含める** が表示されれば試してください。**ブランドカラーから作成** または **既存のトークンを読み込む** からも始められます。
3. 採用する候補を選んで **下書きに追加 → 下書きを保存** と進みます。CSS が必要な場合は **書き出し → ファイルをダウンロード** を選びます。ここまでの操作で既存の CSS は変わりません。
4. ダッシュボードで保存数と登録済みトークンの参照数を確認します。**置換候補を確認** で移行先を選び、**変更を確認** で差分を読みます。**変更を適用** でソースが変わります。直後なら **元に戻す** で取り消せます。候補が出ない場合は **移行条件を確認** を開きます。

CLI だけで進める場合は [単体パッケージの手順](../packages/token-discovery/README.md#quick-start) を参照してください。下書きの作成には `pnpm exec tenaoshi-design init src --out design-system.json` を使います。再実行時は保存先に新しいファイル名を指定してください。

## 対話形式で導入する

アプリまたはワークスペースで `pnpm dlx tenaoshi init` を実行します。対応するアプリが複数ある場合は対象を選びます。追加する依存関係と、対応する静的な構成の設定差分を確認してから適用できます。

依存関係の自動導入は pnpm と npm に対応しています。Yarn、Bun、動的な設定では、表示された手動手順に従ってください。スキルと MCP の設定は任意です。適用に失敗した場合は、今回の変更後に編集されていないマニフェスト、ロックファイル、設定を元に戻します。処理中に別の編集が入ったファイルは、現在の内容を保持してパスを表示します。

## 起動前に設定を確認する

導入済みのアプリで `pnpm exec tenaoshi doctor` を実行します。導入前は、ビルド済みの Tenaoshi リポジトリから `node dist/cli.js doctor ../my-app` を実行し、パスを対象アプリに合わせます。診断はプロジェクトのコードを実行せず、スキルの導入、サーバーの起動、ファイルの書き込みも行いません。

- `configured` は、Tenaoshi と開発サーバーを解決でき、Vite または Astro の静的な配列の先頭に `tenaoshiSourceStamping()` が一度だけ直接書かれている状態です。実際の動作は初回編集で確認します。
- `missing` の場合は、案内に従って実行場所、依存パッケージ、プラグインの設定を確認します。
- `unsupported` は対応する構成を検出できなかった場合です。ワークスペース内ではアプリのディレクトリを指定してください。Next.js は App Router が必要です。
- `review` は手動確認が必要な場合です。独自の設定やラッパー、オプション付きの呼び出し、Next.js の設定を確認してください。すでに動作するアプリでプラグインを重複して追加しないようにします。

終了コードは `configured` が 0、それ以外が 1 です。

エディターの起動後は **ツール → プロジェクト診断 → 診断レポート** で、不具合報告に添付する JSON を確認できます。共有する項目を選んで、JSON をコピーするかファイルに保存してください。対象は実行環境とバージョン、接続状態、診断項目、エラーコード、直近の診断にかかった時間です。コピーと保存はブラウザー内で完結します。

## Vite・Astro の設定差分を確認する

インストール後、`pnpm exec tenaoshi --help` に `setup` があるか確認します。未対応のバージョンでは、後述の手動設定を使ってください。アプリのディレクトリで次を実行します。

```sh
pnpm exec tenaoshi setup
```

差分で import とプラグイン一覧を確認します。適用する場合は、表示された `pnpm exec tenaoshi setup --apply <hash>` をハッシュごとコピーして実行します。続けて `pnpm exec tenaoshi doctor` で診断し、`pnpm run dev` で起動します。Editor の URL を開き、プレビューで要素を選択してください。

設定を書き換えるのは適用時だけです。依存関係は変更しません。確認後にファイルが変わった場合は、差分を再確認してください。登録済みなら変更は不要です。対象は、オブジェクトを直接、または `defineConfig` に渡して default export する単一の静的な ESM 設定です。

- React + Vite ではプラグインを直接呼び出す配列か、配列を省略した設定を使えます。
- Vue・Svelte・Solid + Vite では、対応プラグインを依存関係に含め、`vue()`、`svelte()`、`solid()` のいずれかを引数なしで1回だけ呼び出します。
- Astro では astro.config の `vite.plugins` に追加します。`vite` や `plugins` がなければ作成します。インテグレーションがある場合は手動で設定してください。

Vue・Svelte・Solid・Astro では、独自の root を使わず、ほかの設定値も直接記述します。追加のプラグインは `@tailwindcss/vite` と `vite-tsconfig-paths` の default import を引数なしで呼ぶ場合に対応します。動的な設定、重複、複数のフレームワークや設定候補がある場合は、実際に使うファイルを手動で確認し、`doctor` で再診断してください。リポジトリでは `vp run test:dashboard --setup` でキャンセル、差分確認、適用、再実行、ビルド、編集を検証できます。

## フレームワークの設定差分を確認する

開発版では、以下の構成でもアプリのディレクトリで `pnpm exec tenaoshi setup` を実行できます。すべてのファイルの差分を確認し、表示された `setup --apply <hash>` コマンドで適用します。`init` なら依存関係の追加も一緒に確認できます。設定ファイルを実行せずに解析し、確認後に入力が変わった場合は適用を中止します。

- **Next.js App Router** では、`app` または `src/app` の一方に html と body を直接書いたサーバーレイアウトが必要です。next.config.js・mjs・ts でオブジェクトを直接エクスポートします。独自の webpack 関数や競合する Turbopack ルールは手動で設定してください。
- **Nuxt 4** では、標準の app または `srcDir` に直接指定した app・src・プロジェクト直下の app.vue か pages/index.vue を確認し、開発用のクライアントプラグインを登録します。
- **SvelteKit** では標準の src 配下で、`sveltekit()`、app.html、`{@render children()}` と単一の script があるルートレイアウトを確認します。対応する単一のアロー関数の handle は開発用フックと組み合わせます。
- **SolidStart 2** では標準の src または直接指定した appRoot で、Layout 関数を使う Router と entry-server の StartServer を確認します。

適用後も `doctor` が `review` を返す場合があります。連携を重複して追加せず、開発サーバーと `pnpm exec tenaoshi <アプリのポート>` を別々に起動して動作を確認してください。[検証した構成](DASHBOARD.md#framework-setup)に合わない場合は以下の手動手順を使います。

## Next.js App Router

Tenaoshi リポジトリのルートで次を実行します。Next.js 16.5.1、React 19.3.1、Node.js 24 のローカル開発環境で検証しました。

```sh
cp -R examples/next-app ../tenaoshi-next
cd ../tenaoshi-next
pnpm add -D tenaoshi
pnpm run dev
```

別のターミナルで同じアプリのディレクトリに移動し、`pnpm run editor` を実行します。開発サーバーが 3000 番以外で起動した場合は `pnpm exec tenaoshi 3001` のように実際のポートを指定します。http://127.0.0.1:7777 を開き、**First Next edit** を選択します。**プロパティ → テキスト内容** を変更して **テキストを適用** を押し、画面と `app/page.jsx` の両方が変わることを確認します。**元に戻す** を押すと、画面とファイルの両方が元の状態に戻ります。終了時は両方のターミナルで Ctrl+C を押します。

### 既存の Next.js アプリ

未導入の場合はアプリのルートで `pnpm add -D tenaoshi` を実行します。[Turbopack または webpack の開発用ルール](../examples/next-app/next.config.js) を既存の設定に追加し、[ルートレイアウト](../examples/next-app/app/layout.jsx) の開発時の属性と [PreviewReady](../examples/next-app/app/preview-ready.jsx) を一緒に導入します。React が画面を初期化してから編集を有効にするため、属性だけを追加すると編集画面は待機したままになります。

Turbopack では `pnpm exec next dev --turbopack`（サンプルでは `pnpm run dev:turbo`）を実行し、起動ログの `Turbopack` 表示を確認します。webpack の場合は `pnpm exec next dev --webpack`（サンプルでは `pnpm run dev`）を使います。別のターミナルで `pnpm exec tenaoshi 3000` を実行します。3000 は実際のアプリのポートに合わせてください。Vite プラグインは不要です。ルールは開発時だけ有効にします。別のローダーが先に JSX を変換する場合や、Turbopack が例の条件指定に対応していない場合は webpack の手順を使ってください。ローダーは元ファイルと一致する JSX の HTML 要素に位置とハッシュを付けます。コンポーネントの呼び出しには付けません。位置や内容を検証できない場合は保存せず、再読み込みして要素を選び直してください。

要素を追加する場合は、コンポーネントから保存先の CSS を直接 import してください。静的な App Router のページだけが CSS を読み込む構成でも、相対 import と再エクスポートをたどって選択中のコンポーネントと 1 つの通常の CSS ファイルを確認できれば、そのファイルに保存できます。候補が曖昧な場合は挿入を中止します。`_next/static` 以下の生成ファイルには保存しません。

## Nuxt と SvelteKit

アプリのルートで `pnpm add -D tenaoshi` を実行し、既存の設定を残してプラグインを一度だけ追加します。`pnpm exec tenaoshi doctor` の案内に従って設定を確認し、`pnpm run dev` で起動します。別のターミナルで同じルートから `pnpm exec tenaoshi <app-port>` を実行し、表示された編集用 URL を開きます。`<app-port>` は実際のアプリのポートです。ローカルでエディターとプレビューのオリジンを分け、アプリ本来のパスで開く構成を確認しています。

- **Nuxt** では [nuxt.config.mjs](../scripts/dashboard/apps/nuxt/nuxt.config.mjs) の例に沿って、`vite.plugins` の先頭に `tenaoshiSourceStamping({ editor: false, projectRoot: fileURLToPath(new URL('.', import.meta.url)) })` を追加します。`fileURLToPath` は `node:url`、`tenaoshiSourceStamping` は `tenaoshi/vite-plugin` から読み込みます。`projectRoot` は Vite のルートを含む CLI 起点の絶対パスです。`srcDir` はそのまま使えます。開発時だけ `app.head.htmlAttrs` に `data-tenaoshi-defer` を追加し、`<srcDir>/plugins/` に [マウント完了を通知するプラグイン](../scripts/dashboard/apps/nuxt/app/plugins/tenaoshi.client.js) を配置します。Nitro の設定変更は不要です。
- **SvelteKit** では [Vite 設定](../scripts/dashboard/apps/sveltekit/vite.config.mjs) の `sveltekit()` より前に `tenaoshiSourceStamping({ editor: false })` を追加します。[hooks.server.js](../scripts/dashboard/apps/sveltekit/src/hooks.server.js) で開発時だけ付ける `data-tenaoshi-defer` 属性と、[ルートレイアウト](../scripts/dashboard/apps/sveltekit/src/routes/+layout.svelte) の import と開発用フックを組み合わせます。初回は Hydration 後に編集を開始し、画面遷移時は前の選択を解除してレイヤーを更新します。デプロイ用アダプターは変更しません。生成物、`+server`、`*.server.*`、`lib/server/` は編集対象外です。

静的な見出しを編集して Undo した後、プレビューでリンクを開き、選択モードに戻して保存先を確認してください。Vue・Svelte と同じ[静的テンプレートの制約](TEMPLATE-EDITING.md)があります。

## SolidStart 2.2.6

Solid 1.9.21、`@solidjs/router` 1.0.3、Vite 8.4.6 のローカル SSR 構成で確認しました。[Vite 設定](../scripts/dashboard/apps/solidstart/vite.config.mjs) の `solidStart()` の前に `tenaoshiSourceStamping({ editor: false })` を追加します。Solid 用プラグインは SolidStart が読み込みます。[entry-server.jsx](../scripts/dashboard/apps/solidstart/src/entry-server.jsx) の開発用 HTML 属性と [app.jsx](../scripts/dashboard/apps/solidstart/src/app.jsx) の初期化・遷移用フックを既存のレイアウトに組み込んでください。

`pnpm exec tenaoshi doctor` の案内を確認し、アプリのルートから別々のターミナルで `pnpm exec vite` と `pnpm exec tenaoshi <app-port>` を起動します。実際のポートを指定し、CLI が表示する編集用 URL を開きます。

[共通サンプル](DASHBOARD.md#solidstart-226) は `vp run test:dashboard solidstart` で再現できます。標準の `src/routes/` を使い、初回画面の見出しと遷移先のページを JSX と TSX の両方で確認しました。アプリの起点は JSX のままです。SolidStart 1、サーバー関数、デプロイ先別の設定は未検証です。

## 既存のアプリに導入する

未導入の場合はアプリのルートで `pnpm add -D tenaoshi` を実行します。Vite では `vite.config.ts` の既存のプラグインより前に `tenaoshiSourceStamping()` を追加します。

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  plugins: [tenaoshiSourceStamping() /* existing plugins */],
});
```

既存の import とオプションは残します。静的 HTML や設定差分を生成できない場合は、次の手順で手動設定します。

| 構成     | フレームワーク側の例                                    | `plugins`                              |
| -------- | ------------------------------------------------------- | -------------------------------------- |
| React    | `import react from '@vitejs/plugin-react'`              | `[tenaoshiSourceStamping(), react()]`  |
| Vue      | `import vue from '@vitejs/plugin-vue'`                  | `[tenaoshiSourceStamping(), vue()]`    |
| Svelte 5 | `import { svelte } from '@sveltejs/vite-plugin-svelte'` | `[tenaoshiSourceStamping(), svelte()]` |
| Solid    | `import solid from 'vite-plugin-solid'`                 | `[tenaoshiSourceStamping(), solid()]`  |
| HTML     | —                                                       | `[tenaoshiSourceStamping()]`           |

React のサンプルは Vite 標準の JSX 変換を使うため、`react()` は不要です。React と Solid が混在する場合は、各 JSX・TSX ファイルの先頭に `/** @jsxImportSource solid-js */` または `/** @jsxImportSource react */` を置きます。`tenaoshi.config.json` の `{"jsxFramework":"solid"}` または `{"jsxFramework":"react"}` で既定値も指定できます。ファイル先頭の指定を優先します。混在時にルートの tsconfig だけで Solid と推定したファイルは編集を拒否します。

Astro では `astro.config.mjs` の `vite.plugins` に追加します。

```js
import { defineConfig } from 'astro/config';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  vite: { plugins: [tenaoshiSourceStamping()] },
});
```

`pnpm exec tenaoshi doctor` で登録を確認します。`review` の場合は実際に使われる設定を開き、対象の配列の先頭に一度だけ登録されていることを確認してください。混在時は JSX の指定も確認します。起動後、静的な見出しを選んでテキストを変更し、原本とプレビューへの反映、Undo による復元を確認します。[共通サンプルの検証範囲](DASHBOARD.md#current-coverage)

`pnpm run dev` で起動して表示された編集用 URL を開きます。別プロセスで開く場合は、アプリを起動したまま別のターミナルで `pnpm exec tenaoshi 4321` を実行します。4321 はアプリのポートに合わせます。どちらもソース位置の特定にプラグインを使います。[CLI と MCP の詳細（英語）](INSTALL.md#separate-editor-process)

### 共通サンプルでの確認範囲

`○` は Chromium で原本と表示を確認した操作、`△` は静的な部分に限る操作、`拒否` は保存を中止して原本を保護する操作です。`⚠️` は記載した構成でのブラウザー操作が未検証の項目です。

| 構成                                             | 位置・選択                | テキスト | クラス・スタイル                             | 構造                                   | 更新・Undo |
| ------------------------------------------------ | ------------------------- | -------- | -------------------------------------------- | -------------------------------------- | ---------- |
| React                                            | ○                         | ○        | ○ 挿入時の `className` と CSS                | ○ テキスト挿入                         | ○          |
| Vue・Svelte                                      | ○                         | △        | △ クラス追加と CSS の幅変更                  | △ 挿入・並べ替え・親変更・削除         | ○          |
| Astro                                            | ○ ページと各 Island       | △        | △ ページ・Island のクラス追加と CSS の幅変更 | △ ページの挿入・並べ替え・親変更・削除 | ○          |
| Solid                                            | ○ JSX・TSX                | △        | ○ `class` 生成と CSS の幅変更                | △ 挿入・並べ替え・親変更・削除         | ○          |
| SolidStart 2.2.6・Solid 1.9.21・Vite 8.4.6       | ○ 初回・遷移後の JSX・TSX | △        | ○ 両画面の `class` 生成と CSS 幅変更         | △ 挿入・並べ替え・親変更・削除         | ○          |
| 静的 HTML                                        | ○                         | △        | △ クラス追加と CSS の幅変更                  | △ 挿入・並べ替え・親変更・削除         | ○          |
| Next.js 16.5.1 App Router（webpack・Turbopack）  | ○ Client・Server          | ○        | ○ クラス生成と CSS 幅変更                    | △ 挿入・並べ替え・親変更・削除         | ○          |
| Nuxt 4.7.1・Vue 3.5.48・Vite 8.4.6・Nitro 2.14.0 | ○ `app/`・`src/`・直下    | △        | △ 両画面のクラス追加と CSS 幅変更            | △ 挿入・並べ替え・親変更・削除         | ○          |
| SvelteKit 2.70.4・Svelte 5.57.2・Vite 7.3.8      | ○ 共有レイアウトと2ページ | △        | △ 通常の CSS の幅変更                        | △ 挿入・並べ替え・親変更・削除         | ○          |

Vue・Svelte・Astro・HTML の構造変更は、同じ静的な範囲内に限ります。表やスクリプトの隣にある HTML のヘッダーでも、原本と DOM の親子関係が一意なら編集できます。範囲のルートの削除や、範囲をまたぐ移動はできません。

Vue・Svelte・Astro・HTML では、静的な見出しにクラスを追加し、外部の `style.css` で幅を変更しました。Nuxt は全3構成で初期表示の `style.css` と遷移先の `details.css` を個別に確認しました。Vue の `<style scoped>`、Svelte・Astro の `<style>` では、[コンポーネント内の既存ルール](DASHBOARD.md#component-styles)を選んで幅を変更できます。[Astro Islands](DASHBOARD.md#islands) では、4種類の子を対象に `client:load` と `client:visible` の両方で、クラス追加と外部 CSS の幅変更を確認しました。HTML でブラウザーの補正により同じ開始タグから複数の要素ができた場合など、位置が曖昧な編集は拒否します。

Solid・SolidStart の構造変更は、同じファイルにある静的な要素のまとまりの中で、通常フローのまま行います。絶対配置での挿入やコンポーネント境界をまたぐ移動は対象外です。

Vue・Svelte・React・Solid・SolidStart の一覧を 1 件に絞っても、繰り返しから生成された行の個別削除は拒否します。Solid の `classList` や関数で決まるクラスも直接変更できません。Astro の Island は React・Vue・Svelte・Solid の `client:load`、`client:visible`、`client:idle`、`client:media`、`client:only` で、ページと子の文言を別々に保存できました。遅延読み込みの子は表示されてから選択します。Island をまたぐ移動は拒否します。Nuxt・SvelteKit・Next.js・SolidStart はエディターを別プロセスで起動し、クライアント遷移後も確認しています。

[Next.js・Nuxt・SvelteKit のダッシュボード](DASHBOARD.md#separate-editor-and-ssr)では、初期画面と詳細画面の両方で、同じファイル内の静的な要素の並べ替え、見出しの親変更、削除、操作ごとの Undo を Chromium で確認しました。画面やレイアウトをまたぐ移動は対象外です。

### 開発版の追加検証

[ページ遷移の検証](PROJECT-CHECKS.md#route-regressions)には Chromium 159 を使いました。両ページで Staged モードの差分を1件ずつ承認し、Undo 後に原本を確認しています。

| 検証した構成                                                             | 2ページで確認した操作                                              | 対応条件・制約                                                                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Vue 3.5.48・Vue Router 5.7.7・Vite 8.4.6                                 | ルート要素が1つのページと複数あるページで文言を変更                | ルーターのコンポーネントには位置情報を付けません。ページ内の HTML 要素を選びます。                                         |
| Solid 1.9.21・TanStack Router 1.171.1・router plugin 1.170.3・Vite 8.4.6 | 自動分割の有無にかかわらず文言と CSS の幅を変更                    | `src/routes` の TSX で確認しました。独自のルートディレクトリと分割設定は未検証です。                                       |
| Astro 7.5.1                                                              | 1つの静的なデフォルトスロットに渡す固定文言と、外部 CSS の幅を変更 | 専用クラスの既存の幅を明示選択します。複数回描画するスロットや動的なスロットの編集、スロットをまたぐ構造変更は拒否します。 |

- **動的な表示**。Vue・Svelte は補間に隣接する固定文言が1か所なら、その文言だけを編集できます。Vue・Svelte では単一の既定スロットや children に渡した固定文言も Staged で確認できます。Astro のフロントマター定数や Solid のシグナル取得式の前後どちらかに固定文言が1か所だけある場合も、その部分を編集できます。動的なクラスやスタイルの式は保護し、上書きの可能性がある CSS は保存しません。
- **クラスと幅**。Vue・Svelte・Astro・Solid では、[動的なクラス名が特定できる場合](DASHBOARD.md#dynamic-bindings)に、重複しない固定クラスを追加・変更できます。色を切り替える条件式と独立した外部 CSS の既存の `width`・`height` を変更できます。動的な寸法や保存先が曖昧な場合は保護します。専用クラスは **New class**、共通クラスを使う場合は **Shared** を選びます。
- **一覧の1件**。[Vue・Svelte・React・Astro・Solid の例](DASHBOARD.md#one-row) のように同じファイル内のインライン JSON 配列または参照先が1か所の const 配列と一意のキー、表示中の文字列が一致した場合に限り、Staged モードで1件の文言を変更できます。レビュー画面で対象のデータを確認してください。重複キー、外部データ、計算値、ほかの繰り返し構文は拒否します。
- **公開サンプル**。Vue・Svelte・Solid・Astro の[固定した公開例](DASHBOARD.md#public-starters) に配布用パッケージを導入し、文言・クラス・CSS の保存と Undo を確認しました。見出しの削除ができたのは Solid の例です。他の3例では静的な編集範囲を越えるため拒否しました。
- **サブパス配信**。アプリ側の設定に合わせ、ローカル CLI の編集用 URL に Next.js・SvelteKit は `?previewPath=/board`、Nuxt・SolidStart は `?previewPath=/board/` を付けます。SolidStart で `appRoot: 'client'` を指定する場合はプラグインにも `solidStartAppRoot: 'client'` を渡します。[独自配置と配信パス](DASHBOARD.md#routes-and-production) は別々に確認しました。
- **本番出力**。Nuxt は Nitro の node-server、SvelteKit は adapter-node をローカルで起動し、初回と詳細ページの HTML、クライアントとサーバーの出力を検査しました。他のアダプターやデプロイ先は未検証です。
- **確認環境**。2026年12月29日、Firefox 159.0 と Playwright WebKit 27.2 でそれぞれ[基本9構成と、SSR・Astro Islands の追加12構成](DASHBOARD.md#browser-checks)が通りました。実機の Safari は未検証です。Chromium では Node.js 24.11.0 と 26.15.1 で、それぞれ[10構成](DASHBOARD.md#version-checks)の文言保存・更新・Undo を確認しました。Vite のバージョンは構成ごとに異なります。

## エージェント用スキル

`pnpm exec tenaoshi install-skills` で、インストール済みのパッケージに同梱されたスキルをコピーできます。

## MCP で編集画面を確認する

エディター上部の **AI** から、接続状態、使っているエージェント向けの設定コマンド、コピーできる依頼文を確認できます。確認待ちの提案もここに表示されます。

編集サーバーの環境変数 `TENAOSHI_MCP_TOKEN` を設定し、編集用 URL のオリジンに `/__tenaoshi/mcp` を付けた HTTP エンドポイントに同じ値を Bearer トークンとして指定します。

**Annotations → Share with MCP** を1つのタブでオンにすると、トークンを持つクライアントが編集画面を読み取れます。初期状態はオフです。パネルを切り替えても共有は続きます。停止するにはオフにするかタブを閉じます。共有中のタブが複数ある場合や未接続の場合、取得は失敗します。

- 「今選んでいる要素を調べて」と依頼するときは `get_editor_context` を使います。共有中のタブが1つなら、`preview` に表示サイズ、選択範囲、`revision`、主選択の詳細が入ります。共有がオフ（`off`）または複数（`multiple`）でも、送信済みで作業待ちの依頼の概要は取得でき、`preview` は `null` になります。下書きや画像は含みません。
- 「このボタンの見た目の違いを教えて」と依頼するには、2〜20個のレイヤーを選択します。AIが `preview.revision` を `compare_selected_styles` に渡すと、文字色・背景色・文字サイズ・縦横の間隔・外側と内側の余白のうち、差のある項目だけを取得できます。値は先頭を基準に `selectedIds` 順に並びます。選択が変わった場合は再取得します。
- `get_selection` で表示サイズと選択中の ID を確認します。主選択の `instanceId` と `revision` を `inspect_element` に渡すとファイル名、ソース位置、要素の座標や寸法、レイアウトや文字の一部のスタイルを取得できます。選択が古い場合は再取得します。
- `inspect_css_property` に最新の `revision`、主選択の `instanceId`、`property`（例 `padding-left`）を渡すと、現在の計算値とCSS宣言の候補、セレクター、ファイル名、適用条件、優先理由が分かります。`winnerIndex` は `candidates` の先頭を0とする番号で、該当なし・判定不能の場合は `null` です。`uncertain` が真なら適用元を断定しないでください。対象プロパティはツールの入力定義で確認できます。
- `get_tree` はレイヤーのタグと親子関係を最大300件返します。これらの情報には本文、入力値、クエリ、フラグメントを含めません。
- 画像は領域キャプチャに対応した Chromium で **Capture board** を押し、編集中のタブを選択します。表示範囲に入力値や重なった画面などの機密情報がないか確認して **Share image** を押すと、撮影から最大60秒間、現在の `revision` を指定した `capture_screenshot` で JPEG を取得できます。自動マスクはありません。取得済みの画像はクライアント側に残る場合があります。

ソースの変更は従来どおり注釈を送信し、返された差分を確認して適用します。

### MCP の利用状況を確認する

**注釈 → MCP の利用状況** で、プレビューの共有状態と、サーバーが最後に認証済みのツール呼び出しを受けた日時を確認できます。最終利用日時から現在の接続状態は判断できません。利用記録はメモリ上の日時だけで、サーバーを再起動すると消えます。認証情報や引数は記録しません。

送信済みの依頼はバッチ ID の先頭 8 文字で探せます。すべての注釈の処理が終わり、未適用の提案が残っていれば、**承認待ちの提案を確認** から差分を開けます。下書きは一覧に含まれません。

### CSS の変更範囲を確認する

変更範囲が不明なときは、送信済みで未処理または処理中の JSX 注釈に対して `confirm_edit_scope` を呼びます。`batchId`、`annotationId` と、`read_annotation_styles` でルールを一意に特定できる `file`、`selector`、`media` をそのまま渡します。ベースの指定では `media` は `null` です。

フォームに対応した MCP 2026-07-28 クライアントでは、選択要素だけに限定するか（`selected`）、ルールに一致する全要素を対象にするか（`shared`）を選べます。10 分以内に同じ引数と一度だけ使える `requestState` で再開します。対象のラベルと注釈本文を確認して選択します。フォームから拒否やキャンセルの回答が届くと、その注釈だけが理由付きで `needs_review` になります。`manual` の場合はチャットで確認して回答を待ちます。チャットで拒否やキャンセルの回答があれば、エージェントは `report_annotation_results` にその注釈の `needs_review` と理由を送り、変更ファイルは添付しません。他の注釈の処理は続けられます。回答は提案の範囲だけを決めます。適用前にエディターで差分を確認し、承認してください。

実際の応答を診断するには、使用中のクライアントで `confirm_edit_scope` を呼び、ツール結果の `elicitationCheck` の値をエージェントに尋ねます。同じプロジェクトで、同じクライアント・スコープ・エディター URL を指定した `tenaoshi mcp doctor` に `--elicitation-check <id>` を加え、10 分以内に実行します。ツールがチャットでの範囲確認を案内したか、フォームの回答がサーバーに届いたかが表示されます。チャットの質問やフォームが表示されたかは、クライアントの画面で確認します。対応する結果を取得できなければ `unverified` と表示されます。記録は結果だけをメモリに保持し、エディターを再起動すると消えます。

Tools・Resources・Prompts の件数は診断用クライアントが取得した結果です。実際に使うクライアントでもプロジェクトを読み込み直し、求められたらワークスペースやサーバーを承認して、ツール一覧を確認します。プロンプト選択欄があれば `inspect_selection` を選べるか確認します。Claude Code は MCP プロンプトをコマンドとして提供しています。VS Code の Copilot セッションは `.mcp.json` からプロジェクト設定を読み込みますが、エディターの MCP プロンプト選択欄は提供されません。[Claude Code のプロンプト](https://code.claude.com/docs/en/mcp#use-mcp-prompts-as-commands) · [VS Code Copilot の MCP 仕様](https://code.visualstudio.com/api/extension-guides/ai/mcp#prompts)

### 複数の画面幅で横はみ出しを調べる

`diagnose_responsive` に `get_selection` の最新の `revision` と `widths`（例 `[320, 768, 1280]`）を渡します。幅は240〜4096 CSS pxの異なる整数を2〜4件指定します。共有中のページをクエリとフラグメントも含めて、編集中のボードと同じ高さの一時フレームに読み込みます。幅ごとにアプリが再起動するため、入力途中の状態などは再現されない場合があります。

`overflowPx` はページ全体の横はみ出し量です。初回データの描画を待つため、各フレームの読み込み開始から約 2.5 秒後に、ページとフォントの読み込みが完了してから一度計測します。`measuredAtMs` は読み込み開始から計測までの実際の経過時間（ミリ秒）です。それ以降に描画された内容は反映されません。0でも個別の要素内で内容が切れている場合があります。計測不能の場合は `null` とタイムアウトや別ページへの遷移などの理由を返します。共有をオフにすると診断を中止します。

### 再利用するトークンと部品を検索する

`search_design_tokens` に `{"query":"#abcdef"}` を渡すと、名前や値からトークンと定義範囲を調べられます。`search_components` は `{"query":"Card","limit":10}` のように部品名やエクスポート時の別名で検索できます。パスはプロジェクト相対で、行・列は1から始まります。`local` は外部に公開されていない定義です。再利用前に必要なプロパティとインポート方法を確認してください。

デザインシステムの確認には、次の読み取り専用ツールを使えます。

- `review_token_candidates` は、繰り返し使われる値ごとに、おすすめの対応、その理由、使用例を返します。`action` に `decide` などを渡すと絞り込めます。`propose_token_choices` には同じ `revision` と、`key` ごとの対応、理由、必要なら名前を渡します。提案は **デザインシステム → 候補を探す** で採用するか見送るかを選びます。ソースと保存済みの下書きは変わりません。
- 保存後に `review_migration_targets` で移行先が複数ある箇所を25件ずつ読みます。同じ `revision` と `snapshot` を使い、`propose_migration_targets` の `choices` に `index`、候補名 `name`、理由 `reason` をまとめて送ります（最大200件）。不明な箇所は保留します。**移行 → AIの提案を更新** で個別に選択し、差分を確認して適用します。提案はサーバーの再起動や次の提案で失われます。
- `suggest_design_tokens` は `minUses`（既定2）で下書きを提案します。代わりに `brand` に `#365acf` のような色を渡すとテーマを追加した案を返します。送信時は `revision` と `tokens` を `propose_design_tokens` に渡します。
- `audit_design_system` でカバレッジ、健全性、アクセシビリティの指摘を取得できます。
- `list_design_versions` で保存済みバージョンを新しい順に取得し、現在のブランド名も確認できます。`compare_design_versions` には保存済みのバージョンを、`compare_design_brands` には現在のブランド名を `from` と `to` で指定します。どちらも読み取り専用で、破壊的変更の総数と `offset` から25件の差分を返します。ポリシーの詳細は含みません。ブランド比較の途中でリビジョンが変わったら最初から取得してください。
- `list_design_components` で部品の定義位置、バリアント、使用数を取得できます。一覧と監査の指摘は `offset` で25件ずつ取得します。

どちらも大文字と小文字を区別しない部分一致で、既定は20件、最大50件です。`truncated` は打ち切り、`skipped` は読み飛ばした件数を示します。認証済みのクライアントはプレビュー共有がオフでも検索できます。

### 変更後の表示を検証する

1. 編集前に `get_selection` の主選択の `instanceId` と `revision` を `measure_selection` に渡します。`properties` には `["color"]` などを指定します。要素の表示寸法（`rect-width` と `rect-height`、px単位）は常に計測します。
2. ユーザーが変更を適用し、表示が落ち着いたら `get_selection` で再取得します。最新のIDとリビジョン、最初の `baselineId`、期待値 `expected`（例 `{"color":"rgb(171, 205, 239)"}`）を `verify_selection` に渡します。ブラウザーの計算値と文字列で完全一致するかを調べ、指定しなかった項目は変更前と比較します。
3. Undo後に選択が解除されたら同じ要素を選び直します。最新のIDとリビジョンを取得して `expected` を省くと、元に戻ったかを確認できます。ページ・画面寸法・要素が違う場合（再マウントを含む）や値が欠けた場合は合格にしません。基準値は共有タブ内に直近8件まで保持し、共有停止時に消去します。どちらのツールもファイルは変更しません。

視覚診断は参考値です。コントラストはsRGBで近似します。sRGBの色域外の色は色域内にクリップされるため、異なる広色域の色でも同じコントラストになることがあります。

### エージェントへの依頼を選ぶ

対応クライアントで `prompts/list` を使って一覧を確認し、`prompts/get` で依頼文を取得します。取得しただけでは作業は始まりません。

- `inspect_selection` は選択要素の調査、`compare_styles` は複数要素の比較用です。実行前に1つのタブで **Share with MCP** をオンにします。
- `fix_annotations` をエージェントが実行すると、送信済みの依頼に着手し、変更案を提出します。`review_changes` は状況を確認し、全件の処理が終わって未適用の変更案がある場合だけ **Review changes** に案内します。Before/After は対応する差分で利用できます。どちらも送信時の UUID を `batchId` に指定します。変更の承認はエディターで行います。

### プロジェクト情報を参照する

`resources/list` でJSONリソースを確認できます。例えば `resources/read` に `{"uri":"tenaoshi://project"}` を渡すと、プロジェクトID、ルートの package.json から検出した主要パッケージ、変更提案に対応する拡張子を取得できます。ファイルがない場合や読み取れない場合は `detectedPackages` が `null` になります。

- `tenaoshi://annotations` は確認待ちを含む送信済みの依頼を新しい順に最大100件返します。注釈ごとのIDと状態を確認できます。下書きや本文は含みません。
- `tenaoshi://selection` は選択範囲と主選択の詳細、`tenaoshi://layers` はレイヤーの親子関係を返します。共有中のタブが1つのときだけ一覧に表示し、読み取り時にも再確認します。画像は含みません。

### JSX の構造変更を提案する

対象レイヤーを選び、**Annotate layer** で注釈を付けて **Copy agent prompt** で送信します。次の例では、4行5列にある要素を同じファイルの6行3列にある親要素の先頭に移します。`tool` は指定した MCP ツールを呼び出して構造化された結果を返す関数です。行と列には実際の開始タグの位置を1から数えて指定してください。

```js
const { annotations } = await tool('get_annotation_batch', { batchId });
const note = annotations.find((item) => item.id === annotationId);
if (note?.anchor.source?.split(':').slice(0, 3).join(':') !== 'src/App.tsx:4:5')
  throw Error('Check the pin');
const file = 'src/App.tsx';
const { expectedDigest } = await tool('read_annotation_source', { batchId, file });
const target = { batchId, annotationId, file, expectedDigest, line: 4, column: 5 };
const { files } = await tool('propose_jsx_edit', {
  ...target,
  operation: 'move',
  parent: { line: 6, column: 3 },
  index: 0,
});
```

- **移動・複製**では `move` または `duplicate` に移動先・複製先の `parent` と `index` を渡します。`index` は変更前の直下の要素を0から数えた位置です。末尾に追加する場合は要素数を指定します。
- **挿入**では親に注釈を付け、`{ ...target, operation: 'insert', index: 0, jsx: '<span>New</span>' }` を渡します。
- **抽出**では対象の要素に注釈を付け、`{ ...target, operation: 'extract', name: 'Badge' }` を渡します。

対象は JSX・TSX 内の静的な HTML 要素です。挿入先の直下に式や本文が混在する場合、不正な入れ子になる場合、移動で JSX のスコープをまたぐ場合は拒否します。注釈時と現在のファイルのダイジェストが異なる場合は、再読み込みして注釈を付け直します。

成功すると `files` に差分が返り、注釈に結果が登録されます。同じ注釈への再報告は不要です。ほかの注釈の処理が終わったら、エディターの **Review changes** から却下または適用します。適用するまでソースは変わりません。適用後は **Undo** で元に戻せます。

### デザイントークンの変更を1回だけ許可する

**Tools → Design tokens** で編集可能な共通定義を選び、**MCP permission** で60秒間の許可を与えます。表示されたラベルをエージェントに渡してください。MCP の認証情報を持つクライアントが `apply_permitted_token` にその `label` と同じ種類の新しい値 `value` を指定すると、共通定義とその利用箇所に反映されます。**Revoke MCP** で解除でき、切断や再起動でも失効します。保存結果は **History** から確認・取り消しできます。画面共有とは別の許可で、エージェント自身が持つファイル操作権限には影響しません。

## 編集範囲と開発への参加

[フレームワーク別の対応表](../README.ja.md#画面上で編集する)を確認してください。React で `main` をフォーム内に移すとき、フォーム名の参照先が存在する可能性があると移動を拒否します。たとえば `h(Panel, {style: {color: "red"}})` のスタイルを `const style = {color: "red"}` に切り出して `h(Panel, {style})` にすると、プロパティを書き換えられるため、実際にはラベルがなくても拒否されることがあります。[判定の詳細（英語）](TEMPLATE-EDITING.md)

変更を提案するにはリポジトリのルートで作業ブランチを作り、変更と回帰テストを追加します。`vp exec playwright install chromium` でブラウザーを用意し、`vp run verify:release` で初回編集を含む検証を実行します。PR には変更点と確認結果を記載してください。[開発ガイド（英語）](../CONTRIBUTING.md)

## ERR_PNPM_IGNORED_BUILDS

pnpm 12 で `Ignored build scripts: esbuild@0.25.12` と表示されたら、`pnpm why esbuild` で依存元を確認します。Tenaoshi 0.3.0 は Vite 6.4.6 経由でこの版を利用します。

プロジェクトの方針でこの版のインストールスクリプトを実行しない場合、以下の **どちらか一方** を使えます。`!` は実行を拒否する指定です。ワークスペース全体の `pnpm-workspace.yaml` に `allowBuilds` の `esbuild@0.25.12: false` が記録されます。既存の承認方針を変更する前に設定を確認してください。

- 新規導入時にこの版を使う場合は `pnpm add -D tenaoshi --allow-build='!esbuild@0.25.12'`
- エラー後に依存関係とロックファイルが更新済みなら `pnpm install --frozen-lockfile --allow-build='!esbuild@0.25.12'`

通常の開発サーバーを起動して動作を確認します。[検証環境](validation/pnpm.ja.md)では、OS 用のバイナリがオプション依存としてインストールされました。オプション依存を省いた環境や別のバージョンにはこの例をそのまま適用せず、個別に確認してください。

## 手元の変更を試す場合

公開前の変更を試す場合は、[Vite+](https://viteplus.dev/guide/global-cli#install) を用意し、Tenaoshi リポジトリのルートで配布ファイルを作ります。

```sh
vp install
vp run build
vp pm pack -- --ignore-scripts
```

アプリ側ではパッケージ名の代わりに、出力された配布ファイルのパスを指定します（例：`pnpm add -D ../tenaoshi/tenaoshi-0.2.0.tgz`）。再インストールに備えてファイルは残してください。
