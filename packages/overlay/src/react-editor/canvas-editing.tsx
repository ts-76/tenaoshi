import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { CanvasIndicators, CanvasSelectionLabel } from './canvas-feedback.js';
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

function editAt(
  editor: EditorSession,
  guides: readonly CanvasGuide[],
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

interface DragFeedback {
  landing: CanvasLanding | null;
  offset?: Point;
  alignment: Partial<Point>;
}

const idleFeedback: DragFeedback = { landing: null, alignment: {} };

// Placement replies and animation frames arrive independently. Each updates
// only its own indicators, while cancellation clears the entire gesture.
function updateFeedback(
  previous: DragFeedback,
  action:
    | { type: 'reset' }
    | { type: 'landing'; landing: CanvasLanding | null }
    | { type: 'move'; offset?: Point; alignment: Partial<Point> },
): DragFeedback {
  if (action.type === 'reset') return idleFeedback;
  if (action.type === 'landing')
    return previous.landing === action.landing
      ? previous
      : { ...previous, landing: action.landing };
  const { offset, alignment } = action;
  if (
    previous.offset?.x === offset?.x &&
    previous.offset?.y === offset?.y &&
    previous.alignment.x === alignment.x &&
    previous.alignment.y === alignment.y
  )
    return previous;
  return { landing: previous.landing, offset, alignment };
}

function useCanvasDrag(
  editor: EditorSession,
  canEdit: boolean,
  selection: Selection | null,
  styleScope: StyleScope,
  scale: number,
  moveMode: MoveMode,
) {
  const current = useRef<Drag | null>(null);
  const [feedback, dispatch] = useReducer(updateFeedback, idleFeedback);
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
      dispatch({ type: 'reset' });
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

  // Remove an invalid drag before painting the next selection or viewport.
  useLayoutEffect(() => {
    const resize = current.current;
    if (
      resize &&
      (!canEdit ||
        !selection ||
        resize.styleScope !== styleScope ||
        resize.scale !== scale ||
        resize.mode !== moveMode ||
        resize.target.instanceId !== selection.instanceId ||
        resize.target.source !== selection.source)
    )
      reset();
  }, [canEdit, reset, scale, moveMode, selection, styleScope]);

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

  return { current, reset, feedback, dispatch, prepareDragSnap };
}

interface CanvasEditingProps {
  editor: EditorSession;
  snapshot: ReturnType<EditorSession['getSnapshot']>;
  scale: number;
  viewportWidth: number;
  viewportHeight: number;
  moveMode: MoveMode;
  styleScope: StyleScope;
  guides?: readonly CanvasGuide[];
  labelHost: HTMLDivElement | null;
}

function moveGesture(selection: Selection) {
  const { rect } = selection;
  if (!rect || !(rect.width > 0 && rect.height > 0)) return null;
  const translate = parseTranslate(selection.styles.translate);
  return translate && CSS.supports('translate', '1px 1px') ? { rect, translate } : null;
}

function supportsGridHandles(selection: Selection) {
  return (
    selection.styles.display?.includes('grid') &&
    !/(?:^|;)\s*(?:grid(?:-[\w-]+)?|(?:row-|column-)?gap|all)\s*:/i.test(
      selection.inlineStyle ?? '',
    )
  );
}

function useCanvasControls({
  editor,
  snapshot,
  scale,
  viewportWidth,
  moveMode,
  styleScope,
  guides = noGuides,
}: CanvasEditingProps) {
  const { selection } = snapshot;
  const liveScope = useRef(styleScope);
  const settling = useRef(false);
  const targets = useMemo(() => layerMoveTargets(snapshot.layers), [snapshot.layers]);
  const canEdit =
    !snapshot.insertTool &&
    !styleScope.state &&
    styleScope.canvasReady &&
    styleScope.ready &&
    styleScope.width === viewportWidth &&
    canEditCanvasSelection(snapshot, selection);
  const hasHandles =
    !snapshot.selectionLocked && snapshot.sourceReady && selection?.sharedInstances === 1;
  const movement = hasHandles ? moveGesture(selection) : null;
  const dragTarget = canEdit && movement ? selection.instanceId : null;

  useLayoutEffect(() => {
    liveScope.current = styleScope;
  }, [styleScope]);

  useEffect(() => {
    editor.setCanvasDragTarget(dragTarget, scale);
    return () => editor.setCanvasDragTarget(null, 0);
  }, [editor, dragTarget, scale]);

  const { current, reset, dispatch, prepareDragSnap, feedback } = useCanvasDrag(
    editor,
    canEdit,
    selection,
    styleScope,
    scale,
    moveMode,
  );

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
    dispatch({
      type: 'landing',
      landing: next && drag.mode === 'absolute' ? { ...next, insertion: undefined } : next,
    });
    if (point !== drag.point) void inspectLanding(drag);
  }

  function move(event: DragPoint) {
    const resize = current.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    if (!resize.preview && !Object.keys(editAt(editor, guides, resize, event).styles).length)
      return;
    resize.preview = editAt(editor, guides, resize, event, true);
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
      dispatch({
        type: 'move',
        offset: resize.preview.offset,
        alignment: resize.preview.alignment,
      });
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
    const { styles, destination: desired } = editAt(editor, guides, drag, event);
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

  const gestureHandlers = (gesture: Gesture) => ({
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => begin(event, gesture),
    onPointerMove: move,
    onPointerUp: finish,
    onPointerCancel: () => reset(),
    onLostPointerCapture: () => reset(),
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void nudge(event, gesture),
  });

  return { canEdit, hasHandles, movement, feedback, gestureHandlers };
}

export function CanvasEditing(props: CanvasEditingProps) {
  const {
    editor,
    snapshot,
    scale,
    viewportWidth,
    viewportHeight,
    moveMode,
    styleScope,
    labelHost,
  } = props;
  const { selection } = snapshot;
  const rect = selection?.rect;
  const {
    canEdit,
    hasHandles,
    movement,
    feedback: { landing, alignment, offset },
    gestureHandlers,
  } = useCanvasControls(props);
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
  return (
    <>
      {menu}
      <CanvasIndicators landing={landing} alignment={alignment} scale={scale} />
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
        <CanvasSelectionLabel
          rect={rect}
          scale={scale}
          viewportWidth={viewportWidth}
          viewportHeight={viewportHeight}
          labelHost={labelHost}
          offset={landing?.insertion || snapshot.previewScrolling ? undefined : offset}
        />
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
        {hasHandles && !snapshot.stagedMode && supportsGridHandles(selection) && (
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
