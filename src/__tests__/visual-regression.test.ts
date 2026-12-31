import { expect, test } from 'vite-plus/test';
import { checkPng, pixelDiff } from '../../packages/overlay/src/react-editor/visual-regression.js';
function png(w: number, h: number) {
  const bytes = new DataView(new ArrayBuffer(24));
  [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, w, h].forEach((n, i) => bytes.setUint32(i * 4, n));
  return bytes;
}
test('bound local PNGs before decoding', () => {
  expect(checkPng(png(3840, 2160), 16000000)).toBe(true);
  for (const header of [
    png(0, 1),
    png(8193, 1),
    png(3840, 2400),
    new DataView(new ArrayBuffer(1)),
    new DataView(new ArrayBuffer(24)),
  ])
    expect(checkPng(header, 100)).toBe(false);
  expect(checkPng(png(2, 2), 17 * 1024 * 1024)).toBe(false);
});
test('mark visible channel and alpha changes while ignoring hidden RGB values', () => {
  const a = {
    width: 2,
    height: 2,
    data: new Uint8ClampedArray([0, 0, 0, 255, 10, 20, 30, 255, 1, 2, 3, 0, 1, 2, 3, 254]),
  };
  const b = {
    ...a,
    data: new Uint8ClampedArray([0, 0, 0, 255, 10, 21, 30, 255, 0, 0, 0, 0, 1, 2, 3, 255]),
  };
  expect(pixelDiff(a, a)?.changed).toBe(0);
  const diff = pixelDiff(a, b)!;
  expect(diff.changed).toBe(2);
  expect([...diff.data]).toEqual([
    24, 24, 24, 255, 255, 32, 144, 255, 24, 24, 24, 255, 255, 32, 144, 255,
  ]);
  expect(pixelDiff(a, { ...b, width: 1, height: 4 })).toBeNull();
  expect(pixelDiff(a, { ...b, data: new Uint8ClampedArray(0) })).toBeNull();
});
