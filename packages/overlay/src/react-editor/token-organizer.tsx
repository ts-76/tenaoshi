import { TokenScaffold } from './token-scaffold.js';
import type { EditorConfig } from '../editor-html.js';
import type { DesignSystemVersion } from '@tenaoshi/token-discovery';
import { TokenVersions } from './token-versions.js';
import { BrandComparison } from './brand-comparison.js';
import { TokenRefactorPanel } from './token-refactor.js';
import { TokenBrands } from './token-brands.js';
import { TokenProject } from './token-project.js';
import { FigmaReconcile } from './figma-reconcile.js';
import { ThemePreview } from './theme-preview.js';
import type { EditorSession } from './session.js';
import type { BrandSet, TokenPolicy } from '@tenaoshi/token-discovery';
import { TokenDiff } from './token-diff.js';
import { TokenExplorer } from './token-explorer.js';
import { TokenSetup, ValueEditor } from './token-setup.js';
import { draftEntries } from '@tenaoshi/token-discovery';
import { useRef, useState } from 'react';
import type { DraftToken, ScaleEntry, ScaleKind, TokenPlan } from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';
import './token-organizer.css';

export type Organizer = {
  workspaceProject?: string | null;
  versions: DesignSystemVersion[];
  plan: TokenPlan;
  revision: string;
  draft: DraftToken[];
  proposal: DraftToken[] | null;
  policy: TokenPolicy | null;
  brands: BrandSet | null;
};

function Swatch({ entry }: { entry?: ScaleEntry }) {
  if (entry?.category === 'color')
    return <span className="token-swatch" style={{ backgroundColor: entry.value }} />;
  return null;
}

export function TokenOrganizer({
  modified,
  config,
  setPending,
  update,
  disabled,
  brands,
  setBrands,
  editor,
  policy,
  setPolicy,
  data,
  rows,
  change,
  pending,
  start = false,
  reject,
}: {
  modified: boolean;
  config: EditorConfig;
  setPending: (busy: boolean) => void;
  update: (data: Organizer) => void;
  disabled: boolean;
  editor: EditorSession;
  setBrands: (value: BrandSet | null) => void;
  policy: TokenPolicy | null;
  brands: BrandSet | null;
  setPolicy: (value: TokenPolicy | null) => void;
  data: Organizer;
  rows: DraftToken[];
  change: (tokens: DraftToken[]) => void;
  pending: boolean;
  start?: boolean;
  reject: () => void;
}) {
  const t = useMessages();
  const importFormat = useRef<HTMLSelectElement>(null);
  const { entries } = data.plan;
  const [category, setCategory] = useState<ScaleKind>(entries[0]?.category ?? 'color');
  const [view, setView] = useState<'scales' | 'draft' | 'explorer'>(
    rows.length ? 'draft' : 'scales',
  );
  const [query, setQuery] = useState('');
  const [selected, select] = useState(rows[0]?.id);
  const current = rows.find((row) => row.id === selected) ?? rows[0];
  const levels = { primitive: t('Primitive'), semantic: t('Semantic'), component: t('Component') };
  const categories: Record<ScaleKind, string> = {
    color: t('Colors'),
    spacing: t('Spacing'),
    radius: t('Corner radius'),
    typography: t('Typography'),
    'font-size': t('Font size'),
    'font-weight': t('Font weight'),
    'line-height': t('Line height'),
  };
  const byKey = draftEntries(data.plan, rows);
  const byId = new Map(rows.map((row) => [row.id, row]));
  function resolve(token: DraftToken, dark = false) {
    let row: DraftToken | undefined = token;
    for (let i = 0; row && i < 3; i++) {
      const key: string = (dark && row.dark) || row.light;
      if (row.level === 'primitive') return byKey.get(key);
      row = byId.get(key);
    }
  }
  function append(next: DraftToken[], level: DraftToken['level'], light: string, base: string) {
    let index = next.length;
    while (next.some((row) => row.id === 't' + index)) index++;
    const id = 't' + index;
    let name = base.slice(0, 64);
    for (let i = 2; next.some((row) => row.name === name); i++) name = base.slice(0, 57) + '-' + i;
    next.push({ id, name, light, level });
    return id;
  }
  function add(level: DraftToken['level'], light: string, base: string) {
    const next = [...rows];
    select(append(next, level, light, base));
    change(next);
    setView('draft');
  }
  function addScale() {
    const next = [...rows];
    for (const e of available) append(next, 'primitive', e.key, e.suggested);
    select(next[rows.length].id);
    change(next);
    setView('draft');
  }
  function edit(patch: Partial<DraftToken>) {
    change(rows.map((row) => (row.id === current.id ? { ...row, ...patch } : row)));
  }
  const entry = current && resolve(current);
  const variants =
    current?.level === 'primitive'
      ? [...byKey.values()]
          .filter((e) => !entry || e.category === entry.category)
          .map((e) => [e.key, e.value])
      : rows
          .filter(
            (row) =>
              row.level === (current?.level === 'semantic' ? 'primitive' : 'semantic') &&
              (!entry || resolve(row)?.category === entry.category),
          )
          .map((row) => [row.id, row.name]);
  const similar =
    current?.level === 'primitive' && entry?.group
      ? entries.filter(
          (e) =>
            e.group === entry.group &&
            e.key !== entry.key &&
            e.category === entry.category &&
            (entry.category !== 'spacing' || entry.key === entry.group),
        )
      : [];
  const merged = new Set(rows.flatMap((row) => row.merge ?? []));
  const inUse = (key: string) => rows.some((row) => row.light === key || row.dark === key);
  const filtered = entries.filter(
    (e) =>
      e.category === category &&
      [e.value, e.suggested, ...e.existing].some((v) =>
        v.toLowerCase().includes(query.toLowerCase()),
      ),
  );
  const atLimit = rows.length >= 200;
  const added = (key: string) => rows.some((row) => row.light === key);
  const available = filtered.filter((e) => !merged.has(e.key) && !added(e.key));
  const savedRows =
    (brands?.active ?? 'Default') === (data.brands?.active ?? 'Default')
      ? data.draft
      : (data.brands?.others.find((row) => row.name === brands?.active)?.tokens ?? []);
  const removed = savedRows.filter((row) => !byId.has(row.id));
  function loadBrand(
    tokens: DraftToken[],
    nextPolicy: TokenPolicy | null,
    nextBrands: BrandSet | null,
  ) {
    setBrands(nextBrands);
    setPolicy(nextPolicy);
    change(tokens);
    select(tokens.find((r) => !byId.has(r.id))?.id ?? tokens[0]?.id);
    setView('draft');
  }
  async function submit(body: object) {
    if (disabled || pending) throw Error('Editor unavailable.');
    setPending(true);
    try {
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, revision: data.revision }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || 'Could not load tokens.');
      return result;
    } finally {
      setPending(false);
    }
  }
  return (
    <fieldset disabled={pending} className="token-organizer">
      {data.proposal && (
        <div className="organize-actions">
          <strong>{t('MCP proposal · {0} tokens', data.proposal.length)}</strong>
          <button
            type="button"
            disabled={modified}
            onClick={() => {
              change(data.proposal!);
              select(data.proposal![0].id);
              setView('draft');
            }}
          >
            {t('Review proposal')}
          </button>
          <button type="button" disabled={modified} onClick={reject}>
            {t('Reject proposal')}
          </button>
        </div>
      )}
      {modified && removed.length > 0 && (
        <p>{t('Removed from draft: {0}', removed.map((row) => row.name).join(', '))}</p>
      )}
      <fieldset disabled={!!data.proposal && !modified}>
        <TokenBrands
          plan={data.plan}
          brands={brands}
          rows={rows}
          policy={policy}
          change={loadBrand}
        />
        <TokenVersions
          config={config}
          revision={data.revision}
          plan={data.plan}
          rows={rows}
          brands={brands}
          policy={policy}
          versions={data.versions}
          modified={modified || !!data.proposal || disabled}
          save={async (version, reviewedSources) => {
            const { versions } = await submit({
              action: 'save-token-version',
              reviewedSources,
              version,
              previous: data.versions.at(-1)?.version ?? null,
            });
            update({ ...data, versions });
          }}
          change={loadBrand}
        />
        <BrandComparison rows={rows} policy={policy} brands={brands} />
        <TokenProject
          importFormat={importFormat}
          workspace={config.workspaceId}
          workspaceProject={data.workspaceProject}
          plan={data.plan}
          brands={brands}
          rows={rows}
          policy={policy}
          change={loadBrand}
        />
        {rows.length > 0 && (
          <TokenRefactorPanel
            writeback={
              modified || data.proposal || disabled
                ? undefined
                : async (operation, review) => {
                    const result = await submit({ action: 'writeback-tokens', operation, review });
                    if (result.applied) {
                      update(result.organizer);
                      const draft = result.draft;
                      loadBrand(draft.tokens, draft.policy, draft.brands ?? null);
                    }
                    return result;
                  }
            }
            key={brands?.active ?? 'Default'}
            plan={data.plan}
            rows={rows}
            policy={policy}
            brands={brands}
            change={loadBrand}
          />
        )}
        {rows.length > 0 && (
          <FigmaReconcile
            plan={data.plan}
            rows={rows}
            policy={policy}
            brands={brands}
            change={loadBrand}
          />
        )}
        <ThemePreview editor={editor} plan={data.plan} rows={rows} />
        <TokenScaffold />
        <TokenSetup
          openImport={() => {
            const format = importFormat.current;
            const panel = format?.closest('details');
            if (!format || !panel) return;
            panel.open = true;
            format.focus({ preventScroll: true });
            format.scrollIntoView({ block: 'center' });
          }}
          start={start}
          plan={data.plan}
          rows={rows}
          apply={(next) => {
            select(next[rows.length].id);
            change(next);
            setView('draft');
          }}
        />
        <div className="organize-actions">
          <button type="button" aria-pressed={view === 'scales'} onClick={() => setView('scales')}>
            {t('Scales')} · {entries.length}
          </button>
          <button type="button" aria-pressed={view === 'draft'} onClick={() => setView('draft')}>
            {t('Draft')} · {rows.length}
          </button>
          <button
            type="button"
            aria-pressed={view === 'explorer'}
            onClick={() => setView('explorer')}
          >
            {t('Visual explorer')}
          </button>
          {modified && (
            <button
              type="button"
              onClick={() => {
                change(data.draft);
                setPolicy(data.policy);
                setBrands(data.brands);
              }}
            >
              {t('Discard changes')}
            </button>
          )}
        </div>
        {modified && (
          <TokenDiff
            before={{ tokens: data.draft, policy: data.policy, brands: data.brands }}
            after={{ tokens: rows, policy, brands }}
          />
        )}
        {view === 'explorer' ? (
          <TokenExplorer
            entries={entries}
            rows={rows}
            categories={categories}
            resolve={resolve}
            add={(e) => add('primitive', e.key, e.suggested)}
            open={(id) => {
              select(id);
              setView('draft');
            }}
          />
        ) : view === 'scales' ? (
          <>
            <div className="organize-tools">
              <select
                aria-label={t('Token category')}
                value={category}
                onChange={(event) => {
                  setCategory(event.target.value as ScaleKind);
                  setQuery('');
                }}
              >
                {Object.entries(categories).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label} · {entries.filter((e) => e.category === key).length}
                  </option>
                ))}
              </select>
              <input
                type="search"
                aria-label={t('Filter tokens')}
                placeholder={t('Filter tokens')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            {available.length > 1 && (
              <div className="organize-actions">
                <button
                  type="button"
                  disabled={rows.length + available.length > 200}
                  onClick={addScale}
                >
                  {t('Add all matching values ({0})', available.length)}
                </button>
                {rows.length + available.length > 200 && (
                  <small>{t('Filter to fit the 200-token limit.')}</small>
                )}
              </div>
            )}
            {category === 'spacing' && data.plan.step && (
              <p>{t('Estimated step · {0}px', data.plan.step)}</p>
            )}
            {!filtered.length && <p>{t('No matching styles.')}</p>}
            {filtered.map((e) => (
              <div key={e.key} className="scale-line">
                <div>
                  <Swatch entry={e} />
                  <strong>{e.value}</strong> · {e.suggested}
                  <small>
                    {e.example} · {t('{0} occurrences', e.count)}
                  </small>
                  {e.group && (
                    <small>
                      {e.category === 'spacing' ? t('Spacing') : t('Similar colors')} · {e.group}
                    </small>
                  )}
                  {e.existing.length > 1 && <small>{e.existing.join(', ')}</small>}
                </div>
                <button
                  type="button"
                  disabled={atLimit || merged.has(e.key) || added(e.key)}
                  onClick={() => add('primitive', e.key, e.suggested)}
                >
                  {added(e.key) || merged.has(e.key) ? t('In draft') : t('Add primitive')}
                </button>
              </div>
            ))}
          </>
        ) : !current ? (
          <p>{t('Choose a value from Scales to start.')}</p>
        ) : (
          <div className="organize-body">
            <div className="organize-list">
              {(['primitive', 'semantic', 'component'] as const).map((level) => (
                <section key={level}>
                  <strong>{levels[level]}</strong>
                  {rows
                    .filter((row) => row.level === level)
                    .map((row) => (
                      <button
                        type="button"
                        key={row.id}
                        aria-pressed={row.id === current.id}
                        onClick={() => select(row.id)}
                      >
                        <Swatch entry={resolve(row)} />
                        {row.name || '–'}
                      </button>
                    ))}
                </section>
              ))}
            </div>
            <div className="organize-fields">
              <label>
                {t('Token name')}
                <input
                  maxLength={64}
                  value={current.name}
                  onChange={(event) => edit({ name: event.target.value })}
                />
              </label>
              {entry && (
                <small>
                  {categories[entry.category]} · {entry.example}
                </small>
              )}
              {(['light', 'dark'] as const).map((mode) => (
                <div key={mode}>
                  <label>
                    <span>
                      <Swatch entry={resolve(current, mode === 'dark')} />
                      {t(mode === 'light' ? 'Light' : 'Dark')} ·{' '}
                      {resolve(current, mode === 'dark')?.value ?? t('Missing value')}
                    </span>
                    <select
                      aria-label={t(mode === 'light' ? 'Light' : 'Dark')}
                      value={current[mode] ?? ''}
                      onChange={(event) =>
                        edit({
                          [mode]: event.target.value || undefined,
                          ...(mode === 'light' ? { merge: undefined } : {}),
                        })
                      }
                    >
                      {mode === 'dark' && <option value="">{t('Use light reference')}</option>}
                      {current[mode] && !variants.some(([key]) => key === current[mode]) && (
                        <option disabled value={current[mode]}>
                          {t('Missing value')}
                        </option>
                      )}
                      {variants.map(([key, label]) => (
                        <option key={key} value={key} disabled={merged.has(key)}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {current.level === 'primitive' && resolve(current, mode === 'dark') && (
                    <ValueEditor
                      key={current.id + resolve(current, mode === 'dark')!.key}
                      entry={resolve(current, mode === 'dark')!}
                      mode={t(mode === 'light' ? 'Light' : 'Dark')}
                      edit={(key) =>
                        edit({ [mode]: key, ...(mode === 'light' ? { merge: undefined } : {}) })
                      }
                    />
                  )}
                </div>
              ))}
              {current.level === 'primitive' && entry?.roles?.length && (
                <div className="role-suggestions">
                  <strong>{t('Suggested semantic tokens')}</strong>
                  {entry.roles.map((role) => (
                    <button
                      key={role.name}
                      type="button"
                      disabled={
                        atLimit ||
                        rows.some((row) => row.name === role.name) ||
                        entries.some((e) => e.existing.includes(role.name))
                      }
                      onClick={() => add('semantic', current.id, role.name)}
                    >
                      <code>
                        {role.name} · {role.count}
                      </code>
                      <small>{role.example}</small>
                    </button>
                  ))}
                </div>
              )}
              {!!current.merge?.length && (
                <button type="button" onClick={() => edit({ merge: undefined })}>
                  {t('Clear merge choices')}
                </button>
              )}
              {entry && similar.length > 0 && (
                <div>
                  <strong>{t('Merge into {0}', entry.value)}</strong>
                  {similar.map((e) => (
                    <label className="merge-choice" key={e.key}>
                      <input
                        type="checkbox"
                        disabled={
                          inUse(e.key) || (merged.has(e.key) && !current.merge?.includes(e.key))
                        }
                        checked={!!current.merge?.includes(e.key)}
                        onChange={(event) =>
                          edit({
                            merge: event.target.checked
                              ? [...(current.merge ?? []), e.key]
                              : current.merge?.filter((key) => key !== e.key),
                          })
                        }
                      />
                      <Swatch entry={e} />
                      {e.value} → {entry.value} · {e.count}
                    </label>
                  ))}
                </div>
              )}
              <div className="organize-actions">
                {current.level !== 'component' && (
                  <button
                    type="button"
                    disabled={atLimit || !entry}
                    onClick={() =>
                      add(
                        current.level === 'primitive' ? 'semantic' : 'component',
                        current.id,
                        (current.level === 'primitive' ? '--role-' : '--component-') +
                          current.name.slice(2),
                      )
                    }
                  >
                    {t(
                      current.level === 'primitive' ? 'Add semantic token' : 'Add component token',
                    )}
                  </button>
                )}
                <button
                  type="button"
                  disabled={inUse(current.id)}
                  onClick={() => change(rows.filter((row) => row.id !== current.id))}
                >
                  {t('Remove')}
                </button>
              </div>
            </div>
          </div>
        )}
      </fieldset>
    </fieldset>
  );
}
