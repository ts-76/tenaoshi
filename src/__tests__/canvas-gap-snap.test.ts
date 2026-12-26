import { describe, expect, it } from 'vite-plus/test';
import { prepareCanvasGapSnap } from '../../packages/overlay/src/react-editor/canvas-gap-snap.js';

const box = (x: number, y: number, width = 20, height = 20) => ({ x, y, width, height });

describe('canvas equal-gap snapping', () => {
  it('reuses candidates for extensions and releases when leaving the row or tolerance', () => {
    const resolve = prepareCanvasGapSnap(box(0, 0), [box(40, 0), box(80, 0)]);
    expect(resolve({ x: 118, y: 0 }, 3, {})).toEqual({ axis: 'x', offset: 120, position: 120 });
    expect(resolve({ x: 118, y: 20 }, 3, {})).toBeUndefined();
    expect(resolve({ x: 116, y: 0 }, 3, {})).toBeUndefined();
    expect(resolve({ x: 118, y: 0 }, 3, { x: 119 })).toBeUndefined();
  });

  it('splits a vertical gap using the moving layer size', () => {
    const resolve = prepareCanvasGapSnap(box(20, 0, 20, 30), [box(20, 10), box(20, 100)]);
    expect(resolve({ x: 0, y: 51 }, 2, {})).toEqual({ axis: 'y', offset: 50, position: 50 });
  });

  it('skips different rows and gaps occupied by another sibling', () => {
    const drag = box(0, 0);
    expect(
      prepareCanvasGapSnap(drag, [box(40, 0), box(80, 30)])({ x: 120, y: 0 }, 2, {}),
    ).toBeUndefined();
    const resolve = prepareCanvasGapSnap(drag, [box(40, 0), box(80, 0), box(125, 0)]);
    expect(resolve({ x: 120, y: 0 }, 2, {})).toBeUndefined();
  });
  it('rejects a new overlap outside the reference row for a taller moving layer', () => {
    const drag = box(40, 60, 40, 60);
    const siblings = [box(140, 60, 40, 40), box(220, 60, 40, 40)];
    const delta = { x: 257, y: 0 };
    expect(prepareCanvasGapSnap(drag, siblings)(delta, 6, {})?.offset).toBe(260);
    const blockers = [...siblings, box(338, 105, 40, 20)];
    expect(prepareCanvasGapSnap(drag, blockers)(delta, 6, {})).toBeUndefined();
  });
});
