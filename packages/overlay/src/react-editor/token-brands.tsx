import { useState } from 'react';
import {
  exportProject,
  type BrandSet,
  type DraftToken,
  type TokenPlan,
  type TokenPolicy,
} from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';

export function TokenBrands({
  plan,
  rows,
  policy,
  brands,
  change,
}: {
  plan: TokenPlan;
  rows: DraftToken[];
  policy: TokenPolicy | null;
  brands: BrandSet | null;
  change: (tokens: DraftToken[], policy: TokenPolicy | null, brands: BrandSet | null) => void;
}) {
  const t = useMessages();
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const { active, others } = brands ?? { active: 'Default', others: [] };
  const name = input.trim();
  const current = { name: active, tokens: rows, policy };
  const list = [current, ...others];
  const taken = list.some(
    (row) => row.name.normalize('NFKC').toLowerCase() === name.normalize('NFKC').toLowerCase(),
  );
  function update(next: typeof current, inactive: typeof others) {
    const value = { active: next.name, others: inactive };
    try {
      exportProject(plan, next.tokens, next.policy, value);
      change(next.tokens, next.policy, value);
      setInput('');
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Invalid file'));
    }
  }
  return (
    <details className="token-brands">
      <summary>
        {t('Brands')} · {active} ({list.length})
      </summary>
      <div className="organize-tools">
        <label>
          {t('Active brand')}
          <select
            aria-label={t('Active brand')}
            value={active}
            onChange={(e) => {
              const next = list.find((row) => row.name === e.target.value)!;
              update(
                next,
                list.filter((row) => row !== next),
              );
            }}
          >
            {list.map((row) => (
              <option key={row.name} value={row.name}>
                {row.name} · {row.tokens.length}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('New brand name')}
          <input
            maxLength={48}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setError('');
            }}
          />
        </label>
      </div>
      <div className="organize-actions">
        <button
          type="button"
          disabled={!rows.length || !name || taken || list.length >= 12}
          onClick={() => update({ ...current, name }, list)}
        >
          {t('Duplicate brand')}
        </button>
        <button
          type="button"
          disabled={!rows.length || !name || taken}
          onClick={() => update({ ...current, name }, others)}
        >
          {t('Rename brand')}
        </button>
        <button
          type="button"
          disabled={!others.length}
          onClick={() => {
            if (window.confirm(t('Delete brand {0}?', active))) update(others[0], others.slice(1));
          }}
        >
          {t('Delete brand')}
        </button>
      </div>
      {taken && <p role="alert">{t('Duplicate brand name.')}</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
