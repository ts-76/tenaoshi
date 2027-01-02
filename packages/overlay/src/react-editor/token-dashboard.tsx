import type { Ref } from 'react';
import { RenderedAudit } from './rendered-audit.js';
import type { EditorSession } from './session.js';
import { useState } from 'react';
import { ComponentExplorer } from './component-explorer.js';
import type { EditorConfig } from '../editor-html.js';
import { download } from './token-export.js';
import type { TokenDrift, ImpactIndex } from '@tenaoshi/design-system';
import { TokenInsights } from './token-insights.js';
import { TokenHistory } from './token-history.js';
import type { TokenSnapshot, TokenDashboard, TokenCategory } from '@tenaoshi/design-system';
import type { Organizer } from './token-organizer.js';
import { CoverageBar, issues } from './token-audit.js';
import { useLanguage, useMessages, detailError } from './language.js';
import './token-dashboard.css';

export type DashboardData = {
  impact?: ImpactIndex | null;
  drift: TokenDrift | null;
  baselineError: boolean;
  history: TokenSnapshot[];
  historyError: boolean;
  organizer: Organizer;
  summary: TokenDashboard;
};
export type DashboardTarget =
  | 'setup'
  | 'discover'
  | 'analyze'
  | 'organize'
  | 'Audit'
  | 'Migrate'
  | 'Export';
export type AuditFilter = { file?: string; issue?: string; components?: boolean };
const labels: Record<TokenCategory, string> = {
  color: 'Colors',
  spacing: 'Spacing',
  radius: 'Corner radius',
  'font-size': 'Font size',
  'font-weight': 'Font weight',
  'line-height': 'Line height',
};

const unresolvedReasons = {
  foreground: 'Cannot resolve the text color',
  background: 'Cannot resolve the background color',
  'missing-background': 'No background in this block',
  'background-image': 'Background image requires a rendered check',
} as const;

export function Dashboard({
  compositionGuard,
  pending,
  done,
  editor,
  config,
  data,
  open,
  disabled,
}: {
  compositionGuard: Ref<() => boolean>;
  pending: (busy: boolean) => void;
  done: () => void;
  editor: EditorSession;
  config: EditorConfig;
  data: DashboardData;
  open: (target: DashboardTarget, filter?: AuditFilter) => void;
  disabled: boolean;
}) {
  const t = useMessages();
  const {
    summary: s,
    organizer: { draft, plan, proposal },
  } = data;
  const a = s.audit;
  const { drift } = data;
  const partial = s.limited || s.skipped > 0;
  const measured = !!a?.baseline;

  const [reportError, setReportError] = useState('');
  const language = useLanguage();
  async function report(system = false) {
    setReportError('');
    try {
      const res = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(
          system ? { action: 'design-system-report', language } : { action: 'adoption-report' },
        ),
      });
      const file = await res.json();
      if (!res.ok) throw Error();
      download(file);
    } catch {
      setReportError(t('Could not generate the report. Refresh the dashboard.'));
    }
  }
  return (
    <fieldset className="token-dashboard" disabled={disabled}>
      <div className="design-start">
        {!draft.length ? (
          <div>
            <h3>{t('Build your design system')}</h3>
            <ol>
              <li>{partial ? t('Partial scan') : t('{0} scale values', plan.entries.length)}</li>
              <li>{t('Review suggestions and save a draft')}</li>
              <li>{t('Review source changes in Migrate')}</li>
            </ol>
          </div>
        ) : (
          <div>
            <h3>{t('Saved draft · {0} tokens', draft.length)}</h3>
            {measured ? (
              <>
                <strong>
                  {t(
                    'Registered token references · {0} of {1} uses',
                    a.coverage.covered,
                    a.coverage.total,
                  )}
                </strong>
                {!a.coverage.covered && (
                  <p>{t('Saving or exporting a draft leaves source files unchanged.')}</p>
                )}
              </>
            ) : (
              !s.error && (
                <p>
                  {partial || a?.coverage.total
                    ? t('Partial scan')
                    : t('No measurable style declarations.')}
                </p>
              )
            )}
          </div>
        )}
        <div className="design-start-actions">
          {a && a.migrations !== null && (
            <button type="button" onClick={() => open('Migrate')}>
              {a.migrations && a.destinations
                ? t('Review replacements ({0})', a.migrations)
                : t('Check migration eligibility')}
            </button>
          )}
          <button type="button" onClick={() => open('setup')}>
            {t('Setup wizard')}
          </button>
        </div>
      </div>
      <div className="dashboard-overview">
        <CoverageBar label={t('Variable usage')} data={s.usage} />
        {measured ? (
          <CoverageBar label={t('Token coverage')} data={a.coverage} />
        ) : (
          !a && (
            <p>
              {s.error
                ? detailError(s.error)
                : t('Save a draft in Organize to measure token coverage.')}
            </p>
          )
        )}
      </div>
      <button type="button" onClick={() => void report(true)}>
        {t('Download design system report (HTML)')}
      </button>
      {a?.baseline && (
        <button type="button" onClick={() => void report()}>
          {t('Download adoption report (HTML)')}
        </button>
      )}
      {reportError && <p role="alert">{reportError}</p>}
      <details className="token-history">
        <summary>
          {t('Accessibility audit')} · {s.accessibility.findings.length}
        </summary>
        <p>
          {t(
            'Contrast pairs checked: {0} · unresolved: {1}',
            s.accessibility.checked,
            s.accessibility.unresolved,
          )}
        </p>
        {s.accessibility.unresolved > 0 && (
          <details>
            <summary>
              {t('Unresolved contrast checks')} · {s.accessibility.unresolved}
            </summary>
            {s.accessibility.unresolvedSites.map(({ site, reason }, i) => (
              <p key={i}>
                <code>
                  {site.file}:{site.line}:{site.column} · {site.selector} · {site.property}
                </code>{' '}
                {t(unresolvedReasons[reason])}
              </p>
            ))}
          </details>
        )}
        <RenderedAudit editor={editor} />
        {s.accessibility.limited && (
          <p role="alert">{t('Accessibility scan reached its limit.')}</p>
        )}
        {s.accessibility.findings.map(({ site, issue, actual, threshold }, i) => (
          <p key={i}>
            <code>
              {site.file}:{site.line} · {site.selector}
            </code>{' '}
            {issue === 'contrast' ? t('Contrast') : t('Small text (advisory)')} ·{' '}
            {actual.toFixed(2)} &lt; {threshold}
            {issue === 'contrast' ? ':1' : 'px'}
          </p>
        ))}
      </details>
      {a && (
        <TokenInsights audit={a} index={data.impact} onReview={(filter) => open('Audit', filter)} />
      )}
      {a?.baseline && (
        <details className="token-history token-drift">
          <summary>
            {t('Design system drift')}{' '}
            {drift && ' · +' + drift.added.length + ' / −' + drift.resolved.length}
          </summary>
          {data.baselineError ? (
            <p role="alert">{t('Invalid token baseline.')}</p>
          ) : drift ? (
            <>
              <p>
                {t('Token coverage')} Δ {drift.coverageDelta.toFixed(2)} pp · {t('Health score')} Δ{' '}
                {drift.healthDelta.toFixed(2)}
              </p>
              {(
                [
                  ['New findings', drift.added],
                  ['Resolved findings', drift.resolved],
                ] as const
              ).map(([title, items]) => (
                <details key={title}>
                  <summary>
                    {t(title)} · {items.length}
                  </summary>
                  {items.map((f, i) => (
                    <p key={i}>
                      {f.file}:{f.line}:{f.column} · {t(issues[f.issue])} · {f.property} · {f.value}
                    </p>
                  ))}
                </details>
              ))}
            </>
          ) : (
            <p>{t('Save token-baseline.json in the project root and refresh to compare.')}</p>
          )}
          <button
            type="button"
            onClick={() =>
              download({
                name: 'token-baseline.json',
                content: JSON.stringify(a.baseline, null, 2),
              })
            }
          >
            {t('Download current baseline')}
          </button>
        </details>
      )}
      <ComponentExplorer
        compositionGuard={compositionGuard}
        revision={data.organizer.revision}
        summary={s}
        pending={pending}
        done={done}
        editor={editor}
        config={config}
        graph={a?.graph ?? []}
      />
      <TokenHistory
        entries={data.history}
        failed={data.historyError}
        skipped={!!(s.limited || s.skipped || s.error)}
      />
      <div className="dashboard-actions">
        <button type="button" onClick={() => open('discover')}>
          <strong>{t('Discover')}</strong>
          {t('{0} candidates', s.candidates)}
        </button>
        <button type="button" onClick={() => open('analyze')}>
          <strong>{t('Analyze')}</strong>
          {t('{0} similar color groups', s.similar)} · {t('{0} duplicate values', s.duplicates)}
          {s.step ? ' · ' + t('Estimated step · {0}px', s.step) : ''}
        </button>
        <button type="button" onClick={() => open('organize')}>
          <strong>{t('Organize')}</strong>
          {t('{0} scale values', plan.entries.length)} · {t('Draft')} {draft.length}
          {proposal && <em>{t('Review proposal')}</em>}
        </button>
        {a && (
          <>
            <button type="button" onClick={() => open('Audit')}>
              <strong>{t('Audit')}</strong>
              {t('Findings')} · {a.findings}
            </button>
            <button
              type="button"
              disabled={!a.migrations || !a.destinations}
              onClick={() => open('Migrate')}
            >
              <strong>{t('Migrate')}</strong>
              {a.migrations === null
                ? t('Partial scan')
                : a.migrations && !a.destinations
                  ? t('Choose a CSS destination for new definitions.')
                  : t('{0} replacements', a.migrations)}
            </button>
            <button type="button" onClick={() => open('Export')}>
              <strong>{t('Export')}</strong>
              {t('Saved draft · {0} tokens', draft.length)}
            </button>
          </>
        )}
      </div>
      {!!draft.length && (
        <div className="dashboard-levels">
          {(['Primitive', 'Semantic', 'Component'] as const).map((level) => (
            <span key={level}>
              {t(level)} · {draft.filter((d) => d.level === level.toLowerCase()).length}
            </span>
          ))}
        </div>
      )}
      {a && (
        <>
          {a.categories.length > 0 && (
            <section>
              <h3>{t('Coverage by category')}</h3>
              {a.categories.map((row) => (
                <CoverageBar key={row.category} data={row} label={t(labels[row.category])} />
              ))}
            </section>
          )}
          <section>
            <h3>{t('Findings')}</h3>
            {Object.entries(issues).map(([issue, label]) => (
              <button type="button" key={issue} onClick={() => open('Audit', { issue })}>
                {t(label)}
                <strong>{a.issues[issue as keyof typeof issues]}</strong>
              </button>
            ))}
          </section>
          {!!a.hotspots.length && (
            <section>
              <h3>{t('Files with the most findings')}</h3>
              {a.hotspots.map((row) => (
                <button
                  type="button"
                  key={row.file}
                  onClick={() => open('Audit', { file: row.file })}
                >
                  {row.file}
                  <strong>{row.total - row.covered}</strong>
                </button>
              ))}
            </section>
          )}
          <section>
            <button type="button" onClick={() => open('Audit', { components: true })}>
              {t('Component candidates')}
              <strong>
                {a.components}
                {a.componentsLimited ? '+' : ''}
              </strong>
            </button>
          </section>
        </>
      )}
    </fieldset>
  );
}
