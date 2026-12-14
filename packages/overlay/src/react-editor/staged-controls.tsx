import { PageImpact, type ImpactContext } from './page-impact.js';
import { useMessages, notice } from './language.js';
import { SharedImpact } from './shared-impact.js';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@astryxdesign/core/Button';
import type { SourcePreviewFile } from '@tenaoshi/core';
import type { StagedChanges } from './staged.js';
import './staged-controls.css';

export function SourceDiff({ files }: { files: SourcePreviewFile[] }) {
  const t = useMessages();

  const [error, setError] = useState('');
  async function copy(file: SourcePreviewFile) {
    try {
      await navigator.clipboard.writeText(
        '--- ' +
          file.file +
          '\n+++ ' +
          file.file +
          '\n' +
          file.hunks
            .map(
              (h) =>
                `@@ -${h.beforeStart} +${h.afterStart} @@\n` +
                h.lines
                  .map((l) => (l.kind === 'add' ? '+' : l.kind === 'remove' ? '-' : ' ') + l.text)
                  .join('\n'),
            )
            .join('\n'),
      );
      setError('');
    } catch {
      setError(file.file);
    }
  }
  return files.map(({ file, hunks }) => (
    <section className="source-diff-file" key={file} aria-label={file}>
      <h3>{file}</h3>
      <button type="button" onClick={() => void copy({ file, hunks })}>
        {t('Copy diff')}{' '}
      </button>
      {error === file && <p role="alert">{t('Select the diff and copy manually.')}</p>}
      <pre tabIndex={0} aria-label={t('Diff for {0}', file)}>
        <code>
          {hunks.map(({ beforeStart, afterStart, lines }) => (
            <span className="source-diff-hunk" key={`${beforeStart}-${afterStart}`}>
              <span className="source-diff-range">
                @@ -{beforeStart} +{afterStart} @@
              </span>
              {lines.map(({ kind, text }, index) => (
                <span className="source-diff-line" key={index} data-kind={kind}>
                  <span className="source-diff-sign">
                    {kind === 'add' ? '+' : kind === 'remove' ? '−' : ' '}
                  </span>
                  {text}
                </span>
              ))}
            </span>
          ))}
        </code>
      </pre>
    </section>
  ));
}

export function StagedControls({
  impactContext,
  editor,
  controller,
  disabled,
}: {
  impactContext: ImpactContext;
  editor: import('./session.js').EditorSession;
  controller: StagedChanges;
  disabled?: boolean;
}) {
  const t = useMessages();

  const { mode, count, review, applying } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const modes = useRef<HTMLSelectElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && count && !element.open) element.showModal();
    else if ((!open || !count) && element.open) element.close();
  }, [open, count]);

  function openReview() {
    setOpen(true);
    if (!disabled) void controller.review();
  }

  return (
    <div className="staged-controls">
      <select
        aria-label={t('Writeback mode')}
        ref={modes}
        value={mode}
        disabled={disabled || count > 0 || applying}
        onChange={(event) =>
          controller.setMode(event.target.value === 'staged' ? 'staged' : 'instant')
        }
      >
        <option value="instant">{t('Instant')}</option>
        <option value="staged">{t('Staged')}</option>
      </select>
      {count > 0 && (
        <Button
          label={t('Review changes')}
          size="sm"
          variant="secondary"
          aria-haspopup="dialog"
          endContent={
            <span className="staged-count" aria-hidden="true">
              {count}
            </span>
          }
          onClick={openReview}
        />
      )}
      <dialog
        ref={dialog}
        className="staged-dialog"
        aria-labelledby={titleId}
        onCancel={(event) => {
          if (applying) event.preventDefault();
        }}
        onClose={() => {
          setOpen(false);
          if (!count) modes.current?.focus();
        }}
      >
        <div className="staged-dialog-body">
          <header>
            <div>
              <h2 id={titleId}>{t('Source changes')}</h2>
              <p>{t(count === 1 ? '{0} staged edit' : '{0} staged edits', count)}</p>
            </div>
            <Button
              label={t('Close')}
              size="sm"
              variant="ghost"
              isDisabled={applying}
              onClick={() => setOpen(false)}
            />
          </header>
          <div className="staged-review" aria-busy={review.status === 'loading'}>
            {review.status === 'loading' && <p role="status">{t('Preparing source diff…')}</p>}
            {review.status === 'idle' && (
              <p role="status">
                {disabled
                  ? t('Connect to Tenaoshi to review the draft.')
                  : t('Review the current draft.')}
              </p>
            )}
            {review.status === 'error' && (
              <p className="staged-error" role="alert">
                {notice(review.error)}
              </p>
            )}
            {review.status === 'ready' &&
              (review.files.length ? (
                <>
                  {controller.cssTargets().map((rule) => (
                    <SharedImpact key={JSON.stringify(rule)} editor={editor} rule={rule} />
                  ))}
                  {open && controller.cssTargets().length > 0 && (
                    <PageImpact context={impactContext} files={review.files} />
                  )}
                  <SourceDiff files={review.files} />
                </>
              ) : (
                <p>{t('No source changes.')}</p>
              ))}
          </div>
          <footer>
            <Button
              label={t('Discard changes')}
              size="sm"
              variant="ghost"
              isDisabled={applying}
              onClick={controller.discard}
            />
            {review.status === 'ready' ? (
              <Button
                label={t('Apply changes')}
                size="sm"
                variant="primary"
                isLoading={applying}
                isDisabled={disabled || applying || !review.files.length}
                onClick={() => void controller.apply()}
              />
            ) : (
              <Button
                label={t('Review diff')}
                size="sm"
                variant="primary"
                isDisabled={disabled || review.status === 'loading'}
                onClick={() => void controller.review()}
              />
            )}
          </footer>
        </div>
      </dialog>
    </div>
  );
}
