# タッチ入力で初期設定から移行を取り消すまで

2026年12月31日、開発版 `684b0271ee15` の Vite プラグインを日本語で検証した。Playwright のモバイル表示で、最初の「ツール」のタップ時にブラウザーが発行した `touchstart` と表示幅を確認した。WebKit ではタッチ入力が届いても `navigator.maxTouchPoints` が 0 になるため、イベントで判定した。

| 入力とブラウザー             | 画面幅（高さ 800px） | 結果    |
| ---------------------------- | -------------------- | ------- |
| タッチ Chromium 159.0.8154.6 | 320、390、600px      | 3件成功 |
| タッチ WebKit 27.2           | 320、390、600px      | 3件成功 |
| マウス Chromium 159.0.8154.6 | 1280、390、600px     | 3件成功 |

- 320px と 390px では 6 変数、600px では最初の提案が空の状態から最小使用回数を変えて 2 変数を書き出した。最後の候補をタップで解除し、再選択できた。
- 初期設定、提案、追加、変更確認、適用の各ボタンは操作前に面積の 98% 以上が表示され、中心が他の要素に隠れていなかった。ダイアログの横方向のはみ出しは検出されなかった。
- 保存後に再読み込みし、監査の説明を開いた。移行の適用前は登録済みトークンの参照が 0 件、適用後は 1 件で、取り消すと元の CSS に一致した。

## 再現方法

依存関係と Playwright の Chromium、WebKit を用意し、リポジトリ直下で実行する。

```sh
vp run build
node scripts/validate-design-onboarding.mjs
node scripts/validate-design-onboarding.mjs --touch
TENAOSHI_BROWSER=webkit node scripts/validate-design-onboarding.mjs --touch
```

ボタンはタップで操作した。選択リストは Playwright の `selectOption` を使用し、必要に応じて自動スクロールが入る。実機での指によるスクロール、OS の選択画面、ソフトウェアキーボード、Safari アプリそのものは未検証。Firefox は起動時に `Could not find profile folder` が発生し、一時プロファイルの場所を変更しても起動できなかったため、判定から除外した。
