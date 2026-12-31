// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import type { TenaoshiConfig } from '@tenaoshi/core';

export interface EditorConfig {
  workspaceId?: string;
  token: string;
  hosted: boolean;
  previewUrl: string;
  livePreviewOrigin?: string;
  gitEnabled?: boolean;
  annotationsUrl?: string;
  playground?: boolean;
  viewport: { width: number; height: number };
}

export const livePreviewWindowPath = '/__tenaoshi/live-preview';

export function getLivePreviewHTML() {
  return `<!doctype html>
<html lang="en" class="live-preview-window">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Live Preview</title>
  <link rel="stylesheet" href="/__tenaoshi_assets__/react-editor.css">
</head>
<body>
  <div id="live-preview-root"></div>
  <script src="/__tenaoshi_assets__/react-editor.js" defer></script>
</body>
</html>`;
}

function livePreviewOrigin(config: TenaoshiConfig) {
  if (!config.remoteAccess) return `http://localhost:${config.targetPort}`;
  // With only the editor forwarded, keep using its working preview proxy.
  const origin = config.remoteAccess.livePreviewOrigin;
  if (typeof origin !== 'string' || !URL.canParse(origin)) return;
  const url = new URL(origin);
  if ((url.protocol === 'https:' || url.protocol === 'http:') && url.href === url.origin + '/')
    return url.origin;
}

export function getEditorHTML(
  config: TenaoshiConfig,
  token: string,
  options: {
    workspaceId?: string;
    hosted: boolean;
    previewOrigin?: string;
    previewAtRoot?: boolean;
    annotationsUrl?: string;
    playground?: boolean;
  },
) {
  const data: EditorConfig = {
    token,
    workspaceId: options.workspaceId,
    hosted: options.hosted,
    previewUrl: options.hosted
      ? '/'
      : (options.previewOrigin || '') +
        (options.previewOrigin && options.previewAtRoot ? '/' : '/__tenaoshi_proxy__/'),
    livePreviewOrigin: options.hosted ? undefined : livePreviewOrigin(config),
    viewport: config.defaultViewport,
    gitEnabled: !config.remoteAccess,
    annotationsUrl: options.annotationsUrl,
    playground: options.playground,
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
