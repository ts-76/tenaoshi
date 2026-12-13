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
