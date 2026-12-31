import type { SourcePreviewFile } from '@tenaoshi/core';
import { SourceDiff } from './staged-controls.js';
import type { AuditFilter } from './token-dashboard.js';
import { useEffect, useMemo, useState } from 'react';
import {
  tokenBaseline,
  tokenHealth,
  type Coverage,
  type TokenAudit,
} from '@tenaoshi/token-discovery';
import type { EditorConfig } from '../editor-html.js';
import { detailError, useMessages } from './language.js';
import './token-analysis.css';

export const issues = {
  literal: 'Use a token',
  outside: 'Outside the scale',
  unknown: 'Unregistered variable',
  mismatch: 'Wrong token category',
} as const;
export function CoverageBar({ label, data }: { label: string; data: Coverage }) {
  return (
    <div className="analysis-usage">
      <strong>
        {label} · {data.percent === null ? '—' : data.percent + '%'} ({data.covered}/{data.total})
      </strong>
      <progress aria-label={label} max={data.total || 1} value={data.covered} />
    </div>
  );
}
type ExtractionProps = {
  config: EditorConfig;
  revision: string;
  disabled: boolean;
  pending: (value: boolean) => void;
  done: () => void;
};
export function TokenAuditPanel({
  disabled,
  pending,
  done,
  config,
  revision,
  filter,
}: ExtractionProps & {
  filter?: AuditFilter;
}) {
  const t = useMessages();
  const [report, setReport] = useState<TokenAudit & { snapshot: string }>();
  const [error, setError] = useState('');
  const [issue, setIssue] = useState(filter?.issue ?? '');
  const [file, setFile] = useState(filter?.file ?? '');
  const [components, setComponents] = useState(!!filter?.components);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(config.annotationsUrl!, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'audit-tokens', revision }),
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Audit failed.');
        if (!controller.signal.aborted) setReport(result);
      } catch (reason) {
        if (!controller.signal.aborted) setError(String(reason));
      }
    }
    void load();
    return () => controller.abort();
  }, [config.annotationsUrl, config.token, revision]);
  const health = useMemo(
    () =>
      !report || report.limited || report.skipped || !report.coverage.total
        ? null
        : tokenHealth(tokenBaseline(report)),
    [report],
  );
  if (!report) return <p role="status">{error ? detailError(error) : t('Scanning CSS…')}</p>;
  const matching = report.findings.filter((f) => f.issue === 'literal').length;
  const findings = report.findings.filter(
    (item) => (!issue || item.issue === issue) && (!file || item.file === file),
  );
  return (
    <div className="token-analysis">
      <CoverageBar label={t('Token coverage')} data={report.coverage} />
      {health === null ? (
        <p>{t('Health is unavailable for an empty or incomplete scan.')}</p>
      ) : (
        <details>
          <summary>
            {t('Health · {0}/100', Number(health.toFixed(2)))} · {t('How to improve this score')}
          </summary>
          <p>
            {t(
              'Registered references earn full credit. Matching literals earn half credit. Coverage only counts registered references.',
            )}
          </p>
          <p>{t('CI checks each minimum separately. A minimum of 0 allows a score of 0.')}</p>
          {matching > 0 && (
            <p>
              {t('Review matching literals in Migrate and replace them with the suggested tokens.')}
            </p>
          )}
          {report.findings.length > matching && (
            <p>
              {t(
                'For other findings, check the token category and register missing values in Organize.',
              )}
            </p>
          )}
        </details>
      )}
      {report.governance && (
        <details>
          <summary>
            {t(
              'Policy violations: {0} · waived: {1}',
              report.governance.violations.length,
              report.governance.waived,
            )}
          </summary>
          {report.governance.violations.map((violation, i) => (
            <p key={i}>
              {violation.issue === 'naming'
                ? t('Naming convention') + ' · ' + violation.token
                : violation.issue === 'expired'
                  ? t('Expired exception') +
                    ' · ' +
                    violation.exception.file +
                    ' · ' +
                    violation.exception.token +
                    ' · ' +
                    violation.exception.expires
                  : violation.site.file +
                    ':' +
                    violation.site.line +
                    ' · ' +
                    violation.site.property +
                    ' · ' +
                    violation.token +
                    ' → ' +
                    violation.replacement}
            </p>
          ))}
        </details>
      )}
      <small>{t('Registered references with the right category / static declarations')}</small>
      <details>
        <summary>{t('Coverage by category and file')}</summary>
        {[...report.categories, ...report.files].map((row) => (
          <CoverageBar
            key={'file' in row ? 'file:' + row.file : row.category}
            label={'file' in row ? row.file : row.category}
            data={row}
          />
        ))}
      </details>
      <div className="analysis-sections">
        <button type="button" aria-pressed={!components} onClick={() => setComponents(false)}>
          {t('Findings')} · {report.findings.length}
        </button>
        <button type="button" aria-pressed={components} onClick={() => setComponents(true)}>
          {t('Component candidates')} · {report.components.length}
        </button>
      </div>
      {components ? (
        <>
          <p>{t('Matching JSX elements and variants')}</p>
          {report.componentsLimited && <small>{t('Component scan limit reached.')}</small>}
          {report.components.map((group, i) => (
            <details key={i}>
              <summary>
                {group.sites[0].selector} · {group.signature} × {group.sites.length}
              </summary>
              <ExtractGroup
                config={config}
                revision={revision}
                disabled={disabled}
                pending={pending}
                done={done}
                snapshot={report.snapshot}
                group={i}
                sites={group.sites}
              />
            </details>
          ))}
        </>
      ) : (
        <>
          <label>
            {t('Findings')} · {findings.length}
            <select value={issue} onChange={(e) => setIssue(e.target.value)}>
              <option value="">{t('All rules')}</option>
              {Object.entries(issues).map(([key, label]) => (
                <option key={key} value={key}>
                  {t(label)} · {report.findings.filter((f) => f.issue === key).length}
                </option>
              ))}
            </select>
          </label>
          <select aria-label={t('File')} value={file} onChange={(e) => setFile(e.target.value)}>
            <option value="">{t('All files')}</option>
            {report.files.map((row) => (
              <option key={row.file}>{row.file}</option>
            ))}
          </select>
          {findings.map((f, i) => (
            <div className="analysis-group" key={i}>
              <strong>{t(issues[f.issue])}</strong>
              <small>
                {f.file}:{f.line}:{f.column} · {f.selector}
              </small>
              <code>
                {f.property}: {f.value}
              </code>
              {f.suggestions.length > 0 && <small>→ {f.suggestions.join(', ')}</small>}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function ExtractGroup({
  config,
  revision,
  disabled,
  pending,
  done,
  snapshot,
  group,
  sites,
}: ExtractionProps & {
  snapshot: string;
  group: number;
  sites: TokenAudit['components'][number]['sites'];
}) {
  const t = useMessages();
  const [indices, setIndices] = useState<number[]>([]);
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<{ files: SourcePreviewFile[]; review: string }>();
  const [error, setError] = useState('');
  const [separate, setSeparate] = useState(false);
  const [secondProp, setSecondProp] = useState('size');
  const [secondNames, setSecondNames] = useState(new Map<string, string>());
  const multi = sites[0]?.secondVariant !== undefined;
  const [prop, setProp] = useState('variant');
  const [names, setNames] = useState(new Map<string, string>());
  const variant = sites.some((s) => s.variant !== undefined);
  const values = [...new Set(indices.map((i) => sites[i].variant!))];
  const labels = values.map((value) => names.get(value) ?? '');
  const secondValues = [...new Set(indices.map((i) => sites[i].secondVariant!))];
  const secondLabels = secondValues.map((value) => secondNames.get(value) ?? '');
  const valid =
    !variant ||
    ((!multi ||
      (prop !== secondProp &&
        secondValues.length >= 2 &&
        secondValues.length <= 100 &&
        secondLabels.every((label) => /^[a-z][a-z0-9-]{0,31}$/.test(label)) &&
        new Set(secondLabels).size === secondValues.length)) &&
      values.length >= 2 &&
      values.length <= 100 &&
      labels.every((label) => /^[a-z][a-z0-9-]{0,31}$/.test(label)) &&
      new Set(labels).size === values.length);
  const counts = new Map<string, Set<string | number>>();
  sites.forEach((site, i) => {
    const distinct = counts.get(site.file) ?? new Set<string | number>();
    distinct.add(site.variant ?? i);
    counts.set(site.file, distinct);
  });
  if (multi) {
    const secondByFile = new Map<string, Set<string>>();
    for (const site of sites) {
      const distinct = secondByFile.get(site.file) ?? new Set<string>();
      distinct.add(site.secondVariant!);
      secondByFile.set(site.file, distinct);
    }
    for (const [file, distinct] of secondByFile) if (distinct.size < 2) counts.get(file)!.clear();
  }
  const eligible = [...counts.values()].some((set) => set.size >= 2);
  const file = sites[indices[0]]?.file;
  function reset() {
    setPreview(undefined);
    setError('');
  }
  async function submit() {
    pending(true);
    try {
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'extract-candidate',
          separate,
          second: multi ? { prop: secondProp, labels: secondLabels } : undefined,
          variants: variant ? { prop, labels } : undefined,
          revision,
          snapshot,
          group,
          indices,
          name,
          review: preview?.review,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || 'Extraction failed.');
      if (preview) done();
      else setPreview(result);
    } catch (reason) {
      setError(String(reason));
      setPreview(undefined);
    } finally {
      pending(false);
    }
  }
  return (
    <fieldset className="extract-group" disabled={disabled}>
      {sites.map((s, i) => {
        const location = s.file + ':' + s.line + ':' + s.column;
        return eligible && counts.get(s.file)!.size >= 2 ? (
          <label key={i}>
            <input
              type="checkbox"
              disabled={!!file && file !== s.file}
              checked={indices.includes(i)}
              onChange={(e) => {
                reset();
                setIndices(e.target.checked ? [...indices, i] : indices.filter((n) => n !== i));
              }}
            />
            {location}{' '}
            {variant && (
              <code>
                {s.variant}
                {multi ? ' · ' + s.secondVariant : ''}
              </code>
            )}
          </label>
        ) : (
          <p key={i}>
            {location}{' '}
            {s.variant && (
              <code>
                {s.variant}
                {multi ? ' · ' + s.secondVariant : ''}
              </code>
            )}
          </p>
        );
      })}
      {eligible ? (
        <>
          <p>{t('Select at least two matching elements in one file.')}</p>
          <label>
            {t('React component name')}
            <input
              value={name}
              placeholder="ActionButton"
              maxLength={80}
              onChange={(e) => {
                reset();
                setName(e.target.value);
              }}
            />
          </label>
          {variant && (
            <>
              <label>
                {t('Variant prop')}
                <select
                  aria-label={t('Variant prop')}
                  value={prop}
                  onChange={(e) => {
                    reset();
                    if (multi && e.target.value === secondProp) setSecondProp(prop);
                    setProp(e.target.value);
                  }}
                >
                  {['variant', 'tone', 'size'].map((key) => (
                    <option key={key}>{key}</option>
                  ))}
                </select>
              </label>
              {values.map((value, i) => (
                <label key={value}>
                  {t('Variant name for {0}', value)}
                  <input
                    value={labels[i]}
                    maxLength={32}
                    placeholder={i === 0 ? 'primary' : i === 1 ? 'secondary' : 'option-' + (i + 1)}
                    onChange={(e) => {
                      reset();
                      setNames(new Map(names).set(value, e.target.value));
                    }}
                  />
                </label>
              ))}
              {multi && (
                <>
                  <label>
                    {t('Second variant prop')}
                    <select
                      aria-label={t('Second variant prop')}
                      value={secondProp}
                      onChange={(e) => {
                        reset();
                        setSecondProp(e.target.value);
                      }}
                    >
                      {['variant', 'tone', 'size'].map((key) => (
                        <option key={key} disabled={key === prop}>
                          {key}
                        </option>
                      ))}
                    </select>
                  </label>
                  {secondValues.map((value, i) => (
                    <label key={value}>
                      {secondProp} · {t('Variant name for {0}', value)}
                      <input
                        value={secondLabels[i]}
                        maxLength={32}
                        onChange={(e) => {
                          reset();
                          setSecondNames(new Map(secondNames).set(value, e.target.value));
                        }}
                      />
                    </label>
                  ))}
                </>
              )}
              {!valid && (
                <small>
                  {t(
                    'Select 2–100 distinct values and give each a unique name using lowercase letters, digits or hyphens. Start with a letter.',
                  )}
                </small>
              )}
            </>
          )}
          <label>
            <input
              type="checkbox"
              checked={separate}
              onChange={(e) => {
                reset();
                setSeparate(e.target.checked);
              }}
            />
            {t('Export to a separate file')} {file && name && name + file.slice(-4)}
          </label>
          {error && <p role="alert">{detailError(error)}</p>}
          {preview && <SourceDiff files={preview.files} />}
          <button
            type="button"
            disabled={!valid || indices.length < 2 || !/^[A-Z][A-Za-z0-9_]*$/.test(name)}
            onClick={() => void submit()}
          >
            {t(preview ? 'Apply changes' : 'Review extraction')}
          </button>
        </>
      ) : (
        <small>
          {t(
            variant
              ? 'Select variants from the same file.'
              : 'Extraction requires identical styles in the same file.',
          )}
        </small>
      )}
    </fieldset>
  );
}
