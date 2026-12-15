import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { layerPath } from './editor-model.js';
import type { EditorSession, ComparisonSample } from './session.js';
import { previewNames, rankDeclarations } from './style-cascade.js';
import { useMessages } from './language.js';
import './element-comparison.css';

function missingHue(value: string) {
  // Alpha is checked separately.
  return /^oklch\(([^ ]+ [^ ]+) none[ )]/.exec(value)?.[1];
}

// CSSOM serializes fewer digits than the browser uses for a relative color.
// Only accept conversions of float32 neighbors that serialize to the same gray.
function grayConversions(probe: HTMLElement, value: string, channel: number) {
  const results = new Set<string>();
  function measure(input: string) {
    probe.style.color = '';
    probe.style.color = input;
    return probe.style.color && getComputedStyle(probe).color;
  }
  function add(input: string) {
    const pair = missingHue(measure('oklch(from ' + input + ' l c h)'));
    if (pair) results.add(pair);
  }
  add(value);
  if (!value.startsWith('color(srgb ') || !channel || !Number.isFinite(channel)) return results;
  const component = new Float32Array([channel]);
  const bits = new Uint32Array(component.buffer);
  const center = bits[0];
  const serialized = value.replace(/ \/ [^)]+\)$/, ')');
  for (const direction of [-1, 1]) {
    // Bound work even on engines with lower serialization precision.
    for (let step = 1; step <= 128; step++) {
      bits[0] = center + direction * step;
      const v = component[0];
      const candidate = 'color(srgb ' + v + ' ' + v + ' ' + v + ')';
      if (measure(candidate) !== serialized) break;
      add(candidate);
    }
  }
  return results;
}

function sameColor(first: string, second: string, colors: ReturnType<typeof comparisonColors>) {
  if (first === second) return true;
  const a = colors.lab.get(first) ?? first,
    b = colors.lab.get(second) ?? second;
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
  const grayFirst = colors.gray.has(first);
  const original = grayFirst ? first : second;
  const gray = colors.gray.get(original);
  const relative = gray && missingHue(grayFirst ? second : first);
  if (gray && relative) {
    if (gray.has(relative)) return true;
    // Legacy rgb()/rgba() rounds channels to bytes before we see them.
    // Preserve the small OKLCh rounding allowance only for that syntax.
    if (!original.startsWith('rgb')) return false;
    const [lightness, chroma] = relative.split(' ').map(Number);
    for (const pair of gray) {
      const [l, c] = pair.split(' ').map(Number);
      if (Math.abs(l - lightness) <= 1e-6 + Number.EPSILON && Math.abs(c - chroma) <= 5e-7)
        return true;
    }
    return false;
  }
  // Compare in Oklab to avoid magnifying rounded OKLCh hue near sRGB zero.
  return x.slice(0, 3).every((v, i) => Math.abs(v - y[i]) <= 5e-6);
}

// Keep the original CSSOM text for display. Convert in the editor document so
// measuring colors cannot affect the app's selectors or mutation observers.
function comparisonColors(samples: ComparisonSample[]) {
  const lab = new Map<string, string>();
  const gray = new Map<string, Set<string>>();
  const hasMissingHue = samples.some(
    ({ values }) => missingHue(values.color) || missingHue(values['background-color']),
  );
  const probe = document.createElement('span');
  probe.hidden = true;
  document.body.append(probe);
  try {
    for (const sample of samples)
      for (const name of ['color', 'background-color']) {
        const value = sample.values[name];
        if (lab.has(value)) continue;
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
        lab.set(value, probe.style.color ? getComputedStyle(probe).color : value);
        const srgb = /^color\(srgb ([^ ]+) ([^ ]+) ([^ )]+)(?: \/ [^ )]+)?\)$/.exec(input);
        if (
          hasMissingHue &&
          srgb &&
          Number(srgb[1]) === Number(srgb[2]) &&
          Number(srgb[2]) === Number(srgb[3])
        ) {
          gray.set(value, grayConversions(probe, value, Number(srgb[1])));
        }
      }
  } finally {
    probe.remove();
  }
  return { lab, gray };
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
  const visible = result?.samples.filter((s) => !excluded.includes(s.id)) ?? [];
  const columns = reference ? [reference, ...visible.filter((s) => s !== reference)] : [];
  const names = reference ? Object.keys(reference.values) : [];
  function differs(sample: ComparisonSample, name: string) {
    if (!reference) return false;
    const a = sample.values[name],
      b = reference.values[name];
    return name === 'color' || name === 'background-color' ? !sameColor(a, b, colors) : a !== b;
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
