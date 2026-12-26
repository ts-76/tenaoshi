export const projectHealthJapanese = {
  'Project Health': 'プロジェクト診断',
  'Diagnostic report': '診断レポート',
  'Include in report': 'レポートに含める項目',
  'Environment and version': '実行環境とバージョン',
  'Connection status': '接続状態',
  'Diagnostic checks': '診断項目',
  'Error codes': 'エラーコード',
  'Processing time': '処理時間',
  'Report JSON': 'レポートの JSON',
  'Copy JSON': 'JSON をコピー',
  'Select JSON': 'JSON を選択',
  'Save JSON': 'JSON を保存',
  'Report copied.': 'レポートをコピーしました。',
  'JSON selected. Use your browser’s Copy command.':
    'JSON を選択しました。ブラウザーのコピー操作でコピーできます。',
  'Diagnose again': '再診断',
  Healthy: '正常',
  'Needs attention': '要対応',
  Unverified: '未確認',
  'Optional feature off': '任意機能は無効',
  'Static configuration (doctor)': '設定の静的診断（doctor）',
  'Connect to the editor to read setup diagnostics.':
    'エディターに接続して設定の診断結果を取得してください。',
  'Doctor verified the project configuration.': 'doctor がプロジェクトの設定を確認しました。',
  'A dependency or integration is missing. Follow the doctor output and rerun it in the app folder.':
    '依存関係または連携の設定が不足しています。doctor の案内に従って修正し、アプリのフォルダーで再実行してください。',
  'Check the supported framework and the selected app folder.':
    '対応するフレームワークと選択したアプリのフォルダーを確認してください。',
  'Doctor requires a manual check. Verify the active integration and then diagnose again.':
    'doctor では手動確認が必要です。有効な連携の設定を確認してから再診断してください。',
  'Editor server': 'エディターサーバー',
  'Connected on port {0}.': 'ポート {0} に接続中です。',
  'Connected. Port is unverified.': '接続中です。ポート番号は未確認です。',
  'Start the editor server and reload the editor to reconnect.':
    'エディターサーバーを起動し、画面を再読み込みして再接続してください。',
  'Preview server and bridge': 'プレビューサーバーとブリッジ',
  'Port {0} is not listening. Start the app dev server and reload the preview.':
    'ポート {0} が待ち受けていません。アプリの開発サーバーを起動し、プレビューを再読み込みしてください。',
  'The bridge is responding. App port {0}.':
    'ブリッジが応答しています。アプリのポートは {0} です。',
  'Wait for the preview to report its bridge, or reload it after starting the app.':
    'プレビューのブリッジからの応答を待つか、アプリ起動後にプレビューを再読み込みしてください。',
  'Source identifiers': 'ソース識別子',
  'Connect the preview to check its source identifiers.':
    'プレビューに接続してソース識別子を確認してください。',
  'No source identifiers were observed. Check the stamping integration and reload the preview.':
    'ソース識別子を検出できませんでした。識別子を付与する設定を確認し、プレビューを再読み込みしてください。',
  'The selected source is not verified. Select an authored layer again.':
    '選択中のソースを確認できません。ソースのあるレイヤーを選び直してください。',
  'The preview reports authored source identifiers.':
    'プレビューからソース識別子を確認できました。',
  'Hot reload (HMR)': 'ホットリロード（HMR）',
  'Vite attempted a hot update. Check the preview to confirm the change was applied.':
    'Vite がホットリロードを試みました。変更が反映されたかプレビューで確認してください。',
  'No hot update was confirmed for this preview. Check HMR in the dev server.':
    'このプレビューではホットリロードを確認できていません。開発サーバーの HMR を確認してください。',
  'Source write access': 'ソースの書き込み権限',
  'The selected file and its directory are writable.':
    '選択したファイルとそのフォルダーに書き込めます。',
  'The project directory is writable. Select a layer to check its source file.':
    'プロジェクトのフォルダーに書き込めます。レイヤーを選択するとソースファイルも確認できます。',
  'Check write permissions on the file and its containing directory.':
    'ファイルとそのフォルダーの書き込み権限を確認してください。',
  'Select a layer with a current source identifier to check write permissions.':
    'ソース識別子が確認できるレイヤーを選び、書き込み権限を確認してください。',
  'CSS resolution': 'CSS の解決状況',
  'Resolved {0} authored CSS rules for the selected layer.':
    '選択したレイヤーからソースにある CSS 規則を {0} 件特定しました。',
  'The selected layer has an available stylesheet or style authoring method.':
    '選択したレイヤーに利用可能なスタイルシートまたはスタイルの記述方式があります。',
  'No editable target was found. Check stylesheet imports and Edit in.':
    '編集先を見つけられませんでした。スタイルシートの読み込みと「編集先」を確認してください。',
  'Select a layer with authored styles to verify CSS resolution.':
    'ソースにスタイルがあるレイヤーを選び、CSS の解決状況を確認してください。',
  'A Git worktree was detected.': 'Git の作業ツリーを検出しました。',
  'This app is outside a Git worktree. The editor can run without Git.':
    'このアプリは Git の作業ツリー外にあります。Git なしで編集できます。',
  'Check Git availability from the app directory.':
    'アプリのフォルダーで Git が利用できるか確認してください。',
  'MCP preview sharing': 'MCP プレビュー共有',
  'Preview sharing is enabled in this tab.': 'このタブではプレビューを共有しています。',
  'Preview sharing is off in this tab. Enable it in Annotations only when needed.':
    'このタブではプレビューを共有していません。必要なときだけ「注釈」で有効にしてください。',
  'MCP preview sharing is unavailable until annotations are available.':
    '注釈が利用できる状態になると MCP プレビュー共有を利用できます。',
  'Running version': '実行中のバージョン',
  'The running package version could not be read.':
    '実行中のパッケージのバージョンを確認できませんでした。',
  'Project Health could not read the server report. Check the connection and try again.':
    'サーバーの診断結果を取得できませんでした。接続を確認して再診断してください。',
};
