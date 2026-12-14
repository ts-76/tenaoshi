import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { layerPath } from './editor-model.js';
import type { EditorSession, ComparisonSample } from './session.js';
import { previewNames, rankDeclarations } from './style-cascade.js';
import { useMessages } from './language.js';
import './element-comparison.css';

function sameColor(a: string, b: string, first: string, second: string) {
  if (a === b) return true;
  function channels(value: string) {
    const m = /^oklab\(([^ ]+) ([^ ]+) ([^ )]+)(?: \/ ([^ )]+))?\)$/.exec(value);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 1)] : undefined;
  }
  const x = channels(a),
    y = channels(b);
  if (!x || !y) return false;
  // A relative color can carry an 8-bit alpha even after its original
  // rgba() source is excluded or a different reference column is selected.
  if (x[3] !== y[3]) {
    const firstOklch = first.startsWith('oklch(');
    if (firstOklch === second.startsWith('oklch(')) return false;
    const [relative, original] = firstOklch ? [x[3], y[3]] : [y[3], x[3]];
    // Only the OKLCh side may carry a rounded intermediate alpha.
    if (
      relative === 0 ||
      relative === 1 ||
      Math.abs(Math.round(original * 255) / 255 - relative) > 1e-6
    )
      return false;
  }
  // Chromium drops the hue of near-neutral colors. Converting that
  // missing hue to Oklab rotates the residual chroma onto the a axis.
  const missingHue = /^oklch\([^ ]+ [^ ]+ none[ )]/;
  function isGray(value: string) {
    if (/^rgba?\((\d+),\s*\1,\s*\1(?:,|\))/.test(value)) return true;
    // CSSOM preserves color(srgb ...) even for equal fractional channels.
    const rgb = /^color\(srgb ([^ ]+) ([^ ]+) ([^ )]+)(?: \/ [^ )]+)?\)$/.exec(value);
    return !!rgb && Number(rgb[1]) === Number(rgb[2]) && Number(rgb[2]) === Number(rgb[3]);
  }
  if ((missingHue.test(first) && isGray(second)) || (missingHue.test(second) && isGray(first))) {
    const cx = Math.hypot(x[1], x[2]);
    const cy = Math.hypot(y[1], y[2]);
    if (Math.max(cx, cy) <= 5e-5) return Math.abs(x[0] - y[0]) <= 5e-6 && Math.abs(cx - cy) <= 5e-6;
  }
  // Compare in Oklab to avoid magnifying rounded OKLCh hue near sRGB zero.
  return x.slice(0, 3).every((v, i) => Math.abs(v - y[i]) <= 5e-6);
}

// Keep the original CSSOM text for display. Convert in the editor document so
// measuring colors cannot affect the app's selectors or mutation observers.
function comparisonColors(samples: ComparisonSample[]) {
  const colors = new Map<string, string>();
  const probe = document.createElement('span');
  probe.hidden = true;
  document.body.append(probe);
  try {
    for (const sample of samples)
      for (const name of ['color', 'background-color']) {
        const value = sample.values[name];
        if (colors.has(value)) continue;
        // Preserve serialized alpha: resolving legacy rgba() directly can round
        // 0.5 to 128/255 before conversion to the common color space.
        const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(value);
        const input = rgb
          ? 'color(srgb ' +
            rgb
              .slice(1, 4)
              .map((v) => Number(v) / 255)
              .join(' ') +
            ' / ' +
            (rgb[4] ?? 1) +
            ')'
          : value;
        probe.style.color = '';
        probe.style.color = 'oklab(from ' + input + ' l a b / alpha)';
        colors.set(value, probe.style.color ? getComputedStyle(probe).color : value);
      }
  } finally {
    probe.remove();
  }
  return colors;
}

function source(item: ComparisonSample, name: string) {
  const names = previewNames(name, item);
  const rows = item.trace.rows.filter((row) => names.includes(row.property));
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
  const [base, setBase] = useState(ids[0]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [result, setResult] = useState<Awaited<
    ReturnType<EditorSession['compareElements']>
  > | null>();
  const [colors, setColors] = useState(new Map<string, string>());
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
  const visible = result?.samples.filter((s) => !excluded.includes(s.id)) ?? [];
  const columns = reference ? [reference, ...visible.filter((s) => s !== reference)] : [];
  const names = reference ? Object.keys(reference.values) : [];
  function differs(sample: ComparisonSample, name: string) {
    if (!reference) return false;
    const a = sample.values[name],
      b = reference.values[name];
    return name === 'color' || name === 'background-color'
      ? !sameColor(colors.get(a) ?? a, colors.get(b) ?? b, a, b)
      : a !== b;
  }
  const changed = names.filter((name) => columns.some((s) => differs(s, name)));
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
                          <button type="button" onClick={() => setExcluded([...excluded, s.id])}>
                            {t('Exclude')}
                          </button>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...changed, ...names.filter((n) => !changed.includes(n))].map((name) => (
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
            {excluded.length > 0 && (
              <Button
                label={t('Restore excluded ({0})', excluded.length)}
                size="sm"
                variant="ghost"
                onClick={() => setExcluded([])}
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
