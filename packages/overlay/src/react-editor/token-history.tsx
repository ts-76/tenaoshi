import { useState } from 'react';
import type { TokenSnapshot } from '@tenaoshi/token-discovery';
import { useMessages, useLanguage } from './language.js';

const labels = {
  covered: 'Token coverage',
  adoption: 'Component adoption',
  health: 'Health score',
  findings: 'Findings',
  tokens: 'Saved tokens',
  variables: 'Variable usage',
} as const;
type Metric = keyof typeof labels;
const metrics = Object.keys(labels) as Metric[];
function percent(key: Metric) {
  return key === 'covered' || key === 'variables' || key === 'adoption';
}
function counts(row: TokenSnapshot, key: Metric) {
  if (key === 'adoption') {
    const a = row.adoption;
    return a && a.uses + a.candidates > 0 ? { used: a.uses, total: a.uses + a.candidates } : null;
  }
  if (key !== 'covered' && key !== 'variables') return null;
  const used = row[key];
  return used === null || !row.total ? null : { used, total: row.total };
}
function value(row: TokenSnapshot, key: Metric) {
  if (key === 'health') return row.health ?? null;
  if (key === 'tokens' || key === 'findings') return row[key];
  const pair = counts(row, key);
  return pair ? Math.round((pair.used * 100) / pair.total) : null;
}
function display(row: TokenSnapshot, key: Metric) {
  const n = value(row, key);
  return n === null ? '—' : String(n) + (percent(key) ? '%' : '');
}
function delta(row: TokenSnapshot, base: TokenSnapshot, key: Metric) {
  if (key === 'adoption' && row.adoption?.templates !== base.adoption?.templates) return '—';
  const n = value(row, key),
    b = value(base, key);
  if (n === null || b === null) return '—';
  return (n > b ? '+' : '') + String(n - b) + (percent(key) ? ' pp' : '');
}

export function TokenHistory({
  expanded = false,
  entries,
  failed,
  skipped,
}: {
  expanded?: boolean;
  entries: TokenSnapshot[];
  failed: boolean;
  skipped: boolean;
}) {
  const t = useMessages();
  const lang = useLanguage();
  const [metric, setMetric] = useState<Metric>('covered');
  const [baseline, setBaseline] = useState<number>();
  const last = entries.at(-1);
  const index =
    baseline !== undefined && baseline < entries.length - 1
      ? baseline
      : Math.max(0, entries.length - 2);
  const format = new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'medium' });
  const date = (row: TokenSnapshot) => format.format(new Date(row.recordedAt));
  const series = entries.map((r) => value(r, metric));
  const max =
    percent(metric) || metric === 'health' ? 100 : Math.max(1, ...series.map((n) => n ?? 0));
  const x = (i: number) => (entries.length === 1 ? 176 : 40 + (272 * i) / (entries.length - 1));
  const y = (n: number) => 88 - (80 * n) / max;
  return (
    <div className="token-history">
      {failed ? (
        <p role="alert">{t('Could not update history. Refresh the dashboard to retry.')}</p>
      ) : (
        skipped && <small>{t('This scan was not recorded.')}</small>
      )}
      <details open={expanded || undefined}>
        <summary>
          {t('Design System History')} · {entries.length}
        </summary>
        <small>
          {t('Dashboard visits and refreshes keep the last 100 changes in these metrics.')}
        </small>
        {last && (
          <>
            <label>
              {t('Trend')}
              <select
                aria-label={t('Trend')}
                value={metric}
                onChange={(e) => setMetric(e.target.value as Metric)}
              >
                {metrics.map((key) => (
                  <option key={key} value={key}>
                    {t(labels[key])}
                  </option>
                ))}
              </select>
            </label>
            <strong>
              {t('Latest record')} · {display(last, metric)}
            </strong>
            {metric === 'adoption' && (
              <small>
                {t(
                  'Static JSX, Vue and Svelte uses divided by uses plus matching native elements. Tests, stories and ambiguous matches are excluded.',
                )}
              </small>
            )}
            {series.some((n) => n !== null) ? (
              <svg
                role="img"
                aria-label={t('Trend by snapshot · {0}', t(labels[metric]))}
                viewBox="0 0 320 96"
              >
                {[max, 0].map((tick) => (
                  <g key={tick}>
                    <text
                      x="32"
                      y={y(tick) + 3}
                      textAnchor="end"
                      fontSize="10"
                      fill="var(--editor-muted)"
                    >
                      {tick}
                      {percent(metric) ? '%' : ''}
                    </text>
                    <path d={'M40 ' + y(tick) + 'H312'} stroke="var(--editor-border)" />
                  </g>
                ))}
                {series.map((n, i) => {
                  if (n === null) return null;
                  const prev =
                    metric === 'adoption' &&
                    entries[i - 1]?.adoption?.templates !== entries[i].adoption?.templates
                      ? null
                      : series[i - 1];
                  return (
                    <g key={i}>
                      {prev != null && (
                        <line
                          x1={x(i - 1)}
                          x2={x(i)}
                          y1={y(prev)}
                          y2={y(n)}
                          stroke="currentColor"
                          strokeWidth="2"
                        />
                      )}
                      <circle
                        cx={x(i)}
                        cy={y(n)}
                        r={i === index || i === entries.length - 1 ? 4 : 2}
                        fill={i === index ? 'var(--editor-panel)' : 'currentColor'}
                        stroke="currentColor"
                        strokeWidth="1.5"
                      >
                        <title>{date(entries[i]) + ' · ' + display(entries[i], metric)}</title>
                      </circle>
                    </g>
                  );
                })}
              </svg>
            ) : (
              <p>{t('No measurements yet.')}</p>
            )}
            <div className="history-range">
              {entries.length > 1 && <span>{date(entries[0])}</span>}
              <span>{date(last)}</span>
            </div>
            {entries.length > 1 && (
              <>
                <label>
                  {t('Compare latest with')}
                  <select
                    aria-label={t('Compare latest with')}
                    value={index}
                    onChange={(e) => setBaseline(Number(e.target.value))}
                  >
                    {entries
                      .slice(0, -1)
                      .map((row, i) => (
                        <option key={i} value={i}>
                          #{i + 1} · {date(row)}
                        </option>
                      ))
                      .reverse()}
                  </select>
                </label>
                <table>
                  <thead>
                    <tr>
                      <th>{t('Metric')}</th>
                      <th>{t('Baseline')}</th>
                      <th>{t('Latest record')}</th>
                      <th>Δ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {metrics.map((key) => (
                      <tr key={key}>
                        <th>{t(labels[key])}</th>
                        <td>{display(entries[index], key)}</td>
                        <td>{display(last, key)}</td>
                        <td>{delta(last, entries[index], key)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <small>{t('pp = percentage points. A dash means no measurement.')}</small>
              </>
            )}
            <details>
              <summary>{t('All records')}</summary>
              <div className="history-records">
                <table>
                  <thead>
                    <tr>
                      <th>{t('Recorded at')}</th>
                      {metrics.map((key) => (
                        <th key={key}>{t(labels[key])}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {entries
                      .map((row, i) => (
                        <tr key={i}>
                          <th>
                            #{i + 1} · {date(row)}
                          </th>
                          {metrics.map((key) => {
                            const pair = counts(row, key);
                            return (
                              <td key={key}>
                                {display(row, key)}
                                {pair && (
                                  <small>
                                    {pair.used}/{pair.total}
                                  </small>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))
                      .reverse()}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </details>
    </div>
  );
}
