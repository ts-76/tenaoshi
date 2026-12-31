# 配布候補を初めて使って CSS と監査ルールを作る

> 修正前の再現記録です。現在の手順は [Quick start](../../packages/token-discovery/README.md#quick-start) を参照してください。既存の下書きへのリダイレクトは避けてください。

同梱 README と `--help` を頼りに、ローカルの zsh で試した。PATH は変更していない。Node.js v26.15.1、npm 12.2.3 を使用。以下の例の `$ARCHIVE` は生成済みの配布アーカイブの絶対パス。

## 最初の起動

`mktemp -d` で作った空のディレクトリで次の操作を行った。初期化とインストールはともに終了コード 0。31 パッケージが追加された。

```sh
npm init -y
npm install --offline --ignore-scripts "$ARCHIVE"
mkdir src
cat > src/app.css <<'CSS'
.card { color: #2255aa; padding: 8px; }
.badge { color: #2255aa; padding: 8px; }
CSS
tenaoshi-design discover src
```

最後の行で `command not found: tenaoshi-design`（127）。README の「Audit and CI」にある別の CLI の呼び出し方を参考に、以降はプロジェクト直下で次のように実行した。

```sh
cli=./node_modules/.bin/tenaoshi-design
"$cli" --help
"$cli" discover src > discover.json
"$cli" analyze src > analyze.json
"$cli" organize src > organize.json
"$cli" init src > init.json
mv init.json design-system.json
```

すべて成功（0）。色と余白を各 2 件検出し、skipped は 0、limited は false。案には値を持つ `--color-1` と `--space-1`、用途名で参照する `--color-text-primary` と `--space-inset-default` があった。

## CSS の出力と再実行

README の監査ルール出力例を元に、ヘルプで見つけた css 形式も試した。

```sh
"$cli" export src --project design-system.json --format css --out css
"$cli" export src --project design-system.json --format audit --out audit
```

両方とも成功（0）。`css/tokens.css` のライト・ダーク両方に同じ 4 変数があり、`audit/token-audit.json` にも 4 件登録された。CSS を同じ出力先に再出力すると `EEXIST`（2）。ヘルプの説明どおり `--out css-next` に変えると成功し、`cmp css/tokens.css css-next/tokens.css` も 0 だった。

## 監査と CI

次の 2 コマンドを、CSS 出力直後と手作業での置き換え後に実行した。

```sh
"$cli" audit src --rules audit/token-audit.json --json
"$cli" ci src --rules audit/token-audit.json --min-health 80
```

| 状態       | 監査結果          | 監査の終了コード | CI の health | CI の終了コード |
| ---------- | ----------------- | ---------------- | ------------ | --------------- |
| 出力直後   | 0/4、literal 4 件 | 1                | 50           | 1               |
| 置き換え後 | 4/4、指摘なし     | 0                | 100          | 0               |

出力だけでは直書きが残る。初回の CI では coverage が 0% でも最低値が 0% のため Pass と表示され、health が 80 未満で失敗した。値が登録済みでも直書きの場合は半分の点数になる。監査の suggestions から用途名を選び、次のように `src/app.css` を変更して再実行した。ルールとしきい値は変更していない。

```css
@import '../css/tokens.css';
.card {
  color: var(--color-text-primary);
  padding: var(--space-inset-default);
}
.badge {
  color: var(--color-text-primary);
  padding: var(--space-inset-default);
}
```

検証範囲は合成 CSS に対するローカル CLI の静的判定まで。ブラウザでのスタイル適用と外部 CI 上での実行は未確認。
