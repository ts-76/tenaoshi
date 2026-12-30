import type { Pixels } from './visual-regression.js';

export type BoardBaseline = {
  key: string;
  label: string;
  pixels: Pixels;
  result?: { changed: number; scaled: boolean };
};

// Chromium can report slightly different transformed widths after a fractional
// scroll even when the viewport and scale stay fixed. Compare in layout units.
export function boardExtent(size: number) {
  return Math.round(size * 64);
}

export function boardCaptureKey({
  board,
  path,
  suffix,
  width,
  height,
  displayWidth,
  displayHeight,
}: {
  board: string;
  path: string;
  suffix?: string;
  width: number;
  height: number;
  displayWidth: number;
  displayHeight: number;
}) {
  return JSON.stringify([
    board,
    path,
    suffix ?? '',
    width,
    height,
    boardExtent(displayWidth),
    boardExtent(displayHeight),
  ]);
}

export function canCompareBoard(width: number, height: number) {
  return width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 8388608;
}

export type BoardAction =
  | { type: 'keep'; baseline: BoardBaseline }
  | { type: 'compare'; key: string; changed: number; scaled: boolean }
  | { type: 'remove'; key: string }
  | { type: 'clear' };

// Up to 64 MiB of retained RGBA data, independently of the active comparison.
export function fitsBoardBudget(baselines: BoardBaseline[], width: number, height: number) {
  return (
    canCompareBoard(width, height) &&
    baselines.length < 12 &&
    baselines.reduce(
      (sum, entry) => sum + entry.pixels.width * entry.pixels.height,
      width * height,
    ) <= 16_777_216
  );
}

export function updateBaselines(baselines: BoardBaseline[], action: BoardAction): BoardBaseline[] {
  switch (action.type) {
    case 'clear':
      return [];
    case 'remove':
      return baselines.filter((entry) => entry.key !== action.key);
    case 'keep': {
      const { baseline } = action;
      if (
        baselines.some((entry) => entry.key === baseline.key) ||
        !fitsBoardBudget(baselines, baseline.pixels.width, baseline.pixels.height)
      )
        return baselines;
      return [...baselines, baseline];
    }
    case 'compare':
      return baselines.map((entry) =>
        entry.key === action.key
          ? { ...entry, result: { changed: action.changed, scaled: action.scaled } }
          : entry,
      );
  }
}
