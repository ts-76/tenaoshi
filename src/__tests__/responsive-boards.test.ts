import { test, expect } from 'vite-plus/test';
import {
  responsiveBoards,
  comparisonUrl,
} from '../../packages/overlay/src/react-editor/responsive-boards.js';

test('presets keep their display order when the active board changes', () => {
  for (const active of ['desktop', 'tablet', 'mobile']) {
    const sizes = { desktop: 1280, tablet: 768, mobile: 390 };
    expect(
      responsiveBoards(1280, active, sizes[active as keyof typeof sizes]).map((b) => b.width),
    ).toEqual([1280, 768, 390]);
  }
  expect(responsiveBoards(1280, 'custom', 601).map((b) => b.width)).toEqual([1280, 768, 390, 601]);
});

test('comparison frames stay on the configured preview origin and proxy path', () => {
  const base = 'http://localhost:7777/__tenaoshi_proxy__/';
  expect(comparisonUrl(base, '/cards', '?id=4#item')).toBe(base + 'cards?id=4#item');
  for (const path of ['//other.test', '/\\other.test', '/%2e%2e/admin', 'https://other.test'])
    expect(comparisonUrl(base, path)).toBe(base);
  expect(comparisonUrl('http://localhost:5173/', '/a', '#b')).toBe('http://localhost:5173/a#b');
});

test('remote CLI uses only a credential-free HTTP app origin for Live Preview', async () => {
  const { getEditorHTML } = await import('../../packages/overlay/src/editor-html.js');
  const { DEFAULT_CONFIG } = await import('../../packages/core/src/config.js');
  const origin = (livePreviewOrigin: string, hosted = false) => {
    const remoteAccess = {
      bindAddress: '127.0.0.1',
      allowedHosts: [],
      allowedOrigins: [],
      livePreviewOrigin,
    };
    const html = getEditorHTML({ ...DEFAULT_CONFIG, remoteAccess }, 'test', { hosted });
    return JSON.parse(
      html.match(/<script id="editor-config" type="application\/json">(.*?)<\/script>/)![1],
    ).livePreviewOrigin;
  };
  expect(origin('https://app.example:8443/')).toBe('https://app.example:8443');
  expect(origin('https://app.example', true)).toBeUndefined();
  for (const value of [
    'file:///tmp',
    'javascript:void(0)',
    '//app.example',
    'https://user@app.example',
    'https://app.example/path',
    'https://app.example/?token=1',
    'https://app.example/#part',
  ]) {
    expect(origin(value)).toBeUndefined();
  }
});
