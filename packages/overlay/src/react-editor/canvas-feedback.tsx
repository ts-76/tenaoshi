import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CanvasBox, CanvasLanding } from '@tenaoshi/core';
import type { Point } from './canvas-move.js';

export function CanvasIndicators({
  landing,
  alignment,
  scale,
}: {
  landing: CanvasLanding | null;
  alignment: Partial<Point>;
  scale: number;
}) {
  const layerBox = ({ x, y, width, height }: CanvasBox) => ({
    left: x * scale,
    top: y * scale,
    width: width * scale,
    height: height * scale,
  });
  return (
    <>
      {landing && (
        <div
          className="canvas-drop-frame"
          data-insertion={!!landing.insertion}
          style={layerBox(landing.rect)}
          aria-hidden="true"
        />
      )}
      {landing?.insertion && (
        <div
          className="canvas-drop-line"
          data-axis={landing.insertion.axis}
          style={layerBox(landing.insertion.line)}
          aria-hidden="true"
        />
      )}
      {!landing?.insertion && alignment.x !== undefined && (
        <div
          className="tenaoshi-canvas-snap-guide"
          data-axis="x"
          style={{ left: alignment.x * scale }}
        />
      )}
      {!landing?.insertion && alignment.y !== undefined && (
        <div
          className="tenaoshi-canvas-snap-guide"
          data-axis="y"
          style={{ top: alignment.y * scale }}
        />
      )}
    </>
  );
}

export function CanvasSelectionLabel({
  rect,
  scale,
  viewportWidth,
  viewportHeight,
  labelHost,
  offset,
}: {
  rect: CanvasBox;
  scale: number;
  viewportWidth: number;
  viewportHeight: number;
  labelHost: HTMLDivElement | null;
  offset?: Point;
}) {
  const above = rect.y * scale;
  const below = (viewportHeight - rect.y - rect.height) * scale;
  const centerX = (rect.x + rect.width / 2) * scale;
  if (labelHost && offset)
    return (
      <DragDistance
        labelHost={labelHost}
        offset={offset}
        above={above}
        centerX={centerX}
        boardWidth={viewportWidth * scale}
        layerHeight={rect.height * scale}
      />
    );
  const dimensionsPlacement = below >= 32 ? 'below' : above >= 52 ? 'above' : 'inside';
  const dimensions = `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
  return (
    <span
      className="canvas-selection-size"
      data-placement={dimensionsPlacement}
      aria-hidden="true"
      style={{
        transform: `translateX(clamp(${-centerX}px, -50%, calc(${viewportWidth * scale - centerX}px - 100%)))`,
      }}
    >
      {dimensions}
    </span>
  );
}

function DragDistance({
  labelHost,
  offset,
  above,
  centerX,
  boardWidth,
  layerHeight,
}: {
  labelHost: HTMLDivElement;
  offset: Point;
  above: number;
  centerX: number;
  boardWidth: number;
  layerHeight: number;
}) {
  const distanceLabel = useRef<HTMLSpanElement>(null);
  const [labelBounds, setLabelBounds] = useState<{ top: number; bottom: number; height: number }>();
  useLayoutEffect(() => {
    const scene = labelHost?.closest<HTMLElement>('.canvas-scroll');
    const label = distanceLabel.current;
    if (!scene || !label) return;
    const dock = scene.closest('.canvas')?.querySelector('.canvas-dock');
    const measure = () => {
      const view = scene.getBoundingClientRect();
      const board = labelHost.getBoundingClientRect();
      const left = view.left - board.left;
      const top = view.top - board.top;
      const bottom =
        Math.min(view.top + scene.clientHeight, dock?.getBoundingClientRect().top ?? view.bottom) -
        board.top;
      const height = label.offsetHeight;
      setLabelBounds((old) =>
        old?.top === top && old.bottom === bottom && old.height === height
          ? old
          : { top, bottom, height },
      );
      // Leave room for the panel resize handles when the label fits.
      labelHost.style.setProperty(
        '--label-inset',
        `clamp(0px, calc(${scene.clientWidth / 2}px - 50%), 8px)`,
      );
      labelHost.style.setProperty('--scene-left', left + 'px');
      labelHost.style.setProperty('--scene-right', left + scene.clientWidth + 'px');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scene);
    observer.observe(labelHost);
    observer.observe(label);
    if (dock) observer.observe(dock);
    scene.addEventListener('scroll', measure);
    return () => {
      scene.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, [labelHost]);

  // Percentages in translateX refer to the label's own width. Prefer the
  // layer center, then the board center when the label exceeds the board.

  const leftLimit = `min(${-centerX}px, calc(${boardWidth / 2 - centerX}px - 50%))`;
  const preferred = `clamp(${leftLimit}, -50%, calc(${boardWidth - centerX}px - 100%))`;
  // The portal can extend beyond the artboard, but not the visible canvas.
  const layerBottom = above + layerHeight;
  const labelTop =
    labelBounds &&
    Math.max(
      labelBounds.top,
      Math.min(
        labelBounds.bottom - labelBounds.height,
        layerBottom + 9 + labelBounds.height <= labelBounds.bottom
          ? layerBottom + 9
          : above - 32 - labelBounds.height,
      ),
    );
  return createPortal(
    <span
      ref={distanceLabel}
      className="canvas-selection-size"
      style={{
        left: centerX,
        top: labelTop,
        transform: `translateX(clamp(calc(var(--scene-left) + var(--label-inset) - ${centerX}px), ${preferred}, calc(var(--scene-right) - var(--label-inset) - ${centerX}px - 100%)))`,
      }}
    >
      {`ΔX ${Number(offset.x.toFixed(2))} px · ΔY ${Number(offset.y.toFixed(2))} px`}
    </span>,
    labelHost,
  );
}
