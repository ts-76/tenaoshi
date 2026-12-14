import { test, expect } from 'vite-plus/test';
import {
  boardPositions,
  responsiveBoards,
  validPageLayout,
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

test('only restore bounded board sets with app-local paths and an existing active board', () => {
  const page = { path: '/products/日本語', width: 390 };
  const layout = { pages: [page, { path: '/', width: 1200 }], active: 1 };
  expect(validPageLayout(layout)).toBe(true);
  for (const path of [
    '//example.org',
    '/../escape',
    '/%2e./escape',
    '/a%2fb',
    '/\\example.org',
    '/page?token=value',
    '/#secret',
    '/__tenaoshi/',
    '/%5f_tenaoshi/',
    '/%00',
    '/%',
  ]) {
    expect(validPageLayout({ ...layout, pages: [page, { path, width: 500 }] })).toBe(false);
  }
  for (const bad of [
    null,
    {},
    { ...layout, active: 2 },
    { ...layout, active: 0.5 },
    { ...layout, pages: [page] },
    { ...layout, pages: Array(7).fill(page) },
    { ...layout, pages: [page, null] },
    ...[239, 4097, 310.5, '390'].map((width) => ({ ...layout, pages: [page, { ...page, width }] })),
  ])
    expect(validPageLayout(bad)).toBe(false);
});

test('page layouts retain explicit board geometry and reject invalid stored preferences', () => {
  const page = { path: '/', width: 390 };
  const other = { ...page, height: 800, scheme: 'dark' as const, x: 60, y: 900 };
  expect(validPageLayout({ active: 0, pages: [page, other] })).toBe(true);
  expect(boardPositions([page, other], 600)).toEqual([
    { width: 390, height: 600, x: 0, y: 0 },
    { width: 390, height: 800, x: 60, y: 900 },
  ]);
  for (const invalid of [
    { x: -1 },
    { y: 1.2 },
    { height: 0 },
    { height: 4097 },
    { scheme: 'red' },
    { x: '3' },
  ])
    expect(validPageLayout({ active: 0, pages: [page, { ...other, ...invalid }] })).toBe(false);
});
