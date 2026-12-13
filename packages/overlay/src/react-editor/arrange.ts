import { moveLayer, parseTranslate } from './canvas-move.js';

export type Arrangement = 'start' | 'center' | 'end' | 'space';
export interface LayerBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  translate: string;
}

export function arrangement(boxes: LayerBox[], axis: 'x' | 'y', mode: Arrangement) {
  const span = axis === 'x' ? 'width' : 'height';
  if (boxes.length < (mode === 'space' ? 3 : 2))
    throw new Error('Select at least three layers for equal spacing.');
  const sorted = [...boxes].sort((a, b) => a[axis] - b[axis]);
  const start = sorted[0][axis];
  const end = Math.max(...sorted.map((box) => box[axis] + box[span]));
  const gap =
    (end - start - sorted.reduce((total, box) => total + box[span], 0)) / (boxes.length - 1);
  if (mode === 'space' && gap < 0)
    throw new Error('Spread the layers apart to leave room for equal gaps.');
  const changes = new Map<string, string>();
  let cursor = start;
  for (const box of sorted) {
    const origin = parseTranslate(box.translate);
    if (
      !origin ||
      ![box.x, box.y, box.height, box.width].every(Number.isFinite) ||
      box.width <= 0 ||
      box.height <= 0
    )
      throw new Error('Select visible layers with pixel translations.');
    const to =
      mode === 'space'
        ? cursor
        : mode === 'start'
          ? start
          : mode === 'center'
            ? (start + end - box[span]) / 2
            : end - box[span];
    cursor += gap + box[span];
    const result = moveLayer(box, origin, { x: 0, y: 0, [axis]: to - box[axis] }, [], 0);
    if (result.changed) changes.set(box.id, result.translate);
  }
  return changes;
}
