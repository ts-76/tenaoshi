import type { CanvasBox } from '@tenaoshi/core';
import type { Point } from './canvas-move.js';

type Axis = keyof Point;

interface Span {
  start: number;
  end: number;
  low: number;
  high: number;
}

interface GapCandidate {
  position: number;
  low: number;
  high: number;
}

const maxGap = 500;

function project(box: CanvasBox, axis: Axis): Span {
  return axis === 'x'
    ? { start: box.x, end: box.x + box.width, low: box.y, high: box.y + box.height }
    : { start: box.y, end: box.y + box.height, low: box.x, high: box.x + box.width };
}

function prepareAxis(spans: Span[], size: number) {
  const candidates: GapCandidate[] = [];
  spans.sort((a, b) => a.start - b.start);
  for (const first of spans) {
    for (const second of spans) {
      const gap = second.start - first.end;
      if (gap > size + 2 * maxGap) break;
      const low = Math.max(first.low, second.low);
      const high = Math.min(first.high, second.high);
      if (gap <= 0 || low >= high) continue;

      const clear = (start: number, end: number) =>
        !spans.some(
          (span) =>
            span !== first &&
            span !== second &&
            span.start < end &&
            span.end > start &&
            span.low < high &&
            span.high > low,
        );

      if (!clear(first.end, second.start)) continue;
      const middleGap = (gap - size) / 2;
      if (middleGap > 0 && middleGap < maxGap)
        candidates.push({ position: first.end + middleGap, low, high });
      if (gap >= maxGap) continue;
      const before = first.start - gap - size;
      const after = second.end + gap;
      if (clear(before, first.start)) candidates.push({ position: before, low, high });
      if (clear(second.end, after + size)) candidates.push({ position: after, low, high });
    }
  }
  return candidates
    .sort((a, b) => a.position - b.position)
    .map((candidate) => ({
      ...candidate,
      blockers: spans.filter(
        (span) => span.start < candidate.position + size && span.end > candidate.position,
      ),
    }));
}

export function prepareCanvasGapSnap(rect: CanvasBox, boxes: readonly CanvasBox[]) {
  const visible = boxes.filter(
    ({ x, y, width, height }) =>
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      width > 0 &&
      height > 0 &&
      Number.isFinite(width) &&
      Number.isFinite(height),
  );
  const axes = {
    x: {
      span: project(rect, 'x'),
      candidates: prepareAxis(
        visible.map((box) => project(box, 'x')),
        rect.width,
      ),
    },
    y: {
      span: project(rect, 'y'),
      candidates: prepareAxis(
        visible.map((box) => project(box, 'y')),
        rect.height,
      ),
    },
  };

  return (delta: Point, tolerance: number, guides: Partial<Point>) => {
    let best: { axis: Axis; offset: number; position: number } | undefined;
    let distance = tolerance;
    for (const axis of ['x', 'y'] as const) {
      if (guides[axis] !== undefined) continue;
      const cross = axis === 'x' ? 'y' : 'x';
      const { span, candidates } = axes[axis];
      const position = span.start + delta[axis];
      const low = span.low + delta[cross];
      const high = span.high + delta[cross];
      let start = 0;
      let end = candidates.length;
      while (start < end) {
        const middle = (start + end) >>> 1;
        if (candidates[middle].position < position - distance) start = middle + 1;
        else end = middle;
      }
      for (let index = start; index < candidates.length; index++) {
        const candidate = candidates[index];
        if (candidate.position > position + distance) break;
        const correction = Math.abs(candidate.position - position);
        if (correction > distance || candidate.low >= high || candidate.high <= low) continue;
        if (best && correction === distance) continue;
        const size = span.end - span.start;
        if (
          candidate.blockers.some(
            (blocker) =>
              blocker.low < high &&
              blocker.high > low &&
              (blocker.start >= position + size || blocker.end <= position),
          )
        )
          continue;
        distance = correction;
        best = { axis, offset: candidate.position - span.start, position: candidate.position };
      }
    }
    return best;
  };
}
