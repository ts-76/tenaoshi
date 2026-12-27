import { expect, test } from 'vite-plus/test';
import { imagePath } from '../../packages/overlay/src/react-editor/image-path.js';

test('image paths decode once for search and display while retaining the original URL', () => {
  const url = '/dir/%E7%8C%AB%20100%25-%2520.png';
  expect(imagePath(url)).toEqual({ url, path: '/dir/猫 100%-%20.png' });
});

test('malformed escapes only affect the corresponding image path', () => {
  expect(['/bad%.png', '/%E0%A4.png', '/a%20b.png'].map(imagePath)).toEqual([
    { url: '/bad%.png', path: '/bad%.png' },
    { url: '/%E0%A4.png', path: '/%E0%A4.png' },
    { url: '/a%20b.png', path: '/a b.png' },
  ]);
});
