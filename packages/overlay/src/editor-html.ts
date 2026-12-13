import type { TenaoshiConfig } from '@tenaoshi/core';

export interface EditorConfig {
  token: string;
  hosted: boolean;
  previewUrl: string;
  livePreviewPort?: number;
  annotationsUrl?: string;
  viewport: { width: number; height: number };
}

export function getEditorHTML(
  config: TenaoshiConfig,
  token: string,
  options: { hosted: boolean; previewOrigin?: string; annotationsUrl?: string },
) {
  const data: EditorConfig = {
    token,
    hosted: options.hosted,
    previewUrl: options.hosted ? '/' : (options.previewOrigin || '') + '/__tenaoshi_proxy__/',
    livePreviewPort: options.hosted ? undefined : config.targetPort,
    viewport: config.defaultViewport,
    annotationsUrl: options.annotationsUrl,
  };
  const bootstrap = JSON.stringify(data).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Tenaoshi Editor</title>
  <link rel="stylesheet" href="/__tenaoshi_assets__/react-editor.css">
</head>
<body>
  <div id="editor-root"></div>
  <script id="editor-config" type="application/json">${bootstrap}</script>
  <script src="/__tenaoshi_assets__/react-editor.js" defer></script>
</body>
</html>`;
}
