import {
  componentAdoption,
  type ComponentCatalog,
  type ComponentDoc,
} from '@tenaoshi/token-discovery';
import { useState } from 'react';
import type { EditorConfig } from '../editor-html.js';
import type { SourcePreviewFile } from '@tenaoshi/core';
import { SourceDiff } from './staged-controls.js';
import { detailError, useMessages } from './language.js';
function Share({
  uses,
  candidates,
  percent,
  limited,
}: {
  uses: number;
  candidates: number;
  percent: number | null;
  limited: boolean;
}) {
  const t = useMessages();
  return (
    <>
      {t('Component adoption')} ·{' '}
      {limited ? t('Partial scan') : percent === null ? '—' : percent + '%'} ({uses} /{' '}
      {uses + candidates})
    </>
  );
}
export function AdoptionSummary({ catalog }: { catalog: ComponentCatalog }) {
  const t = useMessages();
  const data = componentAdoption(catalog);
  if (!data.components) return null;
  const tLabel =
    'Static JSX, Vue and Svelte uses divided by uses plus matching native elements. Tests, stories and ambiguous matches are excluded.';
  return (
    <div className="adoption-summary">
      <strong>
        <Share {...data} />
      </strong>
      <small>{t(tLabel)}</small>
    </div>
  );
}
export function ComponentAdoptionPanel({
  doc,
  config,
  snapshot,
  pending,
  done,
}: {
  doc: ComponentDoc;
  config: EditorConfig;
  snapshot: string;
  pending: (busy: boolean) => void;
  done: () => void;
}) {
  const [selected, setSelected] = useState(new Set<number>());
  const [preview, setPreview] = useState<{
    review: string;
    files: SourcePreviewFile[];
    replacements: number;
  }>();
  const [error, setError] = useState('');
  async function submit() {
    pending(true);
    setError('');
    try {
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'migrate-component',
          snapshot,
          review: preview?.review,
          selection: {
            file: doc.file,
            name: doc.name,
            sites: doc.adoption?.candidates.filter((_, i) => selected.has(i)),
          },
        }),
      });
      const body = await response.json();
      if (!response.ok) throw Error(body.error || 'Component migration failed.');
      if (body.applied) done();
      else setPreview(body);
    } catch (e) {
      setPreview(undefined);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      pending(false);
    }
  }
  const t = useMessages();
  const data = doc.adoption;
  if (!data) return null;
  return (
    <details className="component-adoption">
      <summary>
        <Share {...data} candidates={data.candidates.length} />
      </summary>
      <p>
        {t('Replacement candidates')} · {data.candidates.length}
      </p>
      {!!data.candidates.length &&
        (!/\.[jt]sx$/i.test(doc.file) ? (
          <>
            <small>{t('Template candidates are read-only.')}</small>
            <ul className="organize-list">
              {data.candidates.map(({ file, line, column }, i) => (
                <li key={i}>
                  <code>
                    {file}:{line}:{column}
                  </code>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <small>
              {t('Matching tag and styles. Check behavior and accessibility before replacing.')}
            </small>
            <ul className="organize-list">
              {data.candidates.map(({ file, line, column }, index) => (
                <li key={index}>
                  <label>
                    <input
                      type="checkbox"
                      disabled={data.limited}
                      checked={selected.has(index)}
                      onChange={(e) => {
                        const next = new Set(selected);
                        if (e.target.checked) next.add(index);
                        else next.delete(index);
                        setSelected(next);
                        setPreview(undefined);
                        setError('');
                      }}
                    />
                    <code>
                      {file}:{line}:{column}
                    </code>
                  </label>
                </li>
              ))}
            </ul>
            {error && <p role="alert">{detailError(t(error))}</p>}
            {preview && (
              <>
                <p>{t('Replace {0} elements with {1}', preview.replacements, doc.name)}</p>
                <SourceDiff files={preview.files} />
              </>
            )}
            <div className="organize-actions">
              <button
                type="button"
                disabled={data.limited || !selected.size}
                onClick={() => void submit()}
              >
                {t(preview ? 'Apply component migration' : 'Review component migration')}
              </button>
              {preview && (
                <button type="button" onClick={() => setPreview(undefined)}>
                  {t('Cancel')}
                </button>
              )}
            </div>
          </>
        ))}
    </details>
  );
}
