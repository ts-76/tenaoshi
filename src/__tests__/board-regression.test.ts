import { expect, test } from 'vite-plus/test';
import {
  boardCaptureKey,
  updateBaselines,
  fitsBoardBudget,
  canCompareBoard,
} from '../../packages/overlay/src/react-editor/board-regression.js';

test('keep comparisons bound to a board, route, viewport and displayed scale', () => {
  const capture = {
    board: 'desktop',
    path: '/shop',
    suffix: '?item=1',
    width: 1440,
    height: 1024,
    displayWidth: 720,
    displayHeight: 512,
  };
  const key = boardCaptureKey(capture);
  expect(boardCaptureKey({ ...capture })).toBe(key);
  expect(boardCaptureKey({ ...capture, displayWidth: 351.18487548828125 })).toBe(
    boardCaptureKey({ ...capture, displayWidth: 351.184814453125 }),
  );
  for (const change of [
    { board: 'mobile' },
    { path: '/orders' },
    { suffix: '?item=2' },
    { suffix: '#top' },
    { width: 720 },
    { height: 512 },
    { displayWidth: 360 },
    { displayWidth: 720.1 },
    { displayHeight: 256 },
  ]) {
    expect(boardCaptureKey({ ...capture, ...change })).not.toBe(key);
  }
});
test('bound board pixels retained in memory without affecting original PNG downloads', () => {
  expect(canCompareBoard(3840, 2160)).toBe(true);
  expect(canCompareBoard(4096, 2048)).toBe(true);
  expect(canCompareBoard(4096, 2049)).toBe(false);
  expect(canCompareBoard(8193, 1)).toBe(false);
  expect(canCompareBoard(0, 1)).toBe(false);
});

const stored = (key: string, width = 1, height = 1) => ({
  key,
  label: key,
  pixels: { width, height, data: new Uint8ClampedArray(4) },
});
test('retain the last comparison independently for each board and clear selectively', () => {
  const desktop = stored('desktop'),
    phone = stored('phone');
  const both = updateBaselines([desktop], { type: 'keep', baseline: phone });
  expect(updateBaselines(both, { type: 'keep', baseline: stored('desktop') })).toBe(both);
  const compared = updateBaselines(both, {
    type: 'compare',
    key: 'desktop',
    changed: 1,
    scaled: true,
  });
  expect(compared).toEqual([{ ...desktop, result: { changed: 1, scaled: true } }, phone]);
  const next = updateBaselines(compared, {
    type: 'compare',
    key: 'desktop',
    changed: 0,
    scaled: false,
  });
  expect(next[0].result).toEqual({ changed: 0, scaled: false });
  expect(updateBaselines(next, { type: 'remove', key: 'desktop' })).toEqual([phone]);
  expect(updateBaselines(next, { type: 'clear' })).toEqual([]);
});
test('reject new baselines over count or cumulative pixel limits without evicting older boards', () => {
  const full = Array.from({ length: 12 }, (_, i) => stored(String(i)));
  expect(fitsBoardBudget(full.slice(1), 1, 1)).toBe(true);
  expect(fitsBoardBudget(full, 1, 1)).toBe(false);
  const large = [stored('first', 4096, 2048)];
  expect(fitsBoardBudget(large, 4096, 2048)).toBe(true);
  large.push(stored('second', 4096, 2048));
  expect(updateBaselines(large, { type: 'keep', baseline: stored('third') })).toBe(large);
});
