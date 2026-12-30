import { TokenWritebackPanel, type WritebackRequest } from './token-writeback.js';
import { useState } from 'react';
import {
  refactorTokens,
  type BrandSet,
  type DraftToken,
  type TokenPlan,
  type TokenPolicy,
  type TokenRefactor,
} from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';

export function TokenRefactorPanel({
  writeback,
  plan,
  rows,
  policy,
  brands,
  change,
}: {
  writeback?: WritebackRequest;
  plan: TokenPlan;
  rows: DraftToken[];
  policy: TokenPolicy | null;
  brands: BrandSet | null;
  change: (tokens: DraftToken[], policy: TokenPolicy | null, brands: BrandSet | null) => void;
}) {
  const t = useMessages();
  const [source, setSource] = useState('');
  const [action, setAction] = useState<TokenRefactor['action']>('rename');
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const current = rows.find((row) => row.id === source) ?? rows[0];
  const candidates = rows.filter((row) => row !== current && row.level === current.level);
  const selected = candidates.find((row) => row.id === target);
  const operation: TokenRefactor =
    action === 'rename'
      ? { action, source: current.id, name: name.trim() }
      : { action, source: current.id, target };
  let preview: ReturnType<typeof refactorTokens> | undefined;
  let error = '';
  try {
    if (action === 'rename' ? name.trim() : selected)
      preview = refactorTokens(plan, rows, policy, operation, brands);
  } catch (e) {
    error = t(e instanceof Error ? e.message : 'Invalid file');
  }
  function reset() {
    setName('');
    setTarget('');
  }
  function cell(value?: { ref?: string; value: string }) {
    return value ? (value.ref ? value.ref + ' · ' : '') + value.value : '—';
  }
  return (
    <details className="token-refactor">
      <summary>{t('Refactor tokens')}</summary>
      <div className="organize-tools">
        <label>
          {t('Source token')}
          <select
            aria-label={t('Source token')}
            value={current.id}
            onChange={(e) => {
              setSource(e.target.value);
              reset();
            }}
          >
            {rows.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Refactor action')}
          <select
            aria-label={t('Refactor action')}
            value={action}
            onChange={(e) => {
              setAction(e.target.value as TokenRefactor['action']);
              reset();
            }}
          >
            <option value="rename">{t('Rename token')}</option>
            <option value="redirect">{t('Redirect references')}</option>
            <option value="merge">{t('Merge tokens')}</option>
          </select>
        </label>
        {action === 'rename' ? (
          <label>
            {t('New token name')}
            <input
              value={name}
              maxLength={64}
              placeholder="--brand"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        ) : (
          <label>
            {t('Target token')}
            <select
              aria-label={t('Target token')}
              value={selected?.id ?? ''}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">—</option>
              {candidates.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <>
          {action === 'merge' && (
            <p>
              {t('Remove {0} and redirect its references to {1}.', current.name, selected!.name)}
            </p>
          )}
          {JSON.stringify(policy) !== JSON.stringify(preview.policy) && (
            <p>{t('Governance rules will be updated.')}</p>
          )}
          <ul>
            {preview.impact.map(({ name, before, after }) => (
              <li key={name}>
                <strong>{name}</strong>
                {(['light', 'dark'] as const).map(
                  (mode) =>
                    cell(before?.[mode]) !== cell(after?.[mode]) && (
                      <small key={mode}>
                        {t(mode === 'light' ? 'Light' : 'Dark')} · {cell(before?.[mode])} →{' '}
                        {cell(after?.[mode])}
                      </small>
                    ),
                )}
              </li>
            ))}
          </ul>
          <p>{t('Draft only · source files stay unchanged')}</p>
          <button
            type="button"
            onClick={() => {
              if (preview) {
                change(preview.tokens, preview.policy, brands);
                reset();
              }
            }}
          >
            {t('Apply to draft')}
          </button>
          {writeback && (
            <TokenWritebackPanel
              key={JSON.stringify(operation)}
              operation={operation}
              submit={writeback}
              done={reset}
            />
          )}
        </>
      )}
    </details>
  );
}
