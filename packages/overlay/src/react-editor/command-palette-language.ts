import type { Language } from './language.js';

const japanese: Record<string, string> = {
  'Command palette': 'コマンドパレット',
  'Search commands and targets': '操作や編集対象を検索',
  'Search results': '検索結果',
  'Recently used': '最近使った項目',
  'No matching items': '該当する項目がありません',
  'Searching project files…': 'プロジェクトのファイルを検索中…',
  'Project search is unavailable.': 'プロジェクト内を検索できません。',
  'Some project results are unavailable.': 'プロジェクトの検索結果の一部を取得できませんでした。',
  'This target is no longer available.': 'この対象は現在利用できません。',
  'The preview did not confirm this action.': 'プレビューで操作を確認できませんでした。',
  'Wait for the current save to finish.': '保存が完了するまでお待ちください。',
  'Connect to Tenaoshi first.': '先に Tenaoshi に接続してください。',
  'Wait for the preview to load.': 'プレビューの読み込みが完了するまでお待ちください。',
  'Exit interaction mode first.': '先に操作モードを終了してください。',
  'This layer is hidden.': 'このレイヤーは非表示です。',
  'Apply or discard staged changes first.': '先にステージ済みの変更を適用または破棄してください。',
  'Revoke direct MCP access before changing pages.':
    'ページを切り替える前に MCP の直接編集許可を取り消してください。',
  'There are no staged changes to review.': '確認するステージ済みの変更がありません。',
  'Review the draft from the first edit guide.': '初回編集ガイドから下書きを確認してください。',
  'Finish or skip the first edit guide first.':
    '初回編集ガイドを完了するか、スキップしてください。',
  'There is no change to undo.': '元に戻せる変更がありません。',
  'There is no change to redo.': 'やり直せる変更がありません。',
  Command: '操作',
  Layer: 'レイヤー',
  File: 'ファイル',
  Component: 'コンポーネント',
  Token: 'トークン',
  Page: 'ページ',
  Setting: '設定',
  Undo: '元に戻す',
  Redo: 'やり直す',
  'Review staged changes': 'ステージ済みの変更を確認',
  'Work with AI': 'AIに任せる',
  'Insert frame': 'フレームを挿入',
  'Insert rectangle': '長方形を挿入',
  'Insert text': 'テキストを挿入',
  'Toggle layers panel': 'レイヤーパネルの表示切り替え',
  'Toggle properties panel': 'プロパティパネルの表示切り替え',
  'Use light appearance': 'ライトテーマに切り替え',
  'Use dark appearance': 'ダークテーマに切り替え',
  'Use system appearance': '外観をシステム設定に合わせる',
  'Switch editor to English': 'エディターを英語に切り替え',
  'Switch editor to Japanese': 'エディターを日本語に切り替え',
  'Home page': 'ホームページ',
  'Auto layout': 'オートレイアウト',
};

export function paletteText(language: Language, label: string) {
  return language === 'ja' && Object.hasOwn(japanese, label) ? japanese[label] : label;
}

export const categoryAliases = {
  Command: ['operation', 'action', 'コマンド', 'アクション'],
  Layer: ['element', 'node', 'レイヤ', '要素', '階層'],
  File: ['source', 'path', 'ソース', 'コード'],
  Component: ['widget', 'UI', '部品', 'コンポーネント'],
  Token: ['design token', 'variable', 'CSS', 'デザイントークン', '変数'],
  Page: ['route', 'artboard', 'ルート', '画面', 'アートボード'],
  Setting: ['preferences', 'configuration', '環境設定'],
};

export const commandAliases = {
  review: ['save', 'apply', 'discard', 'diff', '保存', '適用', '破棄', '差分'],
  ai: ['agent', 'MCP', 'Claude', 'Codex', 'Cursor', 'connect', 'エージェント', '接続', '依頼'],
  undo: ['revert', '元に戻す', '取り消し'],
  redo: ['repeat', 'やり直し', '再実行'],
  frame: ['draw', 'frame', 'フレーム', '作成', '追加'],
  rectangle: ['draw', 'shape', '四角形', '図形', '追加'],
  text: ['add', 'text', 'テキスト', '文字', '追加'],
  layers: ['sidebar', 'show', 'hide', 'レイヤー', 'サイドバー', '表示', '非表示'],
  properties: ['inspector', 'sidebar', 'プロパティ', 'インスペクター'],
  light: ['theme', 'light', '外観', 'ライト', '明るい'],
  dark: ['theme', 'dark', '外観', 'ダーク', '暗い'],
  system: ['theme', 'auto', '外観', 'システム', '自動'],
  en: ['language', 'locale', '英語', '言語'],
  ja: ['language', 'locale', '日本語', '言語'],
};

export const homePageAliases = ['home page', 'top', 'ホームページ', 'トップ'];
