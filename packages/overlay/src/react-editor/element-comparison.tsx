import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { layerPath } from './editor-model.js';
import type { EditorSession, ComparisonSample } from './session.js';
import { previewNames, rankDeclarations } from './style-cascade.js';
import { useMessages } from './language.js';
import './element-comparison.css';

import { comparisonColors, differsFrom } from './comparison-values.js';
function source(item: ComparisonSample, name: string) {
  const names = new Set(previewNames(name, item));
  const rows = item.trace.rows.filter((row) => names.has(row.property));
  const winner = rankDeclarations({ ...item.trace, rows }).find((r) => r.status === 'Applied')?.row;
  if (!winner) return;
  return winner.inline
    ? 'style'
    : [winner.selector, winner.file.split(/[\\/]/).pop(), ...winner.conditions]
        .filter(Boolean)
        .join(' · ');
}

export function ElementComparison({
  editor,
  ids,
  disabled,
}: {
  editor: EditorSession;
  ids: string[];
  disabled: boolean;
}) {
  const t = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [chosenBase, setBase] = useState<string>();
  const base = chosenBase ?? ids[0];
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  const [result, setResult] = useState<Awaited<
    ReturnType<EditorSession['compareElements']>
  > | null>();
  const [colors, setColors] = useState<ReturnType<typeof comparisonColors>>({
    lab: new Map(),
    gray: new Map(),
  });
  const key = JSON.stringify(ids);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void editor
      .compareElements(JSON.parse(key), controller.signal)
      .catch(() => undefined)
      .then((value) => {
        if (controller.signal.aborted) return;
        if (value) setColors(comparisonColors(value.samples));
        setResult(value ?? null);
      });
    return () => controller.abort();
  }, [editor, key, open, revision]);
  const layers = editor.getSnapshot().layers;
  function label(id: string) {
    const layer = layerPath(layers, id)?.at(-1);
    return (
      ids.indexOf(id) +
      1 +
      ' · ' +
      (layer?.text || layer?.name || result?.samples.find((s) => s.id === id)?.label || id).slice(
        0,
        60,
      )
    );
  }
  const reference = result?.samples.find((s) => s.id === base);
  const visible = result?.samples.filter((s) => !excluded.has(s.id)) ?? [];
  const columns = reference ? [reference, ...visible.filter((s) => s !== reference)] : [];
  const names = reference ? Object.keys(reference.values) : [];
  function differs(sample: ComparisonSample, name: string) {
    if (!reference) return false;
    return differsFrom(sample, reference, name, colors);
  }
  const changed: string[] = [];
  const unchanged: string[] = [];
  for (const name of names) {
    if (columns.some((s) => differs(s, name))) changed.push(name);
    else unchanged.push(name);
  }
  return (
    <>
      <Button
        label={t('Compare styles')}
        size="sm"
        variant="secondary"
        isDisabled={disabled || ids.length > 20}
        onClick={() => {
          setResult(undefined);
          setOpen(true);
          dialog.current?.showModal();
        }}
      />
      {ids.length > 20 && <p>{t('Select up to 20 layers to compare.')}</p>}
      <dialog
        ref={dialog}
        className="staged-dialog element-comparison"
        aria-label={t('Compare styles')}
        onClose={() => setOpen(false)}
      >
        <div className="staged-dialog-body">
          <header>
            <div>
              <h2>{t('Compare styles')}</h2>
              <p>
                {result
                  ? t('Snapshot at {0}px · {1} properties differ', result.width, changed.length)
                  : result === null
                    ? t('Selection unavailable. Refresh or select again.')
                    : t('Reading computed styles…')}
              </p>
            </div>
            <Button
              label={t('Close')}
              size="sm"
              variant="ghost"
              onClick={() => dialog.current?.close()}
            />
          </header>
          <div className="staged-review">
            {reference && (
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('Property')}</th>
                    {columns.map((s) => (
                      <th key={s.id} scope="col">
                        <button
                          type="button"
                          title={t('Select layer')}
                          onClick={() => {
                            const layer = layerPath(editor.getSnapshot().layers, s.id)?.at(-1);
                            dialog.current?.close();
                            if (layer) editor.select(layer);
                            else editor.selectCompared(s.id);
                          }}
                        >
                          {label(s.id)}
                        </button>
                        <small>{s.states || t('Default')}</small>
                        {s === reference ? (
                          <strong>{t('Reference layer')}</strong>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setExcluded(new Set(excluded).add(s.id))}
                          >
                            {t('Exclude')}
                          </button>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...changed, ...unchanged].map((name) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      {columns.map((s) => {
                        const different = differs(s, name);
                        return (
                          <td key={s.id} data-different={different}>
                            {different && <b aria-label={t('Different')}>≠ </b>}
                            {s.values[name]}
                            <small>{source(s, name)}</small>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <footer>
            <label>
              {t('Reference layer')}{' '}
              <select value={base} onChange={(e) => setBase(e.target.value)}>
                {visible.map((s) => (
                  <option key={s.id} value={s.id}>
                    {label(s.id)}
                  </option>
                ))}
              </select>
            </label>
            {excluded.size > 0 && (
              <Button
                label={t('Restore excluded ({0})', excluded.size)}
                size="sm"
                variant="ghost"
                onClick={() => setExcluded(new Set())}
              />
            )}
            <Button
              label={t('Refresh comparison')}
              size="sm"
              variant="secondary"
              onClick={() => {
                setResult(undefined);
                setRevision(revision + 1);
              }}
            />
          </footer>
        </div>
      </dialog>
    </>
  );
}
