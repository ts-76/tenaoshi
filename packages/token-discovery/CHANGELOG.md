# @tenaoshi/design-system

## 0.2.0

### English

- Use `triageTokens` to group candidates by the next action and see a suggested name and reason. The scan leaves your source and draft unchanged.
- Use `countReplaceable` to check how many uses match a chosen name and `addTriagedTokens` to add selected candidates to a draft.

### 日本語

- `triageTokens` で候補を次の操作ごとに分類し、名前の案と理由を確認できます。検出時にソースや下書きは変わりません。
- `countReplaceable` で指定した名前に置き換えられる箇所の数を確認し、`addTriagedTokens` で選んだ候補を下書きに追加できます。

## 0.1.0

### English

- Discover repeated values and existing token references from source strings. The ESM API includes TypeScript declarations and runs independently of the Tenaoshi editor.
- Use `tenaoshi-design` to create a draft, export CSS and documentation, and preview source migrations. Use a new path for each `init --out` file and `export --out` directory.
- Audit token usage and check CI thresholds with `tenaoshi-token-audit`. Use `tenaoshi-figma-sync` to work with Figma variables.

### 日本語

- ソース文字列から繰り返し使われる値と既存トークンへの参照を検出します。TypeScript の型定義を含む ESM API は、Tenaoshi エディターを導入せずに利用できます。
- `tenaoshi-design` で下書きを作成し、CSS やドキュメントを書き出し、ソースの変更案を確認できます。`init --out` のファイルと `export --out` のディレクトリには毎回新しいパスを指定してください。
- `tenaoshi-token-audit` でトークンの使用状況を監査し、CI の基準を満たすか確認できます。`tenaoshi-figma-sync` で Figma の変数を扱えます。
