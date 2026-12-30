# 小さなプロジェクトで初期化に失敗したときの復帰

> 修正前の再現記録です。現在の手順は [Quick start](../../packages/token-discovery/README.md#quick-start) を参照してください。既存の下書きへのリダイレクトは避けてください。

繰り返し値がなくても、エラーに従ってブランド色を指定すると CSS を生成できた。再実行で注意が必要なのは JSON の保存先。README の例と同じく `> design-system.json` を使うと、シェルが CLI の起動前に既存ファイルを空にする。入力を間違えても元の下書きが残るよう、再実行では別名で保存して内容を確認したい。

## 初回の操作

空の一時ディレクトリに配布用の `tenaoshi-token-discovery-0.1.0.tgz` を `npm install --ignore-scripts --offline` で導入した。Node.js v26.15.1、npm 12.2.3、zsh を使用。操作の手掛かりはインストール先の README と `tenaoshi-design --help` のみ。

```sh
export PATH="$PWD/node_modules/.bin:$PATH"
mkdir src
echo '.card { color: #2255aa; padding: 13px; border-radius: 7px; }' > src/app.css
tenaoshi-design discover src
tenaoshi-design init src > design-system.json
```

`discover` は候補 0 件、スキップ 0 件、`limited: false`。続く `init` は終了コード 2 で次の案内を出した。

> No repeated values. Supply --color with a six-digit hex color.

この時点で JSON は 0 バイト。試しにそのまま下記の `export` を実行すると `Unexpected end of JSON input` で終了し、出力先は作られなかった。案内に従って元の CSS の文字色を指定し、空の JSON を作り直した。

```sh
tenaoshi-design init src --color '#2255aa' > design-system.json
tenaoshi-design export src --project design-system.json --format css --out first
```

両方とも終了コード 0。JSON に 8 トークンが入り、`first/tokens.css` の `--brand-action` はライトで `#2255aa`、ダークで `#6f91c8` になった。元の余白と角丸は出力に含まれず、`src/app.css` は検証終了時も元の内容と一致した。

## 再実行と既存データの保護

すべて自作のテストデータで試し、内容の一致は `cmp` で確認した。

| 操作                                                       | 終了コード | 結果                                                               |
| ---------------------------------------------------------- | ---------- | ------------------------------------------------------------------ |
| 同じ色で再度初期化し、別名の `next.json` に保存            | 0          | 初回成功時の JSON と一致                                           |
| `next.json` から再び `--out first` に出力                  | 2          | `EEXIST`。既存の CSS は変化なし                                    |
| 出力先を `--out second` に変更                             | 0          | 初回の CSS と一致                                                  |
| 手書きの `tokens.css` だけがある `custom` に出力           | 2          | `EEXIST`。コメント `/* keep */` は残り、追加ファイルなし           |
| `{"foo":42}` をプロジェクトとして新規ディレクトリに出力    | 2          | `Invalid design system project.`。入力は変化せず、出力先も作られず |
| `--color '#abc'` で別名に保存し、成功時だけ `&& mv` で置換 | 2          | `Expected an opaque hex color.`。既存 JSON は変化なし              |
| 同じ不正な色で既存 JSON に直接リダイレクト                 | 2          | 既存 JSON が 0 バイトになった                                      |
| 正しい色で別名に生成し、成功後に空の JSON を置換           | 0          | 初回成功時の JSON と一致                                           |

最後の復元は未編集の下書きで確認した。手作業の編集内容は再生成では戻せない。README の初回例に、再実行では未使用の JSON 名と新しい出力ディレクトリを選ぶ例があると、失敗後も元の下書きと見比べられる。
