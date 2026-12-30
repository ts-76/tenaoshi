import { DesignRegistry } from './design-registry.js';
import { ProjectSync } from './project-sync.js';
import { TokenDiff } from './token-diff.js';
import { useState, type Ref } from 'react';
import {
  exportProject,
  restoreProject,
  importTokens,
  type BrandSet,
  type TokenPlan,
  type DraftToken,
  type TokenPolicy,
} from '@tenaoshi/token-discovery';
import { download } from './token-export.js';
import { useMessages } from './language.js';
type Format = 'project' | 'css' | 'dtcg' | 'tailwind' | 'figma';
type Review = {
  tokens: DraftToken[];
  policy: TokenPolicy | null;
  warnings: string[];
  brands: BrandSet | null;
  base: string;
};
async function read(file: File) {
  if (file.size > 512 * 1024) throw Error('File exceeds 512 KiB.');
  return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
}
export function TokenProject({
  importFormat,
  workspace,
  workspaceProject,
  plan,
  brands,
  rows,
  policy,
  change,
}: {
  importFormat: Ref<HTMLSelectElement>;
  workspace?: string;
  workspaceProject?: string | null;
  plan: TokenPlan;
  brands: BrandSet | null;
  rows: DraftToken[];
  policy: TokenPolicy | null;
  change: (tokens: DraftToken[], policy: TokenPolicy | null, brands: BrandSet | null) => void;
}) {
  const t = useMessages();
  const [format, setFormat] = useState<Format>('project');
  const [file, setFile] = useState<File>();
  const [dark, setDark] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState<Review>();
  const base = JSON.stringify([rows, policy, brands]);
  function reset() {
    setReview(undefined);
    setError('');
  }
  function reviewProject(content: string) {
    const project = restoreProject(plan, content);
    setReview({
      brands: project.version === 2 ? project.brands : null,
      tokens: project.tokens,
      policy: project.policy,
      base,
      warnings: [],
    });
  }
  async function load() {
    if (!file) return;
    reset();
    setBusy(true);
    try {
      const content = await read(file);
      if (format === 'project') {
        reviewProject(content);
      } else {
        const result = importTokens(
          plan,
          rows,
          format,
          content,
          dark ? await read(dark) : undefined,
        );
        setReview({ ...result, policy, brands, base });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Invalid file'));
    } finally {
      setBusy(false);
    }
  }
  const unchanged =
    review && JSON.stringify([review.tokens, review.policy, review.brands]) === base;
  return (
    <details className="token-project">
      <summary>
        {t('Project and import')}
        {policy ? ' · ' + t('Governance rules') : ''}
      </summary>
      <fieldset disabled={busy}>
        {workspaceProject && (
          <button
            type="button"
            onClick={() => {
              reset();
              try {
                setFormat('project');
                setFile(undefined);
                setDark(undefined);
                reviewProject(workspaceProject);
              } catch (e) {
                setError(String(e));
              }
            }}
          >
            {t('Review workspace tokens')}
          </button>
        )}
        <div className="organize-actions">
          <button
            type="button"
            disabled={!rows.length}
            onClick={() => {
              reset();
              try {
                download(exportProject(plan, rows, policy, brands));
              } catch (e) {
                setError(String(e));
              }
            }}
          >
            {t('Download project')}
          </button>
          {policy && (
            <button
              type="button"
              onClick={() => {
                reset();
                change(rows, null, brands);
              }}
            >
              {t('Remove policy from draft')}
            </button>
          )}
        </div>
        <label>
          {t('Import format')}
          <select
            ref={importFormat}
            aria-label={t('Import format')}
            value={format}
            onChange={(e) => {
              reset();
              setFormat(e.target.value as Format);
              setFile(undefined);
              setDark(undefined);
            }}
          >
            <option value="project">design-system.json</option>
            <option value="css">CSS Variables</option>
            <option value="dtcg">DTCG JSON</option>
            <option value="figma">{t('Figma local variables (JSON)')}</option>
            <option value="tailwind">Tailwind CSS / JSON</option>
          </select>
        </label>
        <label>
          {t('Import file')}
          <input
            type="file"
            key={format}
            accept={format === 'css' ? '.css' : format === 'tailwind' ? '.css,.json' : '.json'}
            onChange={(e) => {
              reset();
              setFile(e.target.files?.[0]);
            }}
          />
        </label>
        {format === 'dtcg' && (
          <label>
            {t('Dark tokens (optional)')}
            <input
              type="file"
              accept=".json"
              onChange={(e) => {
                reset();
                setDark(e.target.files?.[0]);
              }}
            />
          </label>
        )}
        <button type="button" disabled={!file} onClick={() => void load()}>
          {t('Review import')}
        </button>
        {error && <p role="alert">{error}</p>}
        {review &&
          (review.base !== base ? (
            <p role="alert">{t('Draft changed. Review the file again.')}</p>
          ) : (
            <>
              <TokenDiff before={{ tokens: rows, policy, brands }} after={review} expanded />
              {!!review.warnings.length && (
                <details>
                  <summary>{t('Import warnings: {0}', review.warnings.length)}</summary>
                  <div className="organize-list">
                    {review.warnings.map((w, i) => (
                      <p key={i}>{w}</p>
                    ))}
                  </div>
                </details>
              )}
              <button
                type="button"
                disabled={unchanged}
                onClick={() => {
                  change(review.tokens, review.policy, review.brands);
                  reset();
                }}
              >
                {t(format === 'project' ? 'Replace draft with project' : 'Add imported tokens')}
              </button>
            </>
          ))}
      </fieldset>
      {workspace && (
        <DesignRegistry
          workspace={workspace}
          plan={plan}
          draft={{ tokens: rows, policy, brands }}
          read={read}
          apply={(project) => {
            reset();
            change(project.tokens, project.policy, project.brands ?? null);
          }}
        />
      )}
      {!!rows.length && (
        <ProjectSync
          plan={plan}
          draft={{ tokens: rows, policy, brands }}
          read={read}
          apply={(tokens) => {
            reset();
            change(tokens, policy, brands);
          }}
        />
      )}
    </details>
  );
}
