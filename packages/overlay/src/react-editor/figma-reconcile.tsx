import { useState } from 'react';
import {
  reconcileFigma,
  exportProject,
  type TokenPlan,
  type DraftToken,
  type TokenPolicy,
  type BrandSet,
  type FigmaChoices,
} from '@tenaoshi/token-discovery';
import { download } from './token-export.js';
import { useMessages } from './language.js';

async function read(file: File) {
  if (file.size > 512 * 1024) throw Error('File exceeds 512 KiB.');
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()),
  ) as unknown;
}
const labels = {
  create: 'New Figma value',
  pull: 'Changed in Figma',
  push: 'Changed in draft',
  conflict: 'Conflict',
};
export function FigmaReconcile({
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
  change: (rows: DraftToken[], policy: TokenPolicy | null, brands: BrandSet | null) => void;
}) {
  const t = useMessages();
  const [remote, setRemote] = useState<File>();
  const [base, setBase] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState<{ snapshot: string; remote: unknown; base?: unknown }>();
  const [choices, setChoices] = useState<FigmaChoices>({});
  const snapshot = JSON.stringify([rows, policy, brands]);
  function reset() {
    setError('');
    setReview(undefined);
    setChoices({});
  }
  async function load() {
    if (!remote) return;
    reset();
    setBusy(true);
    try {
      setReview({
        snapshot,
        remote: await read(remote),
        base: base ? await read(base) : undefined,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid file');
    } finally {
      setBusy(false);
    }
  }
  function render() {
    if (!review) return;
    if (snapshot !== review.snapshot)
      return <p role="alert">{t('Draft changed. Review the file again.')}</p>;
    try {
      const { changes, tokens, file } = reconcileFigma(
        plan,
        rows,
        review.remote,
        review.base,
        choices,
      );
      if (!changes.length) return <p role="status">{t('No sync changes')}</p>;
      const pulls = changes.filter((c) => c.decision === 'figma').length;
      let invalid = '';
      if (tokens)
        try {
          exportProject(plan, tokens, policy, brands);
        } catch (e) {
          invalid = e instanceof Error ? e.message : 'Invalid file';
        }
      return (
        <>
          <p role="status">
            {t('Conflicts: {0}', changes.filter((c) => c.kind === 'conflict').length)}
          </p>
          <div className="organize-list">
            {changes.map((c) => (
              <div key={c.id}>
                <strong>
                  {c.token} · {t(c.mode === 'light' ? 'Light' : 'Dark')} · {t(labels[c.kind])}
                </strong>
                {c.base !== undefined && (
                  <div>
                    {t('Last synced')} · <code>{JSON.stringify(c.base)}</code>
                  </div>
                )}
                <div>
                  {t('Draft')} · <code>{JSON.stringify(c.draft)}</code>
                </div>
                <div>
                  Figma · <code>{JSON.stringify(c.figma)}</code>
                </div>
                <select
                  aria-label={c.id}
                  value={c.decision ?? ''}
                  onChange={(e) =>
                    setChoices({ ...choices, [c.id]: e.target.value as 'draft' | 'figma' })
                  }
                >
                  <option value="" disabled>
                    {t('Choose a value')}
                  </option>
                  <option value="draft">{t('Use draft')}</option>
                  <option value="figma" disabled={!c.incoming}>
                    {t('Use Figma')}
                  </option>
                </select>
              </div>
            ))}
          </div>
          {invalid && <p role="alert">{t(invalid)}</p>}
          <div className="organize-actions">
            <button
              type="button"
              disabled={!tokens || !pulls || !!invalid}
              onClick={() => {
                if (tokens) {
                  change(tokens, policy, brands);
                  reset();
                }
              }}
            >
              {t('Apply to draft')}
            </button>
            <button
              type="button"
              disabled={!file || !!invalid}
              onClick={() => {
                if (file) download(file);
              }}
            >
              {t('Download sync export')}
            </button>
          </div>
        </>
      );
    } catch (e) {
      return (
        <>
          <p role="alert">{t(e instanceof Error ? e.message : 'Invalid file')}</p>
          <button type="button" onClick={() => setChoices({})}>
            {t('Reset choices')}
          </button>
        </>
      );
    }
  }
  return (
    <details className="figma-reconcile">
      <summary>{t('Sync Figma variables')}</summary>
      <fieldset disabled={busy}>
        <label>
          {t('Figma local variables')}
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              reset();
              setRemote(e.target.files?.[0]);
            }}
          />
        </label>
        <label>
          {t('Last synced export (optional)')}
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              reset();
              setBase(e.target.files?.[0]);
            }}
          />
        </label>
        <small>
          {t(
            'Download the merged export before applying. Use the CLI to review and publish it to Figma.',
          )}
        </small>
        <button type="button" disabled={!remote} onClick={() => void load()}>
          {t('Compare variables')}
        </button>
        {error && <p role="alert">{t(error)}</p>}
        {render()}
      </fieldset>
    </details>
  );
}
