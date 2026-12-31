import { tokenImpact, type Branch } from './token-graph.js';
import './token-graph.css';
import { useMemo, useState, useRef, useLayoutEffect, type ReactNode } from 'react';
import { issues } from './token-audit.js';
import type { AuditFilter } from './token-dashboard.js';
import {
  qualityBreakdown,
  designSystemDependencies,
  type ImpactIndex,
  type TokenDashboard,
} from '@tenaoshi/token-discovery';
import { download } from './token-export.js';
import { useMessages } from './language.js';

type Audit = NonNullable<TokenDashboard['audit']>;
type Review = (filter: AuditFilter) => void;
function Quality({ audit, onReview }: { audit: Audit; onReview: Review }) {
  const t = useMessages();
  const quality = useMemo(() => qualityBreakdown(audit), [audit]);
  const [limit, setLimit] = useState(5);
  return (
    <details className="token-history token-quality">
      <summary>{t('Quality improvements')}</summary>
      {!quality ? (
        <p>{t('Requires a complete scan with measurable usage.')}</p>
      ) : !quality.improvements.length ? (
        <p>{t('All measured uses reference valid tokens.')}</p>
      ) : (
        <>
          <p>
            {t(
              'Potential health gains if all findings in each group use valid tokens. Select a group to review in Audit.',
            )}
          </p>
          {quality.improvements
            .slice(0, limit)
            .map(({ file, issue, line, column, count, gain }) => (
              <button
                type="button"
                key={JSON.stringify([file, issue])}
                onClick={() => onReview({ file, issue })}
              >
                <span>
                  {t(issues[issue])} · {count}
                  <small>
                    {file}:{line}:{column}
                  </small>
                </span>
                <strong>{t('+{0} points', gain < 0.1 ? '<0.1' : gain.toFixed(1))}</strong>
              </button>
            ))}
          {quality.improvements.length > limit && (
            <button type="button" onClick={() => setLimit(limit + 10)}>
              {t('Show more improvements')}
            </button>
          )}
        </>
      )}
    </details>
  );
}

export function TokenInsights({
  audit,
  index,
  onReview,
}: {
  audit: Audit;
  index?: ImpactIndex | null;
  onReview: Review;
}) {
  const t = useMessages();
  const [mode, setMode] = useState<'light' | 'dark'>('light');
  const [name, setName] = useState('');
  const { graph, health } = audit;
  const active = useRef<HTMLButtonElement>(null);
  const navigate = useRef(false);
  useLayoutEffect(() => {
    if (navigate.current) active.current?.focus();
    navigate.current = false;
  }, [name]);
  const impact = tokenImpact(graph, name, mode);
  if (!impact) return null;
  const { selected, nodes, root, upstream, cycle, sites, direct, indirect, dependent } = impact;
  const affected = index && designSystemDependencies(index, graph, selected.name, mode);
  function branch(item: Branch): ReactNode {
    const row = nodes.get(item.name);
    const value = row?.[mode]?.value;
    const current = item.name === selected.name;
    return (
      <>
        {row ? (
          <button
            className="graph-node"
            type="button"
            aria-label={item.path}
            aria-current={current ? 'step' : undefined}
            ref={current ? active : undefined}
            onClick={() => {
              if (!current) {
                navigate.current = true;
                setName(item.name);
              }
            }}
          >
            {row.category === 'color' && value && (
              <span
                aria-hidden="true"
                className="token-swatch"
                style={{ backgroundColor: value }}
              />
            )}
            <code>{item.name}</code>
            <span>
              {value ?? '—'} · {row.sites.length}
            </span>
          </button>
        ) : (
          <span className="graph-node">
            {item.name} · {t('External variable')}
          </span>
        )}
        {!!item.children.length && (
          <ul>
            {item.children.map((child) => (
              <li key={child.name}>{branch(child)}</li>
            ))}
          </ul>
        )}
      </>
    );
  }
  return (
    <>
      <details className="token-history">
        <summary>
          {t('Health score')} · {health === null ? '—' : health + ' / 100'}
        </summary>
        <p>
          {t(
            'Registered tokens earn 1 point, matching literals ½ and other findings 0. The score is the percentage of possible points.',
          )}
        </p>
        <p>
          {audit.coverage.covered} × 1 + {audit.issues.literal} × ½ +{' '}
          {audit.findings - audit.issues.literal} × 0
        </p>
        {health === null && <p>{t('Requires a complete scan with measurable usage.')}</p>}
      </details>
      <Quality audit={audit} onReview={onReview} />
      <details className="token-history token-graph">
        <summary>
          {t('Token dependencies')} · {graph.length}
        </summary>
        <label>
          {t('Token dependencies')}{' '}
          <select value={selected.name} onChange={(e) => setName(e.target.value)}>
            {graph.map((row) => (
              <option key={row.name}>{row.name}</option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={mode === 'dark'}
            onChange={(e) => setMode(e.target.checked ? 'dark' : 'light')}
          />
          {t('Dark')}
        </label>
        <p>
          {upstream.join(' → ')} · {selected[mode]?.value ?? '—'}
        </p>
        <h3>
          {t('Dependent tokens')} · {dependent}
        </h3>
        {cycle && <p role="alert">{t('Reference cycle at {0}', cycle)}</p>}
        <div className="token-graph-tree">{branch(root)}</div>
        <h3>
          {t('Potential usage sites across themes')} · {sites.length}
        </h3>
        <p className="token-impact-counts" aria-live="polite">
          {t('Direct uses: {0} · indirect uses: {1}', direct, indirect)}
        </p>
        {affected && <ImpactPanel key={selected.name + ':' + mode} affected={affected} />}
        <div>
          {sites.map((site, i) => (
            <p key={i}>
              {t(site.name === selected.name ? 'Direct use' : 'Indirect use')} · {site.name} ·{' '}
              {site.file}:{site.line}:{site.column}
            </p>
          ))}
        </div>
      </details>
    </>
  );
}

function ImpactPanel({
  affected,
}: {
  affected: NonNullable<ReturnType<typeof designSystemDependencies>>;
}) {
  const t = useMessages();
  const [focus, setFocus] = useState<{ file: string; name: string }>();
  const byId = new Map(affected.components.map((item) => [item.id, item]));
  const active =
    focus && affected.components.find((doc) => doc.name === focus.name && doc.file === focus.file);
  const aliases = new Map(affected.aliases.map((a) => [a.name, a.path]));
  const pathLabel = (path: number[]) => path.map((id) => byId.get(id)!.name).join(' → ');
  const dependencies = active
    ? affected.components.filter((doc) => doc.consumers.includes(active.id))
    : [];
  function inspect(id: number) {
    const doc = byId.get(id)!;
    return (
      <button
        key={id}
        type="button"
        aria-label={t('Inspect impact · {0} · {1}', doc.name, doc.file)}
        onClick={() => setFocus({ file: doc.file, name: doc.name })}
      >
        {doc.name} · {doc.file}:{doc.line}:{doc.column}
      </button>
    );
  }
  return (
    <details className="token-impact-components">
      <summary>{t('Component impact · {0}', affected.components.length)}</summary>
      {affected.limited && <p>{t('Partial scan')}</p>}
      <button
        type="button"
        onClick={() =>
          download({
            name: 'design-dependencies.json',
            content: JSON.stringify(affected, null, 2) + '\n',
          })
        }
      >
        {t('Download dependency graph')}
      </button>
      {active ? (
        <div className="impact-detail">
          <button type="button" onClick={() => setFocus(undefined)}>
            {t('All affected components')}
          </button>
          <h4>
            {active.name} · {active.file}:{active.line}:{active.column}
          </h4>
          {active.tokens.map((name) => (
            <code key={name}>{aliases.get(name)}</code>
          ))}
          <p>{pathLabel(active.path)}</p>
          {affected.sites
            .filter((s) => s.owner === active.id)
            .map((s, i) => (
              <p key={i}>
                {s.name} · {s.file}:{s.line}:{s.column}
              </p>
            ))}
          {!!dependencies.length && (
            <>
              <h4>{t('Affected dependencies')}</h4>
              {dependencies.map((doc) => inspect(doc.id))}
            </>
          )}
          <h4>{t('Consuming components · {0}', active.consumers.length)}</h4>
          {active.consumers.map(inspect)}
          <h4>{t('Usage locations · {0}', active.uses?.length ?? 0)}</h4>
          <ul className="organize-list">
            {active.uses?.map(({ file, line, column }, i) => (
              <li key={i}>
                {file}:{line}:{column}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        affected.components.length > 0 && (
          <ol className="organize-list">
            {affected.components.map(({ id, tokens, path }) => (
              <li key={id}>
                <code>{tokens.join(', ')}</code>
                <div>{pathLabel(path)}</div>
                {inspect(id)}
              </li>
            ))}
          </ol>
        )
      )}
      {!!affected.unattributed && (
        <p>{t('Sites without a resolved JSX owner · {0}', affected.unattributed)}</p>
      )}
      <h4>{t('Source and usage files · {0}', affected.files.length)}</h4>
      <ul className="organize-list">
        {affected.files.map((file) => (
          <li key={file}>{file}</li>
        ))}
      </ul>
    </details>
  );
}
