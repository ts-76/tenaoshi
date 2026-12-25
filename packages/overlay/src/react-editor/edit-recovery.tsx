import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { detailError, useMessages } from './language.js';
import type { EditorSession } from './session.js';

export interface EditBlock {
  kind: 'dynamic' | 'read-only' | 'stale' | 'conflict' | 'scope' | 'shared';
  message: string;
  source?: { file: string; line: number };
  draft?: boolean;
  recovery?: { label: string; run(): void };
}

const labels = {
  dynamic: 'Dynamic value',
  'read-only': 'Read-only source',
  stale: 'Selection needs verification',
  conflict: 'Source changed',
  scope: 'Save destination unavailable',
  shared: 'Shared source needs review',
};

type SourceView =
  | { state: 'loading' }
  | { state: 'failed'; error: string }
  | { state: 'ready'; excerpt: Awaited<ReturnType<EditorSession['readSourceExcerpt']>> };

export function EditRecovery({
  id,
  block,
  editor,
}: {
  id?: string;
  block: EditBlock;
  editor: EditorSession;
}) {
  const t = useMessages();
  const heading = useId();
  const [view, setView] = useState<'source' | 'draft'>();
  const [source, setSource] = useState<SourceView>();
  const [draft, setDraft] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const file = block.source?.file;
  const line = block.source?.line;
  useEffect(() => {
    if (view && !dialog.current?.open) dialog.current?.showModal();
  }, [view]);
  useEffect(() => {
    if (view !== 'source' || !file || !line) return;
    const controller = new AbortController();
    void editor.readSourceExcerpt(file, line, controller.signal).then(
      (excerpt) => {
        if (!controller.signal.aborted) setSource({ state: 'ready', excerpt });
      },
      (error) => {
        if (!controller.signal.aborted) setSource({ state: 'failed', error: error.message });
      },
    );
    return () => controller.abort();
  }, [view, editor, file, line]);
  function openDraft() {
    setDraft(
      t(
        'Investigate why Tenaoshi cannot edit the selection at {0}. Reason: {1}. Review the source and suggest a safe change before editing.',
        block.source ? block.source.file + ':' + block.source.line : t('the selected element'),
        detailError(block.message),
      ),
    );
    setView('draft');
  }
  return (
    <div className="edit-recovery" data-cause={block.kind}>
      <p id={id} className="field-error">
        <strong>{t(labels[block.kind])}</strong> · {detailError(block.message)}
      </p>
      <div className="edit-recovery-actions">
        {block.recovery && (
          <Button
            label={t(block.recovery.label)}
            size="sm"
            variant="ghost"
            onClick={block.recovery.run}
          />
        )}
        {block.source && (
          <Button
            label={t('View source excerpt')}
            size="sm"
            variant="ghost"
            onClick={() => {
              setSource({ state: 'loading' });
              setView('source');
            }}
          />
        )}
        {block.draft && (
          <Button label={t('Draft AI request')} size="sm" variant="ghost" onClick={openDraft} />
        )}
      </div>
      {view && (
        <dialog
          ref={dialog}
          className="staged-dialog"
          aria-labelledby={heading}
          onClose={() => setView(undefined)}
        >
          <div className="staged-dialog-body">
            <header>
              <h2 id={heading}>{t(view === 'source' ? 'Source excerpt' : 'Draft AI request')}</h2>
            </header>
            <div className="staged-review">
              {view === 'draft' && (
                <textarea
                  aria-label={t('AI request draft')}
                  rows={8}
                  value={draft}
                  onChange={(event) => setDraft(event.currentTarget.value)}
                />
              )}
              {view === 'source' && source?.state === 'loading' && (
                <p role="status">{t('Reading source…')}</p>
              )}
              {view === 'source' && source?.state === 'failed' && (
                <p role="alert">{detailError(source.error)}</p>
              )}
              {view === 'source' && source?.state === 'ready' && (
                <section className="source-diff-file" aria-label={source.excerpt.file}>
                  <h3>
                    {source.excerpt.file}:{source.excerpt.line}
                  </h3>
                  <pre tabIndex={0}>
                    <code>
                      {source.excerpt.lines
                        .map((text, index) => `${source.excerpt.first + index}  ${text}`)
                        .join('\n')}
                    </code>
                  </pre>
                </section>
              )}
            </div>
            <footer>
              <Button
                label={t('Close')}
                size="sm"
                variant="secondary"
                onClick={() => dialog.current?.close()}
              />
            </footer>
          </div>
        </dialog>
      )}
    </div>
  );
}
