export const versionsJapanese = {
  'Plan component upgrades': 'コンポーネントの移行計画を作成',
  'Component upgrade plan · {0}': 'コンポーネントの移行計画 · {0} 件',
  'Download component upgrade plan': 'コンポーネントの移行計画をダウンロード',
  'Expected value': '変更後の型・選択肢',
  'Check imports, dynamic values and unresolved uses manually.':
    'インポートや動的な値、解析できなかった使用箇所を手動で確認してください。',
  'Download the plan for all tasks.': 'すべての作業項目は移行計画をダウンロードして確認できます。',
  'Potential callers': '呼び出し元の候補',
  'These references may already be compatible.': '変更後の仕様に対応済みの箇所も含みます。',
  'Find imports of the old export and review a replacement before changing consumers.':
    '削除されたコンポーネントのインポートを探し、呼び出し元を変更する前に代替を確認してください。',
  'Remove the old prop or map it to a supported prop after checking behavior.':
    '動作を確認し、古いプロパティを削除するか、対応するプロパティに変更してください。',
  'Supply the required prop and verify that spread attributes provide it.':
    '必須のプロパティを指定してください。スプレッド属性を使う場合はその値も確認してください。',
  'Check each supplied value against the new type and convert it where necessary.':
    '各使用箇所で新しい型と値を照らし合わせ、必要に応じて変換してください。',
  'Select a supported variant and review the visual result.':
    '対応するバリアントを選び、見た目を確認してください。',

  'Using imported component API': '読み込んだ API と比較中',
  'Using saved component API · {0}': '保存済み API と比較中 · {0}',
  'Saved component API · {0}': '保存済みコンポーネント API · {0} 件',
  'Download saved component API': '保存済み API をダウンロード',
  'No saved component API for this version.':
    'このバージョンにはコンポーネント API が保存されていません。',
  'No component API for the comparison version.': '比較元に保存済み API がありません。',
  'Component API exceeds 256 KiB. Only tokens will be saved.':
    'API が 256 KiB を超えたため、トークンのみ保存します。',
  'Incomplete component scan. Only tokens will be saved.':
    'コンポーネントの解析が不完全なため、トークンのみ保存します。',
  'Source changed. Reopen Versions.': 'ソースが変更されました。バージョンを開き直してください。',
  'Release ZIP includes brands, policy exceptions and saved component paths.':
    'リリース ZIP にはブランド、ポリシー例外、保存済みコンポーネントのパスが含まれます。',
  'Download component API': '現在のコンポーネント API をダウンロード',
  'Compare component API with {0}': '{0} のコンポーネント API を読み込んで比較',
  'Compare component API': 'コンポーネント API を比較',
  'Component API breaks · {0}': 'コンポーネント API の破壊的変更 · {0} 件',
  'Unchecked prop contracts · {0}': 'Props を比較できなかったコンポーネント · {0} 件',
  'Clear component comparison': 'コンポーネントの比較を解除',
  'Invalid component API snapshot.': 'コンポーネント API のスナップショットが無効です。',
  'Component compatibility requires a complete scan.':
    'コンポーネントの比較には全件の解析が必要です。',
  'Removed export': '公開コンポーネントの削除',
  'Removed prop': 'Props の削除',
  'Newly required prop': 'Props の必須化',
  'Changed type': '型の変更',
  'Removed variant': 'Variant の削除',
  'Compatibility CSS': '互換CSS',
  'Map removed variables to the new active brand. Load after tokens.css.':
    '削除された変数の参照先を新しい有効ブランドから選んでください。互換CSSは tokens.css の後に読み込みます。',
  'No compatible variable': '互換性のある変数なし',
  'Skip variable': '移行しない',
  'Replacement for {0}': '{0} の移行先',
  'Download CLI replacements': 'CLI用の置換設定をダウンロード',
  'Download compatibility CSS': '互換CSSをダウンロード',
  'Cannot resolve CSS for these snapshots.': 'このスナップショットのCSSを解決できません。',
  'No token changes or detected component breaks since {0}':
    '{0} 以降のトークン変更とコンポーネントの破壊的変更は検出されませんでした。',
  'No changes since {0}': '{0} から変更はありません',
  'Suggested version': '推奨バージョン',
  'Choose manually': '手動で指定',
  '{0} breaking · {1} additions · {2} other': '破壊的変更 {0} 件 · 追加 {1} 件 · その他 {2} 件',
  'Use suggested version': '推奨バージョンを使用',
  'Download release ZIP': 'リリース ZIP をダウンロード',
  'Release ZIP includes all brands and policies, including exception paths and reasons.':
    'リリース ZIP には全ブランドとポリシーが含まれます。例外のファイルパスと理由も含まれます。',
  Versions: 'バージョン',
  'Snapshots include all brands. The latest 50 are kept.':
    '全ブランドのスナップショットを最新50件まで保持します。',
  'Version number': 'バージョン番号',
  'Create snapshot': 'スナップショットを作成',
  'Save your draft and resolve any proposal before creating a snapshot.':
    '下書きを保存し、保留中の提案を処理してからスナップショットを作成してください。',
  Snapshot: 'スナップショット',
  'Compare with': '比較元',
  'Compared with an empty project': '空のプロジェクトとの比較',
  'Download changelog': '変更履歴をダウンロード',
  'Download migration guide': '移行ガイドをダウンロード',
  'Download release notes': 'リリースノートをダウンロード',
  'Download snapshot': 'スナップショットをダウンロード',
  'Review restore': '復元内容を確認',
  'Draft changed. Review the snapshot again.':
    '下書きが変更されました。復元内容を再確認してください。',
  'Replace all draft brands with version {0}':
    '全ブランドの下書きをバージョン {0} の内容で置き換えます。',
  'Restore to draft': '下書きに復元',
  'Cancel restore': '復元をキャンセル',
  'Use a stable version such as 1.0.0.': '1.0.0 のような安定版の番号を指定してください。',
  'Choose a version higher than the latest snapshot.':
    '最新のスナップショットより大きいバージョン番号を指定してください。',
};
