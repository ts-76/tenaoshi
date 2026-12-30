import { useState } from 'react';
import {
  syncTokenProjects,
  diffProjects,
  type DraftToken,
  type ProjectSnapshot,
  type TokenPlan,
} from '@tenaoshi/token-discovery';
import { detailError, useMessages } from './language.js';
import { TokenDiff } from './token-diff.js';

function describe(token?: DraftToken) {
  return token
    ? [token.level, token.light, token.dark, ...(token.merge ?? [])].filter(Boolean).join(' · ')
    : '∅';
}

export function ProjectSync({
  plan,
  draft,
  read,
  apply,
}: {
  plan: TokenPlan;
  draft: ProjectSnapshot;
  read: (file: File) => Promise<string>;
  apply: (tokens: DraftToken[]) => void;
}) {
  const t = useMessages();
  const [base, setBase] = useState<File>();
  const [incoming, setIncoming] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState<{
    base: string;
    incoming: string;
    stamp: string;
    choices: Record<string, 'draft' | 'incoming'>;
    result: ReturnType<typeof syncTokenProjects>;
  }>();
  const stamp = JSON.stringify(draft);
  function reset() {
    setReview(undefined);
    setError('');
  }
  function compare(base: string, incoming: string, choices: Record<string, 'draft' | 'incoming'>) {
    try {
      setReview({
        base,
        incoming,
        stamp,
        choices,
        result: syncTokenProjects(plan, draft, base, incoming, choices),
      });
    } catch (reason) {
      setError(detailError(String(reason)));
      setReview(undefined);
    }
  }
  async function load() {
    if (!base || !incoming) return;
    reset();
    setBusy(true);
    try {
      const [a, b] = await Promise.all([read(base), read(incoming)]);
      compare(a, b, {});
    } catch (reason) {
      setError(detailError(String(reason)));
    } finally {
      setBusy(false);
    }
  }
  const merged = review?.result.merged;
  return (
    <details>
      <summary>{t('Sync token projects')}</summary>
      <p>{t('Only active brand tokens are synced. Other brands stay local.')}</p>
      <fieldset disabled={busy}>
        <label>
          {t('Common base project')}
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              reset();
              setBase(e.target.files?.[0]);
            }}
          />
        </label>
        <label>
          {t('Incoming project')}
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              reset();
              setIncoming(e.target.files?.[0]);
            }}
          />
        </label>
        <button type="button" disabled={!base || !incoming} onClick={() => void load()}>
          {t('Compare projects')}
        </button>
        {error && <p role="alert">{error}</p>}
        {review &&
          (review.stamp !== stamp ? (
            <p role="alert">{t('Draft changed. Review the file again.')}</p>
          ) : (
            <>
              {review.result.conflicts.map((c) => (
                <div key={c.name}>
                  <strong>{c.name}</strong>
                  <p>
                    {t('Common base')} · {describe(c.base)}
                  </p>
                  <p>
                    {t('Draft token')} · {describe(c.draft)}
                  </p>
                  <p>
                    {t('Incoming token')} · {describe(c.incoming)}
                  </p>
                  <select
                    aria-label={c.name}
                    value={review.choices[c.name] ?? ''}
                    onChange={(e) => {
                      const choice = e.target.value;
                      if (choice === 'draft' || choice === 'incoming')
                        compare(review.base, review.incoming, {
                          ...review.choices,
                          [c.name]: choice,
                        });
                    }}
                  >
                    <option disabled value="">
                      {t('Resolve token conflict')}
                    </option>
                    <option value="draft">{t('Keep draft token')}</option>
                    <option value="incoming">{t('Use incoming token')}</option>
                  </select>
                </div>
              ))}
              {review.result.error && <p role="alert">{detailError(review.result.error)}</p>}
              {merged && (
                <>
                  <TokenDiff before={draft} after={merged} expanded />
                  <button
                    type="button"
                    disabled={!diffProjects(draft, merged).length}
                    onClick={() => {
                      apply(merged.tokens);
                      reset();
                    }}
                  >
                    {t('Apply sync to draft')}
                  </button>
                </>
              )}
            </>
          ))}
      </fieldset>
    </details>
  );
}
