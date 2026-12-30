import { useState } from 'react';
import {
  exportProject,
  exportRegistry,
  restoreRegistry,
  registryKey,
  registryByteLimit,
  compareRegistry,
  restoreProject,
  type ProjectSnapshot,
  type TokenPlan,
} from '@tenaoshi/token-discovery';
import { registry, type RegistryEntry } from './registry.js';
import { detailError, useMessages } from './language.js';
import { TokenDiff } from './token-diff.js';
import { download } from './token-export.js';

export function DesignRegistry({
  workspace,
  plan,
  draft,
  read,
  apply,
}: {
  workspace: string;
  plan: TokenPlan;
  draft: ProjectSnapshot;
  read: (file: File) => Promise<string>;
  apply: (project: ProjectSnapshot) => void;
}) {
  const t = useMessages();
  const [incoming, stage] = useState<ReturnType<typeof compareRegistry>>([]);
  const [selected, pick] = useState<string[]>([]);
  const chosen = incoming.filter((row) => selected.includes(row.name));
  const additions = chosen.filter((row) => !row.previous).length;
  const updating = chosen.some((row) => row.previous);
  const [entries, setEntries] = useState<RegistryEntry[]>([]);
  const [name, setName] = useState('');
  const [selection, select] = useState('');
  const [from, setFrom] = useState('');
  // The browser opens details before dispatching toggle. Keep inputs locked until loading starts.
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const active = entries.find((row) => row.name === selection) ?? entries[0];
  const previous = entries.find((row) => row.name === from && row !== active);
  function reset() {
    stage([]);
    pick([]);
    setConfirm(false);
    setError('');
  }
  function share() {
    reset();
    try {
      download(
        exportRegistry(
          plan,
          entries.map(({ name, content }) => ({ name, project: JSON.parse(content) })),
        ),
      );
    } catch (e) {
      setError(detailError(String(e)));
    }
  }
  async function run(action?: 'add' | 'remove' | 'review' | 'import', file?: File) {
    reset();
    setBusy(true);
    try {
      if (action === 'review' && file) {
        if (file.size > registryByteLimit) throw Error('Invalid design system registry.');
        const systems = restoreRegistry(plan, await file.text());
        const local = await registry(workspace);
        const keys = new Set(systems.map((row) => registryKey(row.name)));
        const previous = local
          .filter((row) => keys.has(registryKey(row.name)))
          .map(({ name, content }) => ({ name, project: restoreProject(plan, content) }));
        setEntries(local);
        stage(compareRegistry(previous, systems));
        return;
      }
      const replace = entries.filter((entry) =>
        chosen.some((row) => row.previous?.name === entry.name),
      );
      const imported = (action === 'import' ? chosen : []).map(({ name, project, previous }) => ({
        name: previous?.name ?? name,
        content: JSON.stringify(project),
        savedAt: new Date().toISOString(),
      }));
      const add =
        action === 'add'
          ? {
              name: name.trim(),
              savedAt: new Date().toISOString(),
              content: file
                ? JSON.stringify(restoreProject(plan, await read(file)))
                : JSON.stringify(
                    JSON.parse(
                      exportProject(plan, draft.tokens, draft.policy, draft.brands).content,
                    ),
                  ),
            }
          : undefined;
      const next = await registry(
        workspace,
        action === 'import'
          ? { imported, replace }
          : add
            ? { add }
            : action === 'remove' && active
              ? { remove: active }
              : undefined,
      );
      setEntries(next);
      select(
        (current) =>
          imported[0]?.name ??
          add?.name ??
          (next.some((row) => row.name === current) ? current : (next[0]?.name ?? '')),
      );
      setFrom('');
      if (add) setName('');
    } catch (e) {
      setError(detailError(String(e)));
    } finally {
      setBusy(false);
    }
  }
  let target: ProjectSnapshot | undefined, source: ProjectSnapshot | undefined;
  let invalid = '';
  if (active) {
    try {
      target = restoreProject(plan, active.content);
      source = previous ? restoreProject(plan, previous.content) : draft;
    } catch (e) {
      invalid = detailError(String(e));
    }
  }
  return (
    <details
      className="design-registry"
      onToggle={(e) => {
        if (e.target !== e.currentTarget) return;
        setOpen(e.currentTarget.open);
        if (!e.currentTarget.open) {
          setEntries([]);
          reset();
        } else if (!busy) void run();
      }}
    >
      <summary>{t('Design system registry')}</summary>
      <fieldset disabled={!open || busy}>
        <p>{t('Stored in this browser for this workspace, including brands and policies.')}</p>
        <div className="organize-tools">
          <label>
            {t('Registry name')}
            <input
              maxLength={64}
              value={name}
              onChange={(e) => {
                reset();
                setName(e.target.value);
              }}
            />
          </label>
          <button
            type="button"
            disabled={!name.trim() || !draft.tokens.length}
            onClick={() => void run('add')}
          >
            {t('Register draft')}
          </button>
          <label>
            {t('Register project file')}
            <input
              type="file"
              accept=".json"
              disabled={!name.trim()}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void run('add', file);
              }}
            />
          </label>
        </div>
        <details
          onToggle={(e) => {
            if (e.target === e.currentTarget && !e.currentTarget.open) reset();
          }}
        >
          <summary>{t('Share registry')}</summary>
          <p>{t('The file includes all registered systems, brands, policy paths and reasons.')}</p>
          <div className="organize-tools">
            <button type="button" disabled={!entries.length} onClick={share}>
              {t('Download registry')}
            </button>
            <label>
              {t('Review registry file')}
              <input
                type="file"
                accept=".json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void run('review', file);
                }}
              />
            </label>
          </div>
          {incoming.length > 0 && (
            <>
              {incoming.map(({ name, project, previous, status }) => {
                if (status === 'unchanged')
                  return (
                    <label key={name}>
                      <input type="checkbox" aria-label={name} disabled />
                      {name} · {t('Unchanged registration')}
                    </label>
                  );
                const choice = (
                  <label>
                    <input
                      type="checkbox"
                      aria-label={name}
                      checked={selected.includes(name)}

                      onChange={(e) =>
                        pick(
                          e.target.checked
                            ? [...selected, name]
                            : selected.filter((n) => n !== name),
                        )
                      }
                    />
                    {previous ? t('Replace registration · {0}', previous.name) : name} ·{' '}
                    {t('{0} tokens', project.tokens.length)}
                  </label>
                );
                if (status === 'update' && previous)
                  return (
                    <section key={name} className="registry-update">
                      <strong>{t('Registry update · {0}', name)}</strong>
                      <TokenDiff before={previous.project} after={project} expanded />
                      {choice}
                    </section>
                  );
                return <div key={name}>{choice}</div>;
              })}
              {entries.length + additions > 20 && (
                <p role="alert">{t('Select up to {0} more systems.', 20 - entries.length)}</p>
              )}
              <div className="organize-actions">
                <button
                  type="button"
                  disabled={!selected.length || entries.length + additions > 20}
                  onClick={() => void run('import')}
                >
                  {updating ? t('Apply selected registry updates') : t('Import selected systems')}
                </button>
                <button type="button" onClick={reset}>
                  {t('Cancel')}
                </button>
              </div>
            </>
          )}
        </details>
        {error && <p role="alert">{error}</p>}
        {active && (
          <>
            <div className="organize-tools">
              <label>
                {t('Registered system')}
                <select
                  aria-label={t('Registered system')}
                  value={active.name}
                  onChange={(e) => {
                    reset();
                    select(e.target.value);
                    setFrom('');
                  }}
                >
                  {entries.map((row) => (
                    <option key={row.name} value={row.name}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('Compare from')}
                <select
                  aria-label={t('Compare from')}
                  value={previous?.name ?? ''}
                  onChange={(e) => {
                    reset();
                    setFrom(e.target.value);
                  }}
                >
                  <option value="">{t('Current draft')}</option>
                  {entries
                    .filter((row) => row !== active)
                    .map((row) => (
                      <option key={row.name} value={row.name}>
                        {row.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <p>
              {new Date(active.savedAt).toLocaleString()} · {entries.length}/20
            </p>
            {invalid ? (
              <p role="alert">{invalid}</p>
            ) : (
              target && source && <TokenDiff expanded before={source} after={target} />
            )}
            <div className="organize-actions">
              {previous ? (
                <button
                  type="button"
                  onClick={() => {
                    reset();
                    setFrom('');
                  }}
                >
                  {t('Review registered system')}
                </button>
              ) : (
                target && (
                  <button
                    type="button"
                    onClick={() => {
                      reset();
                      if (target) apply(target);
                    }}
                  >
                    {t('Apply registered system to draft')}
                  </button>
                )
              )}
              <button
                type="button"
                onClick={() => download({ name: 'design-system.json', content: active.content })}
              >
                {t('Download registered system')}
              </button>
              {confirm ? (
                <>
                  <button type="button" onClick={() => void run('remove')}>
                    {t('Confirm removal')}
                  </button>
                  <button type="button" onClick={reset}>
                    {t('Cancel')}
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setConfirm(true)}>
                  {t('Remove registration')}
                </button>
              )}
            </div>
          </>
        )}
      </fieldset>
    </details>
  );
}
