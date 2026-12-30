import type { EditorConfig } from '../editor-html.js';
import { useState, useMemo, useEffect } from 'react';
import {
  componentSnapshot,
  planComponentUpgrades,
  type ComponentUpgradePlan,
  componentCompatibility,
  type ComponentSnapshot,
  designSystemChangelog,
  migrationGuide,
  planCompatibilityCss,
  releaseNotes,
  releaseBundle,
  suggestRelease,
  restoreProject,
  type DesignSystemProject,
  type DesignSystemVersion,
  type TokenPlan,
  type DraftToken,
  type BrandSet,
  type TokenPolicy,
} from '@tenaoshi/token-discovery';
import { TokenDiff } from './token-diff.js';
import { download, downloadArchive } from './token-export.js';
import { useMessages } from './language.js';

const reasons = {
  'removed-export': 'Removed export',
  'removed-prop': 'Removed prop',
  'required-prop': 'Newly required prop',
  'changed-type': 'Changed type',
  'removed-variant': 'Removed variant',
};
export function TokenVersions({
  config,
  revision,
  plan,
  rows,
  brands,
  policy,
  versions,
  modified,
  save,
  change,
}: {
  config: EditorConfig;
  revision: string;
  plan: TokenPlan;
  rows: DraftToken[];
  brands: BrandSet | null;
  policy: TokenPolicy | null;
  versions: DesignSystemVersion[];
  modified: boolean;
  save: (version: string, reviewedSources: string) => Promise<void>;
  change: (tokens: DraftToken[], policy: TokenPolicy | null, brands: BrandSet | null) => void;
}) {
  const t = useMessages();
  const [opened, setOpened] = useState(false);
  const [value, setValue] = useState('');
  const [selection, select] = useState('');
  const [baseline, setBaseline] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState<{ project: DesignSystemProject; base: string }>();
  const current = versions.find((v) => v.version === selection) ?? versions.at(-1);
  const latest = versions.at(-1);
  const [scan, setScan] = useState<{
    revision: string;
    snapshot: string;
    api?: ComponentSnapshot;
    skipped?: DesignSystemVersion['componentApiSkipped'];
  }>();
  const [upgrade, setUpgrade] = useState<{
    reference: unknown;
    snapshot: string;
    plan: ComponentUpgradePlan;
  }>();
  const [override, setOverride] = useState<{ version: string; baseline: unknown }>();
  useEffect(() => {
    setScan(undefined);
    setUpgrade(undefined);
    setOverride(undefined);
    if (!opened) return;
    const abort = new AbortController();
    async function load() {
      try {
        const response = await fetch(config.annotationsUrl!, {
          method: 'POST',
          signal: abort.signal,
          headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'version-contracts' }),
        });
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        if (!abort.signal.aborted) setScan({ ...result, revision });
      } catch (e) {
        if (!abort.signal.aborted) report(e);
      }
    }
    void load();
    return () => abort.abort();
  }, [opened, revision, config.annotationsUrl, config.token]);
  const live = scan?.revision === revision ? scan : undefined;
  const manual = override?.version === latest?.version ? override : undefined;
  const reference = manual?.baseline ?? latest?.componentApi;
  const suggestion = useMemo(
    () =>
      opened && rows.length && !modified && live
        ? suggestRelease(
            { tokens: rows, policy, brands },
            latest,
            reference && live.api ? { baseline: reference, current: live.api } : undefined,
          )
        : null,
    [opened, rows, modified, policy, brands, latest, reference, live],
  );

  const reviewed =
    upgrade && upgrade.reference === reference && upgrade.snapshot === live?.snapshot
      ? upgrade.plan
      : undefined;
  async function componentApi(file?: File, planning = false) {
    reset();
    setBusy(true);

    try {
      if (file && file.size > 8 * 1024 * 1024) throw Error('Invalid file');
      if (file && latest && live?.api) {
        const baseline: unknown = JSON.parse(await file.text());
        componentCompatibility(baseline, live.api);
        setOverride({ version: latest.version, baseline });
        return;
      }
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'component-catalog' }),
      });
      const catalog = await response.json();
      if (!response.ok) throw Error(catalog.error);
      if (planning) {
        if (!live || catalog.snapshot !== live.snapshot)
          throw Error('Source changed. Reopen Versions.');
        setUpgrade({
          reference,
          snapshot: live.snapshot,
          plan: planComponentUpgrades(reference, catalog),
        });
        return;
      }
      const current = componentSnapshot(catalog);
      download({ name: 'component-api.json', content: JSON.stringify(current, null, 2) + '\n' });
    } catch (e) {
      report(e instanceof SyntaxError ? Error('Invalid file') : e);
    } finally {
      setBusy(false);
    }
  }
  const prior = current ? versions.slice(0, versions.indexOf(current)).reverse() : [];
  const previous = prior.find((v) => v.version === baseline) ?? prior[0];
  const base = JSON.stringify([rows, policy, brands, current?.version]);
  function reset() {
    setReview(undefined);
    setError('');
  }
  function report(e: unknown) {
    setError(e instanceof Error ? e.message : 'Invalid file');
  }
  async function create() {
    reset();
    setBusy(true);
    try {
      if (!live) return;
      await save(value.trim(), live.snapshot);
      setOverride(undefined);
      select('');
      setBaseline('');
      setValue('');
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="token-versions"
      onToggle={(e) => {
        if (e.target === e.currentTarget) setOpened(e.currentTarget.open);
      }}
    >
      <summary>
        {t('Versions')} · {versions.length}
      </summary>
      {opened && (
        <fieldset disabled={busy}>
          <small>{t('Snapshots include all brands. The latest 50 are kept.')}</small>
          {live?.skipped && (
            <small>
              {t(
                live.skipped === 'size'
                  ? 'Component API exceeds 256 KiB. Only tokens will be saved.'
                  : 'Incomplete component scan. Only tokens will be saved.',
              )}
            </small>
          )}
          {latest && !latest.componentApi && !manual && (
            <small>{t('No saved component API for this version.')}</small>
          )}
          <div className="organize-tools">
            <button type="button" onClick={() => void componentApi()}>
              {t('Download component API')}
            </button>
            {latest && suggestion && live?.api && (
              <label>
                {t('Compare component API with {0}', latest.version)}
                <input
                  type="file"
                  accept=".json"
                  aria-label={t('Compare component API')}
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (file) void componentApi(file);
                  }}
                />
              </label>
            )}
          </div>
          {suggestion?.compatibility && (
            <details open>
              <summary>
                {t('Component API breaks · {0}', suggestion.compatibility.changes.length)}
              </summary>
              <small>
                {t(
                  manual ? 'Using imported component API' : 'Using saved component API · {0}',
                  latest!.version,
                )}
              </small>
              <ContractChanges result={suggestion.compatibility} />
              {suggestion.compatibility.changes.length > 0 &&
                (reviewed ? (
                  <UpgradeReview plan={reviewed} />
                ) : (
                  <button type="button" onClick={() => void componentApi(undefined, true)}>
                    {t('Plan component upgrades')}
                  </button>
                ))}
              {manual && (
                <button type="button" onClick={() => setOverride(undefined)}>
                  {t('Clear component comparison')}
                </button>
              )}
            </details>
          )}
          {suggestion &&
            (suggestion.bump === 'none' ? (
              <small>
                {suggestion.compatibility
                  ? t('No token changes or detected component breaks since {0}', latest!.version)
                  : t('No changes since {0}', latest!.version)}
              </small>
            ) : (
              <div className="organize-tools">
                <strong>
                  {t('Suggested version')} · {suggestion.version ?? t('Choose manually')}
                </strong>
                <span>
                  {t(
                    '{0} breaking · {1} additions · {2} other',
                    suggestion.breaking,
                    suggestion.additions,
                    suggestion.other,
                  )}
                </span>
                {suggestion.version && (
                  <button
                    type="button"
                    onClick={() => {
                      setValue(suggestion.version!);
                      setError('');
                    }}
                  >
                    {t('Use suggested version')}
                  </button>
                )}
              </div>
            ))}
          <div className="organize-tools">
            <label>
              {t('Version number')}
              <input
                placeholder="1.0.0"
                maxLength={48}
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  setError('');
                }}
              />
            </label>
            <button
              type="button"
              disabled={!live || !rows.length || modified || !value.trim()}
              onClick={() => void create()}
            >
              {t('Create snapshot')}
            </button>
          </div>
          {modified && (
            <small>
              {t('Save your draft and resolve any proposal before creating a snapshot.')}
            </small>
          )}
          {current && (
            <>
              <div className="organize-tools">
                <label>
                  {t('Snapshot')}
                  <select
                    aria-label={t('Snapshot')}
                    value={current.version}
                    onChange={(e) => {
                      select(e.target.value);
                      setBaseline('');
                      reset();
                    }}
                  >
                    {versions
                      .slice()
                      .reverse()
                      .map((v) => (
                        <option key={v.version} value={v.version}>
                          {v.version} · {v.createdAt.slice(0, 10)}
                        </option>
                      ))}
                  </select>
                </label>
                {previous && (
                  <label>
                    {t('Compare with')}
                    <select
                      aria-label={t('Compare with')}
                      value={previous.version}
                      onChange={(e) => {
                        setBaseline(e.target.value);
                        reset();
                      }}
                    >
                      {prior.map((v) => (
                        <option key={v.version}>{v.version}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {!review && (
                <>
                  <ContractHistory current={current} previous={previous} />
                  {!previous && <small>{t('Compared with an empty project')}</small>}
                  <TokenDiff
                    before={previous?.project ?? { tokens: [], policy: null }}
                    after={current.project}
                  />
                  {previous && (
                    <CompatibilityCss
                      key={JSON.stringify([previous.project, current.project])}
                      plan={plan}
                      before={previous.project}
                      after={current.project}
                    />
                  )}
                  <small>
                    {t('Release ZIP includes brands, policy exceptions and saved component paths.')}
                  </small>
                  <div className="organize-actions">
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          downloadArchive(
                            'design-system-' + current.version + '.zip',
                            releaseBundle(
                              versions.slice(0, versions.indexOf(current) + 1),
                              previous?.version,
                            ),
                          );
                        } catch (e) {
                          report(e);
                        }
                      }}
                    >
                      {t('Download release ZIP')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          download(releaseNotes(current, previous));
                        } catch (e) {
                          report(e);
                        }
                      }}
                    >
                      {t('Download release notes')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          download(
                            designSystemChangelog(versions.slice(0, versions.indexOf(current) + 1)),
                          );
                        } catch (e) {
                          report(e);
                        }
                      }}
                    >
                      {t('Download changelog')}
                    </button>
                    {previous && (
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            download(migrationGuide(current, previous));
                          } catch (e) {
                            report(e);
                          }
                        }}
                      >
                        {t('Download migration guide')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        download({
                          name: 'design-system-' + current.version + '.json',
                          content: JSON.stringify(current.project, null, 2) + '\n',
                        })
                      }
                    >
                      {t('Download snapshot')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        reset();
                        try {
                          setReview({
                            project: restoreProject(plan, JSON.stringify(current.project)),
                            base,
                          });
                        } catch (e) {
                          report(e);
                        }
                      }}
                    >
                      {t('Review restore')}
                    </button>
                  </div>
                </>
              )}
              {review && (
                <>
                  {review.base !== base ? (
                    <p role="alert">{t('Draft changed. Review the snapshot again.')}</p>
                  ) : (
                    <>
                      <p>{t('Replace all draft brands with version {0}', current.version)}</p>
                      <TokenDiff
                        before={{ tokens: rows, policy, brands }}
                        after={review.project}
                        expanded
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const p = review.project;
                          change(p.tokens, p.policy, p.version === 2 ? p.brands : null);
                          reset();
                        }}
                      >
                        {t('Restore to draft')}
                      </button>
                    </>
                  )}
                  <button type="button" onClick={reset}>
                    {t('Cancel restore')}
                  </button>
                </>
              )}
            </>
          )}
          {error && <p role="alert">{t(error)}</p>}
        </fieldset>
      )}
    </details>
  );
}

function CompatibilityCss({
  plan,
  before,
  after,
}: {
  plan: TokenPlan;
  before: DesignSystemProject;
  after: DesignSystemProject;
}) {
  const t = useMessages();
  const [mapping, setMapping] = useState<Record<string, string>>({});
  let migration;
  try {
    migration = planCompatibilityCss(plan, before, after);
  } catch {
    return <small>{t('Cannot resolve CSS for these snapshots.')}</small>;
  }
  if (!migration.choices.length) return null;
  const selected = Object.fromEntries(
    migration.choices.flatMap(({ name, targets }) =>
      targets.includes(mapping[name]) ? [[name, mapping[name]]] : [],
    ),
  );
  const file = Object.keys(selected).length ? migration.generate(selected) : null;
  return (
    <details className="token-compatibility">
      <summary>
        {t('Compatibility CSS')} · {Object.keys(selected).length} / {migration.choices.length}
      </summary>
      <small>{t('Map removed variables to the new active brand. Load after tokens.css.')}</small>
      <div className="organize-list">
        {migration.choices.map(({ name, targets }) => (
          <label key={name}>
            <code>{name}</code>
            <select
              aria-label={t('Replacement for {0}', name)}
              disabled={!targets.length}
              value={selected[name] ?? ''}
              onChange={(e) => setMapping({ ...mapping, [name]: e.target.value })}
            >
              <option value="">
                {targets.length ? t('Skip variable') : t('No compatible variable')}
              </option>
              {targets.map((target) => (
                <option key={target}>{target}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {file && <pre>{file.content}</pre>}
      <button type="button" disabled={!file} onClick={() => file && download(file)}>
        {t('Download compatibility CSS')}
      </button>
      <button
        type="button"
        disabled={!file}
        onClick={() =>
          download({ name: 'replacements.json', content: JSON.stringify(selected, null, 2) + '\n' })
        }
      >
        {t('Download CLI replacements')}
      </button>
    </details>
  );
}

function ContractChanges({ result }: { result: ReturnType<typeof componentCompatibility> }) {
  const t = useMessages();
  return (
    <>
      {' '}
      {result.uncheckedProps > 0 && (
        <small>{t('Unchecked prop contracts · {0}', result.uncheckedProps)}</small>
      )}
      <div className="organize-list">
        {result.changes.map(({ component, file, prop, reason, values }, i) => (
          <div key={i}>
            <code>
              {file} · {component}
              {prop && '.' + prop}
            </code>{' '}
            · {t(reasons[reason])} {values?.join(', ')}
          </div>
        ))}
      </div>
    </>
  );
}

function ContractHistory({
  current,
  previous,
}: {
  current: DesignSystemVersion;
  previous?: DesignSystemVersion;
}) {
  const t = useMessages();
  const api = current.componentApi;
  const changes = useMemo(
    () =>
      previous?.componentApi && api ? componentCompatibility(previous.componentApi, api) : null,
    [previous, api],
  );
  if (!api) return <small>{t('No saved component API for this version.')}</small>;
  return (
    <details>
      <summary>{t('Saved component API · {0}', api.components.length)}</summary>
      {changes ? (
        <>
          <strong>{t('Component API breaks · {0}', changes.changes.length)}</strong>
          <ContractChanges result={changes} />
        </>
      ) : (
        previous && <small>{t('No component API for the comparison version.')}</small>
      )}
      <button
        type="button"
        onClick={() =>
          download({
            name: 'component-api-' + current.version + '.json',
            content: JSON.stringify(api, null, 2) + '\n',
          })
        }
      >
        {t('Download saved component API')}
      </button>
    </details>
  );
}

function UpgradeReview({ plan }: { plan: ComponentUpgradePlan }) {
  const t = useMessages();
  return (
    <section className="component-upgrades">
      <h3>{t('Component upgrade plan · {0}', plan.tasks.length)}</h3>
      <button
        type="button"
        onClick={() =>
          download({
            name: 'component-upgrades.json',
            content: JSON.stringify(plan, null, 2) + '\n',
          })
        }
      >
        {t('Download component upgrade plan')}
      </button>
      <div className="organize-list">
        {plan.tasks.slice(0, 50).map((task, i) => (
          <div key={i}>
            <strong>
              {t(reasons[task.reason])} · {task.component}
              {task.prop && '.' + task.prop}
            </strong>
            <code>{task.file}</code>
            <p>{t(task.step)}</p>
            {task.target && (
              <small>
                {t('Expected value')} ·{' '}
                {task.target.values.length ? task.target.values.join(' / ') : task.target.type}
              </small>
            )}
            {task.manualReview && (
              <p>{t('Check imports, dynamic values and unresolved uses manually.')}</p>
            )}
            {task.sites.map(({ file, line, column }, j) => (
              <div key={j}>
                <code>
                  {file}:{line}:{column}
                </code>
              </div>
            ))}
          </div>
        ))}
      </div>
      {plan.tasks.length > 50 && <small>{t('Download the plan for all tasks.')}</small>}
      {plan.callers.some((c) => c.sites.length > 0) && (
        <details>
          <summary>{t('Potential callers')}</summary>
          <small>{t('These references may already be compatible.')}</small>
          <div className="organize-list">
            {plan.callers.map(
              ({ file, component, sites }, i) =>
                sites.length > 0 && (
                  <div key={i}>
                    <strong>
                      {file} · {component}
                    </strong>
                    {sites.map((site, j) => (
                      <div key={j}>
                        <code>
                          {site.file}:{site.line}:{site.column}
                        </code>
                      </div>
                    ))}
                  </div>
                ),
            )}
          </div>
        </details>
      )}
    </section>
  );
}
