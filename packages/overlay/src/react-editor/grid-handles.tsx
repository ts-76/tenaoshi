import { useMessages } from './language.js';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { gridDelta, type GridHandle } from './grid-drag.js';

type Drag = { id: number; handle: GridHandle; start: number; button: HTMLButtonElement };

export function GridHandles({
  handles,
  scale,
  review,
}: {
  handles: GridHandle[];
  scale: number;
  review: (handle: GridHandle, value: string) => void;
}) {
  const t = useMessages();
  const caption = (handle: GridHandle) =>
    handle.field.toLowerCase().endsWith('gap')
      ? t(handle.label)
      : t(handle.axis === 'x' ? 'Column {0}' : 'Row {0}', handle.index + 1);
  const drag = useRef<Drag | null>(null);
  const [guide, setGuide] = useState<{ handle: GridHandle; size: number; delta: number }>();
  function cancel() {
    const active = drag.current;
    drag.current = null;
    if (active?.button.hasPointerCapture(active.id)) active.button.releasePointerCapture(active.id);
    setGuide(undefined);
  }
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !drag.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    }
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancel);
    };
  }, []);
  function move(event: PointerEvent<HTMLButtonElement>, finish = false) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const { handle, start } = active;
    const distance = (handle.axis === 'x' ? event.clientX : event.clientY) - start;
    const change = gridDelta(handle, distance, scale);
    if (!finish) {
      setGuide({ handle, ...change });
      return;
    }
    cancel();
    if (
      change.delta &&
      handles.some((item) => item.label === handle.label && item.identity === handle.identity)
    )
      review(handle, change.value);
  }
  return (
    <>
      {handles.map((handle) => {
        const x = handle.axis === 'x';
        const gap = handle.field.toLowerCase().endsWith('gap');
        const cross = gap ? '72%' : '34%';
        const offset = handle.position * scale;
        return (
          <button
            type="button"
            key={handle.label}
            className="grid-grip"
            data-axis={handle.axis}
            data-gap={gap}
            aria-label={t('Adjust {0}', caption(handle))}
            title={caption(handle) + ' · ' + handle.value.split(/\s+/)[handle.index]}
            style={x ? { left: offset, top: cross } : { top: offset, left: cross }}
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0 || drag.current) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = {
                id: event.pointerId,
                handle,
                start: x ? event.clientX : event.clientY,
                button: event.currentTarget,
              };
              move(event);
            }}
            onPointerMove={(event) => move(event)}
            onPointerUp={(event) => move(event, true)}
            onLostPointerCapture={cancel}
            onPointerCancel={cancel}
            onClick={(event) => {
              if (event.detail === 0) review(handle, handle.value);
            }}
          />
        );
      })}
      {guide && (
        <div
          className="grid-guide"
          data-axis={guide.handle.axis}
          style={{
            [guide.handle.axis === 'x' ? 'left' : 'top']:
              (guide.handle.position + guide.delta) * scale,
          }}
        >
          <output>
            {caption(guide.handle)} · {guide.size}px
          </output>
        </div>
      )}
    </>
  );
}
