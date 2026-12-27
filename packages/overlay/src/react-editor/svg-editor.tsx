import { useMessages, detailError } from './language.js';
import { coordinate, openPath } from './svg-coordinates.js';
import {
  starVertices,
  polygonVertices,
  svgGeometry,
  svgTools,
  type SvgDraft,
  type SvgPoint,
  type SvgTool,
} from '@tenaoshi/core';
import { useRef, useState, createElement } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { canInsert, type EditorSnapshot, type Selection } from './editor-model.js';
import type { EditorSession } from './session.js';
import './svg-editor.css';

const labels = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  circle: 'Circle',
  line: 'Line',
  path: 'Pen',
  polygon: 'Polygon',
};
function existing({ tag, svg }: Selection): SvgDraft | undefined {
  if (!svg || !svgTools.includes(tag as SvgTool)) return;
  const a = svg.attrs;
  const n = (key: string) => Number(a[key] ?? 0);
  const point = (x: number, y: number) => ({ x, y });
  let points: SvgPoint[];
  if (tag === 'path' || tag === 'polygon') {
    const parsed = tag === 'polygon' ? polygonVertices(a.points ?? '') : openPath(a.d ?? '');
    if (!parsed) return;
    points = parsed;
  } else if (tag === 'rect')
    points = [point(n('x'), n('y')), point(n('x') + n('width'), n('y') + n('height'))];
  else if (tag === 'line') points = [point(n('x1'), n('y1')), point(n('x2'), n('y2'))];
  else if (tag === 'circle') points = [point(n('cx'), n('cy')), point(n('cx') + n('r'), n('cy'))];
  else
    points = [
      point(n('cx') - n('rx'), n('cy') - n('ry')),
      point(n('cx') + n('rx'), n('cy') + n('ry')),
    ];
  const draft = { tool: tag as SvgTool, points };
  try {
    svgGeometry(draft);
    return draft;
  } catch {
    return;
  }
}
type InputPoint = Record<'x' | 'y', number | string>;
type CoordinateRow = InputPoint & { id: number };
function canEditShape(snapshot: EditorSnapshot, target: Selection, initial: SvgDraft | undefined) {
  return (
    canInsert(snapshot) &&
    snapshot.sourceReady &&
    !snapshot.selectionLocked &&
    !snapshot.stagedMode &&
    target.sharedInstances === 1 &&
    snapshot.selectedIds.length === 1 &&
    (target.tag === 'svg' || !!initial)
  );
}

export function SvgEditor({
  editor,
  snapshot,
}: {
  editor: EditorSession;
  snapshot: EditorSnapshot;
}) {
  const t = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const save = useRef<ReturnType<EditorSession['beginSvg']> | null>(null);
  const nextPointId = useRef(0);
  const zoomSelect = useRef<HTMLSelectElement>(null);
  const drag = useRef<number | null>(null);
  const [input, set] = useState<{ tool: SvgTool; points: CoordinateRow[] }>({
    tool: 'rect',
    points: [],
  });
  const [error, fail] = useState('');
  const [zoom, scale] = useState(1);
  const [busy, pending] = useState(false);
  const target = snapshot.selection;
  if (!target?.svg) return null;
  const insert = target.tag === 'svg';
  const initial = existing(target);
  const { tool, points } = input;
  const draft: SvgDraft = {
    tool,
    points: points.map((p) => ({ x: coordinate(p.x), y: coordinate(p.y) })),
  };
  const bounds = target.svg.bounds;
  let attrs;
  try {
    attrs = svgGeometry(draft);
  } catch {
    /* Incomplete drawing. */
  }
  function position(e: React.PointerEvent<SVGSVGElement>) {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      e.currentTarget.getScreenCTM()!.inverse(),
    );
    return { x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 };
  }
  function createPoint(p: SvgPoint): CoordinateRow {
    return { ...p, id: nextPointId.current++ };
  }
  function update(id: number, value: Partial<InputPoint>) {
    set((d) => ({
      ...d,
      points: d.points.map((p) => (p.id === id ? { ...p, ...value } : p)),
    }));
  }
  function removePoint(id: number, button: HTMLButtonElement) {
    if (button.matches(':focus')) {
      const row = button.parentElement;
      const nextRow = row?.nextElementSibling ?? row?.previousElementSibling;
      (nextRow?.querySelector('button') ?? zoomSelect.current)?.focus();
    }
    set((d) => ({ ...d, points: d.points.filter((p) => p.id !== id) }));
  }
  return (
    <div className="image-launch">
      <Button
        size="sm"
        variant="secondary"
        label={insert ? t('Draw SVG') : t('Edit SVG shape')}
        isDisabled={!canEditShape(snapshot, target, initial)}
        onClick={() => {
          save.current = editor.beginSvg(target);
          fail('');
          scale(1);
          set({ tool: initial?.tool ?? 'rect', points: initial?.points.map(createPoint) ?? [] });
          dialog.current?.showModal();
        }}
      />
      <dialog
        className="staged-dialog svg-editor"
        aria-label={t('SVG geometry')}
        ref={dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <div className="staged-dialog-body">
          <header>
            <strong>{insert ? t('Draw SVG') : t('Edit {0}', t(labels[tool]))}</strong>
            <label>
              {t('Zoom')}{' '}
              <select ref={zoomSelect} value={zoom} onChange={(e) => scale(Number(e.target.value))}>
                {[1, 2, 4].map((v) => (
                  <option key={v} value={v}>
                    {v * 100}%
                  </option>
                ))}
              </select>
            </label>
          </header>
          {insert && (
            <div className="svg-row">
              {svgTools.map((shape) => (
                <button
                  key={shape}
                  aria-pressed={tool === shape}
                  onClick={() => set({ tool: shape, points: [] })}
                >
                  {t(labels[shape])}
                </button>
              ))}
              <button
                onClick={() =>
                  set({ tool: 'polygon', points: starVertices(bounds).map(createPoint) })
                }
              >
                {t('Star')}
              </button>
            </div>
          )}
          <small>
            {tool === 'path' || tool === 'polygon' ? t('Click to add points.') : t('Drag to draw.')}
            {t('Drag handles to adjust. Only the current shape is shown.')}
          </small>
          <div className="svg-scroll">
            <svg
              aria-label={t('SVG drawing area')}
              viewBox={bounds.join(' ')}
              style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const p = position(e);
                if (
                  p.x < bounds[0] ||
                  p.y < bounds[1] ||
                  p.x > bounds[0] + bounds[2] ||
                  p.y > bounds[1] + bounds[3]
                )
                  return;
                const handle = (e.target as Element).getAttribute('data-point');
                if (handle !== null) drag.current = Number(handle);
                else if (tool === 'path' || tool === 'polygon') {
                  if (points.length < 256) set({ tool, points: [...points, createPoint(p)] });
                  return;
                } else {
                  const endpoint = createPoint(p);
                  drag.current = endpoint.id;
                  set({ tool, points: [createPoint(p), endpoint] });
                }
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (drag.current !== null && e.currentTarget.hasPointerCapture(e.pointerId))
                  update(drag.current, position(e));
              }}
              onLostPointerCapture={() => {
                drag.current = null;
              }}
            >
              <rect
                x={bounds[0]}
                y={bounds[1]}
                width={bounds[2]}
                height={bounds[3]}
                fill="white"
                stroke="#ccd3db"
                vectorEffect="non-scaling-stroke"
              />
              {attrs &&
                createElement(tool, {
                  ...attrs,
                  stroke: '#2563eb',
                  strokeWidth: 2,
                  vectorEffect: 'non-scaling-stroke',
                  fill: tool === 'path' || tool === 'line' ? 'none' : '#2563eb30',
                })}
              {draft.points.map(
                (p, i) =>
                  Number.isFinite(p.x) &&
                  Number.isFinite(p.y) && (
                    <circle
                      key={points[i].id}
                      data-point={points[i].id}
                      cx={p.x}
                      cy={p.y}
                      r={Math.max(bounds[2], bounds[3]) / 85 / zoom}
                      fill="white"
                      stroke="#2563eb"
                      strokeWidth="2"
                      vectorEffect="non-scaling-stroke"
                    />
                  ),
              )}
            </svg>
          </div>
          <CoordinateFields
            points={points}
            removable={tool === 'path' || tool === 'polygon'}
            update={update}
            removePoint={removePoint}
          />
          {error && <p role="alert">{detailError(error)}</p>}
          <footer>
            <Button
              variant="secondary"
              size="sm"
              label={t('Cancel')}
              isDisabled={busy}
              onClick={() => dialog.current?.close()}
            />
            <Button
              size="sm"
              label={t('Save shape')}
              isDisabled={!attrs || busy}
              onClick={async () => {
                pending(true);
                try {
                  await save.current!(draft);
                  dialog.current?.close();
                } catch (e) {
                  fail(String(e));
                } finally {
                  pending(false);
                }
              }}
            />
          </footer>
        </div>
      </dialog>
    </div>
  );
}

function CoordinateFields({
  points,
  removable,
  update,
  removePoint,
}: {
  points: CoordinateRow[];
  removable: boolean;
  update: (id: number, value: Partial<InputPoint>) => void;
  removePoint: (id: number, button: HTMLButtonElement) => void;
}) {
  const t = useMessages();
  return (
    <div className="svg-coordinates">
      {points.map((p, i) => (
        <div className="svg-row" key={p.id}>
          <span>{i + 1}</span>
          {(['x', 'y'] as const).map((k) => (
            <label key={k}>
              {k.toUpperCase()}{' '}
              <input
                type="text"
                inputMode="decimal"
                aria-invalid={
                  !Number.isFinite(coordinate(p[k])) || Math.abs(coordinate(p[k])) > 1e7
                }
                value={p[k]}
                onChange={(e) => update(p.id, { [k]: e.target.value })}
              />
            </label>
          ))}
          {removable && (
            <button onClick={(e) => removePoint(p.id, e.currentTarget)}>{t('Remove')}</button>
          )}
        </div>
      ))}
    </div>
  );
}
