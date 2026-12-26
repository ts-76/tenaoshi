import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { CanvasAbsoluteBasis, CanvasBox, CanvasLanding, WorkbenchDrag } from '@tenaoshi/core';
import {
  absoluteMoveStyles,
  moveLayer,
  parseTranslate,
  type CanvasGuide,
  type MoveMode,
  type Point,
} from './canvas-move.js';
import type { EditorSession } from './session.js';
import {
  canEditCanvasSelection,
  canInsert,
  type InsertTool,
  type LayerMove,
  type Selection,
  type StyleProperty,
} from './editor-model.js';
import { chooseCanvasLanding, layerMoveTargets } from './layer-reorder.js';
import { sizeStyles } from './sizing.js';
import { ContextMenu } from './context-menu.js';
import type { StyleScope } from './inspector-source.js';
import { prepareCanvasGapSnap } from './canvas-gap-snap.js';
import { CanvasGrid } from './canvas-grid.js';
import './canvas-editing.css';

const handles = [
  { side: 'top-left', x: -1, y: -1 },
  { side: 'top', x: 0, y: -1 },
  { side: 'top-right', x: 1, y: -1 },
  { side: 'right', x: 1, y: 0 },
  { side: 'bottom-right', x: 1, y: 1 },
  { side: 'bottom', x: 0, y: 1 },
  { side: 'bottom-left', x: -1, y: 1 },
  { side: 'left', x: -1, y: 0 },
];
const noGuides: readonly CanvasGuide[] = [];

type Handle = (typeof handles)[number];
type Styles = Partial<Record<StyleProperty, string>>;
type Gesture = { direction: Handle } | { rect: NonNullable<Selection['rect']>; translate: Point };

type DragPoint = Pick<WorkbenchDrag, 'pointerId' | 'clientX' | 'clientY' | 'altKey'>;

interface Drag {
  target: Selection;
  gesture: Gesture;
  handle?: HTMLButtonElement;
  isShift?: boolean;
  pointerId: number;
  x: number;
  y: number;
  scale: number;
  mode: MoveMode;
  styleScope: StyleScope;
  frame?: number;
  gapSnap?: ReturnType<typeof prepareCanvasGapSnap>;
  snapViewport?: { scroll: Point; documentId?: string; request: AbortController };
  preview?: { styles: Styles; alignment: Partial<Point>; offset?: Point };
  previewed?: boolean;
  layerMove?: LayerMove | null;
  point?: Point;
  checkingLanding?: boolean;
}

function resizeStyles(
  target: Selection,
  direction: Handle,
  x: number,
  y: number,
  draft = false,
): Styles {
  const styles: Styles = {};
  const deltas = { width: x * direction.x, height: y * direction.y };
  for (const axis of ['width', 'height'] as const) {
    const delta = deltas[axis];
    if ((!draft && Math.abs(delta) < 0.5) || (axis === 'width' ? !direction.x : !direction.y))
      continue;
    const computed = target.styles[axis];
    const start = computed?.endsWith('px') ? parseFloat(computed) : target.size[axis];
    const size = Math.max(1, Math.round(start + delta));
    if (!draft && size === Math.round(start)) continue;
    Object.assign(
      styles,
      sizeStyles(target.sizing, axis, 'fixed', size + 'px', target.styles.display),
    );
  }
  return styles;
}

const arrowOffsets = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
} as const;

function InsertCanvas({
  editor,
  tool,
  scale,
  moveMode,
}: {
  editor: EditorSession;
  tool: InsertTool;
  scale: number;
  moveMode: MoveMode;
}) {
  const gesture = useRef<{ id: number; start: Point } | null>(null);
  const [box, setBox] = useState<CanvasBox | null>(null);

  function bounds(start: Point, end: Point) {
    return {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(start.x - end.x),
      height: Math.abs(start.y - end.y),
    };
  }

  function cancel() {
    if (gesture.current) editor.previewCanvasParent();
    gesture.current = null;
    setBox(null);
  }

  return (
    <div
      className="tenaoshi-canvas-insert"
      aria-label={`Place ${tool} on canvas`}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || gesture.current) return;
        const start = editor.canvasPoint(event.clientX, event.clientY, scale);
        if (!start) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        gesture.current = { id: event.pointerId, start };
        editor.previewCanvasParent(start);
      }}
      onPointerMove={(event) => {
        const active = gesture.current;
        if (active?.id !== event.pointerId) return;
        const end = editor.canvasPoint(event.clientX, event.clientY, scale);
        if (end) setBox(bounds(active.start, end));
      }}
      onPointerUp={(event) => {
        const active = gesture.current;
        if (active?.id !== event.pointerId) return;
        const end = editor.canvasPoint(event.clientX, event.clientY, scale);
        if (!end) return cancel();
        gesture.current = null;
        setBox(null);
        const draw = Math.hypot(end.x - active.start.x, end.y - active.start.y) * scale >= 4;
        void editor.insertOnCanvas(tool, active.start, end, draw, moveMode === 'absolute');
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onContextMenu={(event) => event.preventDefault()}
    >
      {box && (
        <div
          className="tenaoshi-canvas-insert-box"
          style={{
            left: box.x * scale,
            top: box.y * scale,
            width: box.width * scale,
            height: box.height * scale,
          }}
        />
      )}
    </div>
  );
}

function movesInRule(scope: StyleScope) {
  return !!scope.destination && (scope.preferred !== 'auto' || !!scope.destination.rule.media);
}

export function CanvasEditing({
  labelHost,
  editor,
  snapshot,
  scale,
  viewportWidth,
  viewportHeight,
  moveMode,
  styleScope,
  guides = noGuides,
}: {
  editor: EditorSession;
  snapshot: ReturnType<EditorSession['getSnapshot']>;
  scale: number;
  viewportWidth: number;
  viewportHeight: number;
  moveMode: MoveMode;
  styleScope: StyleScope;
  guides?: readonly CanvasGuide[];
  labelHost: HTMLDivElement | null;
}) {
  const { selection } = snapshot;
  const current = useRef<Drag | null>(null);
  const liveScope = useRef(styleScope);
  const settling = useRef(false);
  const targets = useMemo(() => layerMoveTargets(snapshot.layers), [snapshot.layers]);
  const [landing, setLanding] = useState<CanvasLanding | null>(null);
  const [offset, setOffset] = useState<Point>();
  const [alignment, setAlignment] = useState<Partial<Point>>({});
  const distanceLabel = useRef<HTMLSpanElement>(null);
  const [labelBounds, setLabelBounds] = useState<{ top: number; bottom: number; height: number }>();
  const showDistance = !!offset && !landing?.insertion && !snapshot.previewScrolling;
  useLayoutEffect(() => {
    const scene = labelHost?.closest<HTMLElement>('.canvas-scroll');
    const label = distanceLabel.current;
    if (!showDistance || !labelHost || !scene || !label) return;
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
  }, [labelHost, showDistance]);

  const canEdit =
    !snapshot.insertTool &&
    !styleScope.state &&
    styleScope.canvasReady &&
    styleScope.ready &&
    styleScope.width === viewportWidth &&
    canEditCanvasSelection(snapshot, selection);
  const rect = selection?.rect;
  const hasHandles =
    !snapshot.selectionLocked && snapshot.sourceReady && selection?.sharedInstances === 1;
  const translate = parseTranslate(selection?.styles.translate);
  const movement =
    hasHandles &&
    rect &&
    rect.width > 0 &&
    rect.height > 0 &&
    translate &&
    CSS.supports('translate', '1px 1px')
      ? { rect, translate }
      : null;
  const dragTarget = canEdit && movement ? selection.instanceId : null;

  useLayoutEffect(() => {
    liveScope.current = styleScope;
  }, [styleScope]);

  useEffect(() => {
    editor.setCanvasDragTarget(dragTarget, scale);
    return () => editor.setCanvasDragTarget(null, 0);
  }, [editor, dragTarget, scale]);

  const reset = useCallback(
    (cancelPreview = true) => {
      const resize = current.current;
      if (!resize) return;
      current.current = null;
      resize.snapViewport?.request.abort();
      if (resize.frame !== undefined) cancelAnimationFrame(resize.frame);
      if (resize.handle?.hasPointerCapture(resize.pointerId))
        resize.handle.releasePointerCapture(resize.pointerId);
      if (cancelPreview && !resize.handle) editor.cancelCanvasDrag(resize.pointerId);
      if (resize.previewed) editor.setCanvasStylePreview(resize.target);
      setLanding(null);
      setOffset(undefined);
      setAlignment((previous) =>
        previous.x === undefined && previous.y === undefined ? previous : {},
      );
    },
    [editor],
  );

  useEffect(() => {
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape' || !current.current) return;
      event.preventDefault();
      reset();
    }
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('keydown', escape, true);
      reset();
    };
  }, [reset]);

  useEffect(() => {
    const resize = current.current;
    if (
      resize &&
      (!canEdit ||
        resize.styleScope !== styleScope ||
        resize.scale !== scale ||
        resize.mode !== moveMode ||
        resize.target.instanceId !== selection.instanceId ||
        resize.target.source !== selection.source)
    )
      reset();
  }, [canEdit, reset, scale, moveMode, selection, styleScope]);

  async function save(target: Selection, styles: Styles, scope: StyleScope) {
    if (
      !Object.keys(styles).length ||
      liveScope.current !== scope ||
      !canEditCanvasSelection(editor.getSnapshot(), target)
    )
      return;
    editor.reportActionError(null);
    try {
      await editor.writeDestinationStyles(
        target,
        {
          ...scope,
          rules: scope.destinations,
          cssHas(destination, property) {
            return editor.cssHas(destination, property);
          },
        },
        styles,
      );
    } catch (error) {
      editor.reportActionError(
        (error instanceof Error ? error.message : 'Tenaoshi could not update the layer.').replace(
          /^[A-Z_]+: /,
          '',
        ),
      );
    }
  }

  function prepareDragSnap(drag: Drag) {
    if ('direction' in drag.gesture) return;
    const { rect } = drag.gesture;
    const { previewScroll, previewDocumentId, previewScrolling } = editor.getSnapshot();
    if (previewScrolling) return;
    const request = new AbortController();
    drag.snapViewport = { scroll: previewScroll, documentId: previewDocumentId, request };
    void editor.measureCanvasSnapSiblings(drag.target.instanceId, request.signal).then(
      (boxes) => {
        if (current.current === drag && drag.snapViewport && boxes.length >= 2)
          drag.gapSnap = prepareCanvasGapSnap(rect, boxes);
      },
      () => {
        // A missing measurement still allows ordinary movement and ruler snapping.
      },
    );
  }

  function begin(event: PointerEvent<HTMLButtonElement>, gesture: Gesture) {
    if (current.current || settling.current || !canEdit || !event.isPrimary || event.button !== 0)
      return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    current.current = {
      target: selection,
      gesture,
      handle: event.currentTarget,
      isShift: event.shiftKey,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      scale,
      mode: moveMode,
      styleScope,
    };
    prepareDragSnap(current.current);
  }

  function editAt(
    drag: Drag,
    event: DragPoint,
    draft = false,
  ): {
    styles: Styles;
    alignment: Partial<Point>;
    offset?: Point;
    destination?: Point;
  } {
    const inputScale = drag.handle ? drag.scale : 1;
    const x = (event.clientX - drag.x) / inputScale;
    const y = (event.clientY - drag.y) / inputScale;
    if ('direction' in drag.gesture) {
      return {
        styles: resizeStyles(drag.target, drag.gesture.direction, x, y, draft),
        alignment: {},
      };
    }
    if (!drag.preview && Math.hypot(x, y) * drag.scale < 4) return { styles: {}, alignment: {} };
    if (!x && !y && !draft) return { styles: {}, alignment: {} };
    const { rect, translate: origin } = drag.gesture;
    const { previewScroll, previewDocumentId, previewScrolling } = editor.getSnapshot();
    const viewport = drag.snapViewport;
    if (
      viewport &&
      (viewport.documentId !== previewDocumentId ||
        viewport.scroll.x !== previewScroll.x ||
        viewport.scroll.y !== previewScroll.y ||
        previewScrolling)
    ) {
      viewport.request.abort();
      drag.snapViewport = undefined;
      drag.gapSnap = undefined;
    }
    const snapping = !event.altKey && !!(x || y);
    const movement = moveLayer(
      rect,
      origin,
      { x, y },
      snapping ? guides : noGuides,
      6 / drag.scale,
      snapping ? drag.gapSnap : undefined,
    );
    return {
      styles: movement.changed || draft ? { translate: movement.translate } : {},
      alignment: movement.alignment,
      offset: movement.offset,
      destination: { x: rect.x + movement.offset.x, y: rect.y + movement.offset.y },
    };
  }

  function dragPoint(drag: Drag, event: DragPoint): Point | undefined {
    return drag.handle
      ? editor.canvasPoint(event.clientX, event.clientY, drag.scale)
      : { x: event.clientX, y: event.clientY };
  }

  async function inspectLanding(drag: Drag) {
    if (!drag.point || drag.checkingLanding) return;
    const point = drag.point;
    drag.checkingLanding = true;
    const result = await editor.canvasPlacement(drag.target.instanceId, point);
    drag.checkingLanding = false;
    if (current.current !== drag) return;
    const next = chooseCanvasLanding(targets, drag.target.instanceId, result?.candidates ?? []);
    setLanding(next && drag.mode === 'absolute' ? { ...next, insertion: undefined } : next);
    if (point !== drag.point) void inspectLanding(drag);
  }

  function move(event: DragPoint) {
    const resize = current.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    if (!resize.preview && !Object.keys(editAt(resize, event).styles).length) return;
    resize.preview = editAt(resize, event, true);
    if (!('direction' in resize.gesture) && !movesInRule(resize.styleScope)) {
      if (resize.mode === 'auto' && resize.layerMove === undefined)
        resize.layerMove = editor.prepareLayerMove(resize.target.instanceId);
      resize.point = dragPoint(resize, event);
    }
    resize.frame ??= requestAnimationFrame(() => {
      resize.frame = undefined;
      if (!resize.preview) return;
      resize.previewed = true;
      editor.setCanvasStylePreview(
        resize.target,
        resize.preview.styles,
        resize.styleScope.previewRules(resize.preview.styles, resize.target.inlineStyle),
      );
      void inspectLanding(resize);
      setOffset(resize.preview.offset);
      const next = resize.preview.alignment;
      setAlignment((previous) =>
        previous.x === next.x && previous.y === next.y ? previous : next,
      );
    });
  }

  async function saveAbsolute(
    target: Selection,
    basis: CanvasAbsoluteBasis | undefined,
    desired: Point,
    scope: StyleScope,
  ) {
    const placement = basis && absoluteMoveStyles(basis, desired);
    if (!placement)
      throw new Error('Tenaoshi could not determine the absolute position for this layer.');
    await save(target, placement, scope);
  }

  async function finish(event: DragPoint) {
    const drag = current.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const { styles, destination: desired } = editAt(drag, event);
    const currentPoint = dragPoint(drag, event);
    const point = 'direction' in drag.gesture || !drag.preview ? undefined : currentPoint;
    reset(false);
    if (drag.handle && !drag.preview && !Object.keys(styles).length && currentPoint) {
      editor.selectCanvasPoint(currentPoint, !!drag.isShift);
      return;
    }
    if (!point || (movesInRule(drag.styleScope) && drag.mode === 'auto')) {
      await save(drag.target, styles, drag.styleScope);
      return;
    }

    settling.current = true;
    try {
      const absolute = drag.mode === 'absolute';
      const result = await editor.canvasPlacement(drag.target.instanceId, point, absolute);
      const live = editor.getSnapshot();
      if (liveScope.current !== drag.styleScope || !canEditCanvasSelection(live, drag.target))
        return;
      if (!result) throw new Error('The preview could not resolve this drop. Try again.');
      if (absolute) {
        if (!desired) return;
        await saveAbsolute(drag.target, result.absolute, desired, drag.styleScope);
        return;
      }
      const destination = chooseCanvasLanding(targets, drag.target.instanceId, result.candidates);
      const insertion = destination?.insertion;
      if (insertion && destination) {
        if (live.stagedMode) throw new Error('Switch to Instant to change the layer order.');
        if (!drag.layerMove)
          throw new Error('The source changed. Select the layer and drag it again.');
        const flow = {
          position: ['absolute', 'fixed'].includes(drag.target.styles.position ?? ''),
          translate: !!drag.target.styles.translate && drag.target.styles.translate !== 'none',
        };
        await editor.reorderLayer(drag.layerMove, insertion.id, insertion.position, flow);
      } else {
        if (destination?.layout === 'flex')
          throw new Error('This layout does not have a source-backed insertion point.');
        await save(drag.target, styles, drag.styleScope);
      }
    } catch (error) {
      editor.reportActionError(
        error instanceof Error ? error.message : 'Tenaoshi could not place the layer.',
      );
    } finally {
      settling.current = false;
    }
  }

  const receiveCanvasDrag = useEffectEvent((event: WorkbenchDrag) => {
    const active = current.current;
    if (event.phase === 'start') {
      if (
        active ||
        settling.current ||
        !canEdit ||
        !movement ||
        selection.instanceId !== event.instanceId
      )
        return;
      current.current = {
        target: selection,
        gesture: movement,
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        scale,
        mode: moveMode,
        styleScope,
      };
      prepareDragSnap(current.current);
    } else if (
      active &&
      !active.handle &&
      active.pointerId === event.pointerId &&
      active.target.instanceId === event.instanceId
    ) {
      if (event.phase === 'move') move(event);
      else if (event.phase === 'end') void finish(event);
      else reset(false);
    }
  });

  useEffect(() => editor.subscribeCanvasDrag(receiveCanvasDrag), [editor]);

  async function nudge(event: KeyboardEvent<HTMLButtonElement>, gesture: Gesture) {
    if (current.current || settling.current || !canEdit || !Object.hasOwn(arrowOffsets, event.key))
      return;
    const offset = arrowOffsets[event.key as keyof typeof arrowOffsets];
    const step = event.shiftKey ? 10 : 1;
    const delta = { x: offset.x * step, y: offset.y * step };
    if (!('direction' in gesture) && moveMode === 'absolute') {
      event.preventDefault();
      settling.current = true;
      const desired = { x: gesture.rect.x + delta.x, y: gesture.rect.y + delta.y };
      try {
        const result = await editor.canvasPlacement(selection.instanceId, desired, true);
        await saveAbsolute(selection, result?.absolute, desired, styleScope);
      } catch (error) {
        editor.reportActionError(
          error instanceof Error ? error.message : 'Tenaoshi could not place the layer.',
        );
      } finally {
        settling.current = false;
      }
      return;
    }
    const styles =
      'direction' in gesture
        ? resizeStyles(selection, gesture.direction, delta.x, delta.y)
        : { translate: moveLayer(gesture.rect, gesture.translate, delta, noGuides, 0).translate };
    if (!Object.keys(styles).length) return;
    event.preventDefault();
    void save(selection, styles, styleScope);
  }

  const menu = <ContextMenu editor={editor} snapshot={snapshot} />;
  if (snapshot.insertTool)
    return (
      canInsert(snapshot) && (
        <InsertCanvas
          key={`${snapshot.insertTool}:${scale}:${moveMode}`}
          editor={editor}
          tool={snapshot.insertTool}
          scale={scale}
          moveMode={moveMode}
        />
      )
    );
  if (
    !rect ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    snapshot.interacting ||
    snapshot.selectedIds.length !== 1
  )
    return menu;
  const above = rect.y * scale;
  const below = (viewportHeight - rect.y - rect.height) * scale;
  const centerX = (rect.x + rect.width / 2) * scale;
  // Percentages in translateX refer to the label's own width. Prefer the
  // layer center, then the board center when the label exceeds the board.
  const boardWidth = viewportWidth * scale;
  const leftLimit = `min(${-centerX}px, calc(${boardWidth / 2 - centerX}px - 50%))`;
  const preferred = `clamp(${leftLimit}, -50%, calc(${boardWidth - centerX}px - 100%))`;
  // The portal can extend beyond the artboard, but not the visible canvas.
  const layerBottom = above + rect.height * scale;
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
  const dimensionsPlacement = below >= 32 ? 'below' : above >= 52 ? 'above' : 'inside';
  const dimensions = `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
  const gestureHandlers = (gesture: Gesture) => ({
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => begin(event, gesture),
    onPointerMove: move,
    onPointerUp: finish,
    onPointerCancel: () => reset(),
    onLostPointerCapture: () => reset(),
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void nudge(event, gesture),
  });

  const layerBox = ({ x, y, width, height }: CanvasBox) => ({
    left: x * scale,
    top: y * scale,
    width: width * scale,
    height: height * scale,
  });
  return (
    <>
      {menu}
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
      <div
        className="tenaoshi-canvas-resize"
        data-scrolling={snapshot.previewScrolling}
        onContextMenu={(event) => {
          event.preventDefault();
          const screen = { x: event.clientX, y: event.clientY };
          // Handles and the move border reach past the layer, over its neighbours.
          const point = editor.canvasPoint(event.clientX, event.clientY, scale);
          const outside =
            point &&
            (point.x < rect.x ||
              point.y < rect.y ||
              point.x > rect.x + rect.width ||
              point.y > rect.y + rect.height);
          if (point && outside) editor.openContextMenuAt(screen, point);
          else editor.openContextMenu(screen);
        }}
        style={{
          left: rect.x * scale,
          top: rect.y * scale,
          width: rect.width * scale,
          height: rect.height * scale,
        }}
      >
        {showDistance && offset && labelHost ? (
          createPortal(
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
          )
        ) : (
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
        )}
        {movement && (
          <button
            type="button"
            className="tenaoshi-canvas-move-border"
            aria-label="Move layer"
            title="Drag to move layer"
            aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
            disabled={!canEdit}
            {...gestureHandlers(movement)}
          />
        )}
        {hasHandles &&
          selection.styles.display?.includes('grid') &&
          !snapshot.stagedMode &&
          !/(?:^|;)\s*(?:grid(?:-[\w-]+)?|(?:row-|column-)?gap|all)\s*:/i.test(
            selection.inlineStyle ?? '',
          ) && (
            <CanvasGrid
              scale={scale}
              key={JSON.stringify([selection.instanceId, styleScope.request, styleScope.preferred])}
              editor={editor}
              selection={selection}
              scope={styleScope}
              enabled={canEdit}
            />
          )}
        {hasHandles &&
          handles.map((direction) => (
            <button
              key={direction.side}
              className="tenaoshi-canvas-resize-handle"
              type="button"
              data-resize-side={direction.side}
              aria-label={`Resize from the ${direction.side} edge`}
              disabled={!canEdit}
              {...gestureHandlers({ direction })}
            />
          ))}
      </div>
    </>
  );
}
