import { useMessages, detailError } from './language.js';
import { SharedImpact } from './shared-impact.js';
import { useRef, useState } from 'react';
import { camelToKebab } from '@tenaoshi/core';
import type { Selection } from './editor-model.js';
import type { EditorSession } from './session.js';
import type { StyleScope } from './inspector-source.js';
import {
  gridContainerBlocked,
  gridFields,
  gridSource,
  staticGridValue,
  type GridField,
} from './grid-tracks.js';
import { ruleKey } from './style-destinations.js';
import { gridHandles, gridIdentity } from './grid-drag.js';
import { GridHandles } from './grid-handles.js';
import './canvas-grid.css';

function axis(value?: string, gap?: string) {
  const sizes = value?.trim().split(/\s+/) ?? [];
  if (sizes.length > 24 || !sizes.every((size) => /^\d+(?:\.\d+)?px$/.test(size))) return;
  const spacing = gap === 'normal' ? 0 : gap?.endsWith('px') ? parseFloat(gap) : NaN;
  if (!Number.isFinite(spacing)) return;
  let end = 0;
  const tracks = sizes.map((size, i) => {
    const start = end + (i ? spacing : 0);
    end = start + parseFloat(size);
    return { start, size: parseFloat(size) };
  });
  return end > 0 ? { tracks, end } : undefined;
}

function GridDiagram({ styles }: Pick<Selection, 'styles'>) {
  const t = useMessages();
  const x = axis(styles.gridTemplateColumns, styles.columnGap);
  const y = axis(styles.gridTemplateRows, styles.rowGap);
  return (
    <div className="grid-diagram">
      {x && y && (
        <svg aria-hidden="true" viewBox={`0 0 ${x.end} ${y.end}`} preserveAspectRatio="none">
          {y.tracks.map((row, i) =>
            x.tracks.map((column, j) => (
              <rect
                key={i + '-' + j}
                x={column.start}
                y={row.start}
                width={column.size}
                height={row.size}
              />
            )),
          )}
        </svg>
      )}
      <p>
        {t('Rendered columns')} · {styles.gridTemplateColumns}
      </p>
      <p>
        {t('Rendered rows')} · {styles.gridTemplateRows}
      </p>
      <p>
        {t('Row gap')} · {styles.rowGap}
        {'　'}
        {t('Column gap')} · {styles.columnGap}
      </p>
    </div>
  );
}

type GridDraft = { value: string; origin?: string };

export function CanvasGrid({
  scale,
  selection,
  scope,
  editor,
  enabled,
}: {
  scale: number;
  selection: Selection;
  scope: StyleScope;
  editor: EditorSession;
  enabled: boolean;
}) {
  const t = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [field, setField] = useState<GridField>('gridTemplateColumns');
  const [draft, setDraft] = useState<GridDraft>();
  const [error, setError] = useState('');
  const context = { ...scope, rules: scope.destinations, cssHas: editor.cssHas };
  const fields = Object.keys(gridFields) as GridField[];
  const blocked = fields.filter((name) => gridContainerBlocked(context.matchedRules, name));
  const source = (name: GridField) => gridSource(context, name);
  const target = source(field);
  const value = draft?.value ?? target?.value ?? '';
  const valid = staticGridValue(field, value) && CSS.supports(camelToKebab(field), value);
  function choose(next: GridField, initial?: GridDraft) {
    setField(next);
    setDraft(initial);
    setError('');
  }
  async function save() {
    if (!target || !enabled || !valid || value.trim() === target.value) return;
    try {
      // A container can resize independently of the viewport while the dialog is open.
      const current = await editor.styleRules(selection.instanceId);
      if (current.cascadeIncomplete || gridContainerBlocked(current.rules, field)) {
        setError('Cannot verify the grid source. Check @container rules and reselect the grid.');
        return;
      }
      if (draft?.origin) {
        const live = gridSource({ ...context, matchedRules: current.rules }, field);
        if (!live || gridIdentity(live) !== draft.origin || !dialog.current?.open) {
          setError('The grid source changed. Select the grid again.');
          return;
        }
      }
      await editor.writeDestinationStyles(
        selection,
        { ...context, preferred: ruleKey(target.rule) },
        { [field]: value.trim() },
      );
      dialog.current?.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this grid.');
    }
  }
  return (
    <>
      {enabled && !open && (
        <GridHandles
          key={scale}
          scale={scale}
          handles={gridHandles(context, selection.styles)}
          review={(handle, next) => {
            choose(handle.field, { value: next, origin: handle.identity });
            setOpen(true);
            dialog.current?.showModal();
          }}
        />
      )}
      <button
        type="button"
        className="canvas-grid-toggle"
        disabled={!enabled}
        aria-label={t('Edit grid')}
        onClick={() => {
          choose(fields.find((name) => source(name)) ?? fields[0]);
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        {t('Grid')}
      </button>
      <dialog
        onClose={() => setOpen(false)}
        ref={dialog}
        aria-label={t('Edit grid')}
        className="staged-dialog canvas-grid-dialog"
      >
        <header>
          <h2>{t('Grid')}</h2>
          <button type="button" onClick={() => dialog.current?.close()}>
            {t('Close')}
          </button>
        </header>
        <GridDiagram styles={selection.styles} />
        {blocked.length > 0 && (
          <p>
            {blocked.map((name) => t(gridFields[name])).join(', ')} —{' '}
            {t(
              'Read-only because an @container rule may override the saved value. Edit the rule in code.',
            )}
          </p>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="grid-fields">
            <select
              aria-label={t('Grid property')}
              value={field}
              onChange={(e) => choose(e.target.value as GridField)}
            >
              {fields.map((name) => (
                <option key={name} value={name} disabled={!source(name)}>
                  {t(gridFields[name])}
                </option>
              ))}
            </select>
            <input
              aria-label={t('Grid value')}
              value={value}
              disabled={!target}
              onChange={(e) => {
                setDraft({ ...draft, value: e.target.value });
                setError('');
              }}
            />
          </div>
          {open && target && <SharedImpact rule={target.rule} editor={editor} />}
          <footer>
            <div>
              <GridSourceHint incomplete={scope.cascadeIncomplete} target={target} valid={valid} />
              {error && (
                <p role="alert" className="staged-error">
                  {detailError(error)}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={!enabled || !target || !valid || value.trim() === target.value}
            >
              {t('Save grid')}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  );
}

function GridSourceHint({
  incomplete,
  target,
  valid,
}: {
  incomplete?: boolean;
  target: ReturnType<typeof gridSource>;
  valid: boolean;
}) {
  const t = useMessages();
  if (incomplete)
    return (
      <p>{t('Too many matching CSS rules to verify the grid source. Edit the grid in code.')}</p>
    );
  if (!target)
    return (
      <p>
        {t(
          'Choose an existing static CSS grid declaration in Properties. Dynamic values are read-only.',
        )}
      </p>
    );
  return (
    <>
      <p>
        {target.rule.selector} · {target.rule.media ?? t('Base')} ·{' '}
        {target.rule.file.split(/[\\/]/).at(-1)}
      </p>
      <p>
        {valid
          ? t('Applies to all matching elements.')
          : t('Enter a static CSS size or track list.')}
      </p>
    </>
  );
}
