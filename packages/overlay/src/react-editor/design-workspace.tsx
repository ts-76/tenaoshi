import { useState } from 'react';
import type { ComponentCatalog, SavedMigrationPlan } from '@tenaoshi/token-discovery';
import type { EditorConfig } from '../editor-html.js';
import { useMessages, detailError } from './language.js';

type Checkpoint = {
  hasTokens: boolean;
  reviewed: number;
  tasks: number;
  rules?: SavedMigrationPlan['rules'];
  id: string;
  savedAt: string;
  inventory: { file: string; name: string; uses: number }[];
  limited: boolean;
};
type Workspace = Checkpoint & {
  history: Checkpoint[];
  plan: SavedMigrationPlan;
};
export type WorkspaceProps = {
  config: EditorConfig;
  revision: string;
  snapshot: string;
  workspace: Workspace | null;
};
export function DesignWorkspace({
  context,
  catalog,
  current,
  onSaved,
}: {
  context: WorkspaceProps;
  catalog: ComponentCatalog;
  current: SavedMigrationPlan;
  onSaved: (saved: Workspace) => void;
}) {
  const t = useMessages();
  const saved = context.workspace;
  const [selection, select] = useState('');
  const selected = saved?.history.find((item) => item.id === selection) ?? saved;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { config, revision, snapshot } = context;
  async function save(restore?: string) {
    setBusy(true);
    setError('');
    try {
      const reviewed = current.tasks.flatMap(({ reviewed, ...task }) =>
        reviewed ? [JSON.stringify(task)] : [],
      );
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(restore
            ? { action: 'restore-design-workspace', restore }
            : { action: 'save-design-workspace', rules: current.rules, reviewed }),
          snapshot,
          revision,
          previous: saved?.id ?? null,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);

      select('');
      onSaved(result);
    } catch (e) {
      setError(detailError(String(e)));
    } finally {
      setBusy(false);
    }
  }
  const key = (item: { file: string; name: string }) => JSON.stringify([item.file, item.name]);
  const active = new Map(catalog.components.map((doc) => [key(doc), doc.uses.length]));
  const prior = new Map(selected?.inventory.map((doc) => [key(doc), doc.uses]));
  const changed = catalog.components.filter((doc) => active.get(key(doc)) !== prior.get(key(doc)));
  const missing = selected?.inventory.filter((doc) => !active.has(key(doc))) ?? [];
  return (
    <section className="design-workspace">
      <strong>{t('Design system workspace')}</strong>
      {saved && selected && (
        <>
          <p role="status">
            {t('Saved workspace · {0}', new Date(saved.savedAt).toLocaleString())}
          </p>
          {saved.history.length > 0 && (
            <label>
              {t('Workspace history')}
              <select
                disabled={busy}
                value={selected.id}
                onChange={(event) => {
                  select(event.target.value);
                  setError('');
                }}
              >
                {[saved, ...saved.history].map((item, index) => (
                  <option key={item.id} value={item.id}>
                    #{saved.history.length + 1 - index} · {new Date(item.savedAt).toLocaleString()}{' '}
                    · {item.hasTokens ? t('With tokens') : t('Without tokens')}
                  </option>
                ))}
              </select>
            </label>
          )}
          {selected !== saved && (
            <>
              <p>
                {t(
                  'Reviewed tasks · {0}/{1} → {2}/{3}',
                  selected.reviewed,
                  selected.tasks,
                  current.tasks.filter((item) => item.reviewed).length,
                  current.tasks.length,
                )}
              </p>
              <details>
                <summary>{t('Saved component rules')}</summary>
                <pre>{JSON.stringify(selected.rules, null, 2)}</pre>
              </details>
              <p>
                {t(
                  'Restoring creates a new checkpoint. The token draft and source files stay unchanged.',
                )}
              </p>
              <button type="button" disabled={busy} onClick={() => void save(selected.id)}>
                {t('Restore as latest workspace')}
              </button>
            </>
          )}
          <details>
            <summary>{t('Component inventory · {0}', selected.inventory.length)}</summary>
            {(selected.limited || catalog.limited || catalog.skipped > 0) && (
              <p>{t('Partial scan')}</p>
            )}
            <ul className="organize-list">
              {changed.map((doc) => (
                <li key={key(doc)}>
                  {doc.name} · {doc.file} · {prior.get(key(doc)) ?? '—'} → {doc.uses.length}
                </li>
              ))}
              {missing.map((doc) => (
                <li key={key(doc)}>
                  {doc.name} · {doc.file} · {doc.uses} → —
                </li>
              ))}
              {!changed.length && !missing.length && <li>{t('No changes to component usage.')}</li>}
            </ul>
          </details>
        </>
      )}
      <p>
        {t(
          'Includes saved tokens, component inventory, rules and review marks. Review saved tokens in Organize → Project and import.',
        )}
      </p>
      <button type="button" disabled={busy || selected !== saved} onClick={() => void save()}>
        {t(saved ? 'Update workspace' : 'Save workspace')}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
