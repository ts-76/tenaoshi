import { useEffect, useRef, type PointerEvent } from 'react';
import { maxBoardPosition } from './responsive-boards.js';

type Point = { x: number; y: number };
const clamp = (n: number) => Math.max(0, Math.min(maxBoardPosition, Math.round(n)));

export function BoardMove({
  index,
  point,
  scale,
  disabled,
  commit,
}: {
  index: number;
  point: Point;
  scale: number;
  disabled: boolean;
  commit: (position: Point) => void;
}) {
  const drag = useRef<{
    id: number;
    start: Point;
    group: HTMLElement;
    button: HTMLButtonElement;
  } | null>(null);
  function cancel() {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    current.group.style.removeProperty('translate');
    current.group.removeAttribute('data-moving');
    if (current.button.hasPointerCapture(current.id))
      current.button.releasePointerCapture(current.id);
  }
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape' || !drag.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    }
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    return () => {
      cancel();
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancel);
    };
  }, [scale, disabled, index, point.x, point.y]);
  function update(e: PointerEvent<HTMLButtonElement>, finish = false) {
    const current = drag.current;
    if (!current || current.id !== e.pointerId) return;
    const x = clamp(point.x + (e.clientX - current.start.x) / scale);
    const y = clamp(point.y + (e.clientY - current.start.y) / scale);
    if (finish) {
      cancel();
      if (!disabled && (x !== point.x || y !== point.y)) commit({ x, y });
    } else
      current.group.style.translate = (x - point.x) * scale + 'px ' + (y - point.y) * scale + 'px';
  }
  return (
    <button
      type="button"
      className="board-move"
      disabled={disabled}
      title={'Drag or use arrow keys · X ' + point.x + ' Y ' + point.y}
      aria-label={'Move board ' + (index + 1)}
      onKeyDown={(e) => {
        const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
        const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        if (!dx && !dy) return;
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 10 : 1;
        commit({ x: clamp(point.x + dx * step), y: clamp(point.y + dy * step) });
      }}
      onPointerDown={(e) => {
        const group = e.currentTarget.closest<HTMLElement>('.artboard-group');
        if (!group || !e.isPrimary || e.button !== 0 || drag.current) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        group.dataset.moving = 'true';
        drag.current = {
          id: e.pointerId,
          start: { x: e.clientX, y: e.clientY },
          group,
          button: e.currentTarget,
        };
      }}
      onPointerMove={(e) => update(e)}
      onPointerUp={(e) => update(e, true)}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    >
      ⠿
    </button>
  );
}
