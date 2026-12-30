# 既存プロジェクトでの初期化と再実行

2026年12月31日に開発版 `684b0271ee15` の CLI を検証した。追跡済みの対象ファイルだけをコミットから取り出し、プロジェクトごとに空白を含む一時ディレクトリの `src` に配置した。元の作業ツリーには書き込んでいない。

| 対象                                                     | ファイル                        |   tokens.css | 監査のカバレッジ | 指摘数 |  健全性 |
| -------------------------------------------------------- | ------------------------------- | -----------: | ---------------: | -----: | ------: |
| [ghq-sector](ghq-sector.ja.md) `65aea625b33e`            | ui/src の CSS と Svelte 各 1 件 | 2,041 バイト |          0 / 146 |    146 | 33.2192 |
| [stream-clocks-next](stream-clocks-next.ja.md) `8f5792d` | TSX 19 件、CSS 1 件、SCSS 2 件  | 1,673 バイト |          0 / 122 |    122 | 37.7049 |

## 実行手順

`CLI` は開発版の `packages/token-discovery/design.mjs` の絶対パスを指す。各一時ディレクトリで次の順に実行した。

```sh
node "$CLI" init src --out design-system.json
node "$CLI" export src --project design-system.json --format css --out generated
node "$CLI" export src --project design-system.json --format audit --out rules
node "$CLI" audit src --rules rules/token-audit.json --json
node "$CLI" ci src --rules rules/token-audit.json --min-health 80
```

## 結果

- 両方で初期化と書き出しは成功した。初期化と CSS 出力の直後にそれぞれ同じコマンドを再実行すると、終了コード 2 で既存ファイルを保持した。JSON に改行、CSS にコメントを追加した場合も再実行前後で全ファイルの SHA-256 が一致した。出力先を `next.json` と `generated-next` に変更すると、編集前とバイト単位で一致する結果を得た。
- 監査は両方ともスキップ 0 件で上限に達せず、指摘があり終了コード 1。CI も健全性が下限の 80 に届かず終了コード 1 だった。カバレッジの下限は既定の 0% のため、この項目は合格した。新規トークンを既存ソースに適用する前の測定で、既存の CSS 変数すべての利用率とは異なる。全工程後に元の入力ファイルの SHA-256 が一致した。
- 再実行時の案内に差がある。`init` は別のファイル名を選ぶよう促す一方、CSS の `export` は `EEXIST` と出力先の絶対パスを表示する。初回利用者には、新しいディレクトリを指定すれば既存の成果物を保ったまま続行できると案内する余地がある。
