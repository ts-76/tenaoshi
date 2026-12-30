import { useLayoutEffect, useRef, useState } from 'react';
import {
  buildTheme,
  themePalette,
  suggestTokenDraft,
  customEntry,
  type DraftToken,
  type TokenPlan,
  type ScaleEntry,
} from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';

export function TokenSetup({
  plan,
  rows,
  apply,
  start,
  openImport,
}: {
  plan: TokenPlan;
  rows: DraftToken[];
  apply: (next: DraftToken[]) => void;
  start: boolean;
  openImport: () => void;
}) {
  const t = useMessages();
  const [step, setStep] = useState(start ? 'scan' : '');
  const [min, setMin] = useState(2);
  const [brand, setBrand] = useState('#365acf');
  const [excluded, setExcluded] = useState<string[]>([]);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const current = panel.current;
    if (!step || !current) return;
    current.scrollIntoView({ block: 'start' });
    const target =
      step === 'done'
        ? current
            .closest('dialog')
            ?.querySelector<HTMLButtonElement>('button[data-save-draft]:enabled')
        : current.querySelector<HTMLElement>('select, input:enabled, button:enabled');
    (target ?? current).focus({ preventScroll: true });
  }, [step]);
  const palette = themePalette(brand);
  const theme = step === 'theme';
  let additions: DraftToken[] = [];
  let failed = false;
  let canIncludeSingles = false;
  const atLimit = rows.length >= 200;
  if (theme || step === 'review') {
    try {
      additions = (
        theme ? buildTheme(plan, rows, brand) : suggestTokenDraft(plan, rows, min)
      ).slice(rows.length);
      if (!theme && !atLimit && !additions.length && min > 1) {
        canIncludeSingles = suggestTokenDraft(plan, rows, 1).length > rows.length;
      }
    } catch {
      failed = true;
    }
  }
  const selected = theme
    ? additions
    : additions.filter((row) => !excluded.includes(row.id) && !excluded.includes(row.light));
  return (
    <>
      <div className="organize-actions">
        <button
          type="button"
          aria-pressed={step === 'scan' || step === 'review'}
          onClick={() => setStep('scan')}
        >
          {t('Setup wizard')}
        </button>
        <button type="button" aria-pressed={theme} onClick={() => setStep('theme')}>
          {t('Theme builder')}
        </button>
      </div>
      {step && (
        <div className="token-setup" ref={panel} tabIndex={-1}>
          {step === 'scan' ? (
            <>
              <strong>{t('1 · Scan complete · {0} values', plan.entries.length)}</strong>
              <div className="organize-actions">
                <label>
                  {t('Minimum uses')}{' '}
                  <select value={min} onChange={(e) => setMin(+e.target.value)}>
                    {[1, 2, 3, 5, 10].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setExcluded([]);
                    setStep('review');
                  }}
                >
                  {t('Generate suggestions')}
                </button>
              </div>
            </>
          ) : step === 'done' ? (
            <strong>{t('3 · Save your draft, then open Migrate to review replacements.')}</strong>
          ) : (
            <>
              {theme ? (
                <>
                  <label>
                    {t('Brand color')}{' '}
                    <input type="color" value={brand} onChange={(e) => setBrand(e.target.value)} />
                  </label>
                  <div className="organize-actions">
                    {[1, 2].map((i) => (
                      <div
                        key={i}
                        style={{
                          background: palette[0][i],
                          color: palette[1][i],
                          padding: 14,
                          borderRadius: 6,
                        }}
                      >
                        {t(i === 1 ? 'Light' : 'Dark')}{' '}
                        <span
                          style={{
                            background: palette[2][i],
                            color: palette[3][i],
                            padding: 6,
                            borderRadius: 4,
                          }}
                        >
                          {t('Action')}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <strong>{t('2 · Review suggestions')}</strong>
                  <div className="organize-list">
                    {additions.map((row) => {
                      const entry = plan.entries.find((e) => e.key === row.light);
                      const disabled = excluded.includes(row.light);
                      return (
                        <label key={row.id} className="setup-choice">
                          <input
                            type="checkbox"
                            disabled={disabled}
                            checked={!disabled && !excluded.includes(row.id)}
                            onChange={(e) =>
                              setExcluded(
                                e.target.checked
                                  ? excluded.filter((id) => id !== row.id)
                                  : [...excluded, row.id],
                              )
                            }
                          />
                          {row.name} ·{' '}
                          {entry
                            ? entry.value + ' × ' + entry.count
                            : additions.find((r) => r.id === row.light)?.name}
                        </label>
                      );
                    })}
                  </div>
                  {!failed &&
                    !additions.length &&
                    (atLimit ? (
                      <p role="alert">{t('Draft limit reached (200 tokens).')}</p>
                    ) : (
                      <>
                        <p>{t('No new suggestions at this threshold.')}</p>
                        <div className="organize-actions">
                          {canIncludeSingles && (
                            <button
                              type="button"
                              onClick={() => {
                                setExcluded([]);
                                setMin(1);
                                panel.current?.scrollIntoView({ block: 'start' });
                              }}
                            >
                              {t('Include values used once')}
                            </button>
                          )}
                          {rows.length <= 192 && (
                            <button type="button" onClick={() => setStep('theme')}>
                              {t('Start from a brand color')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setStep('');
                              openImport();
                            }}
                          >
                            {t('Import existing tokens')}
                          </button>
                        </div>
                      </>
                    ))}
                  <button type="button" onClick={() => setStep('scan')}>
                    {t('Minimum uses')} · {min}
                  </button>
                </>
              )}
              {failed ? (
                <p role="alert">
                  {t(
                    theme
                      ? 'Check the draft, theme names and space for eight tokens.'
                      : 'Resolve draft errors first.',
                  )}
                </p>
              ) : (
                additions.length > 0 && (
                  <button
                    type="button"
                    className="token-setup-add"
                    disabled={!selected.length}
                    onClick={() => {
                      apply([...rows, ...selected]);
                      setStep(theme ? '' : 'done');
                    }}
                  >
                    {t('Add to draft ({0})', selected.length)}
                  </button>
                )
              )}
            </>
          )}
          <button type="button" onClick={() => setStep('')}>
            {t('Close')}
          </button>
        </div>
      )}
    </>
  );
}

export function ValueEditor({
  entry,
  mode,
  edit,
}: {
  entry: ScaleEntry;
  mode: string;
  edit: (key: string) => void;
}) {
  const t = useMessages();
  const [value, setValue] = useState(entry.value);
  const key = 'custom:' + entry.category + ':' + value;
  const valid = !!customEntry(key, entry.suggested);
  const color = entry.category === 'color';
  const [size, weight, height] = entry.category === 'typography' ? entry.value.split(' / ') : [];
  return (
    <div className="organize-actions">
      {color && /^#[\da-f]{6}$/.test(entry.value) && (
        <input
          type="color"
          aria-label={t('Pick color') + ' · ' + mode}
          value={entry.value}
          onChange={(e) => edit('custom:color:' + e.target.value)}
        />
      )}
      <input
        aria-label={t('Custom value') + ' · ' + mode}
        value={value}
        aria-invalid={!valid}
        onChange={(e) => setValue(e.target.value)}
      />
      <button type="button" disabled={!valid || entry.value === value} onClick={() => edit(key)}>
        {t('Use value')}
      </button>
      {!color && (
        <span
          className="token-specimen"
          style={{
            fontSize: entry.category === 'font-size' ? entry.value : size,
            fontWeight: entry.category === 'font-weight' ? entry.value : weight,
            lineHeight: entry.category === 'line-height' ? entry.value : height,
            ...(entry.category === 'spacing'
              ? { width: entry.value, background: 'currentColor' }
              : entry.category === 'radius'
                ? { borderRadius: entry.value, border: '1px solid', padding: 6 }
                : {}),
          }}
        >
          Aa
        </span>
      )}
    </div>
  );
}
