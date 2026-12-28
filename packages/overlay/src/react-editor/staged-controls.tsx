import { diffRows } from './review-rows.js';
import { PageImpact, type ImpactContext } from './page-impact.js';
import { useMessages, notice } from './language.js';
import { SharedImpact } from './shared-impact.js';
import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type Ref,
} from 'react';
import { Button } from '@astryxdesign/core/Button';
import type { HistoryReceipt, SourcePreviewFile, StagedConflict } from '@tenaoshi/core';
import type { StagedChanges, StagedSnapshot } from './staged.js';
import './staged-controls.css';

const conflictReasons = {
  branch: 'The Git checkout changed after editing began.',
  dependency: 'A source file used by this cva edit changed after editing began.',
  missing: 'The file or its source path no longer exists.',
  overlap: 'The draft and current source change the same property or text.',
  unmatched: 'The original target could not be matched safely in the current source.',
};

export interface StagedReviewHandle {
  openReview(guided?: boolean): boolean;
}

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
          {hunks.map((hunk) => {
            const { beforeStart, afterStart } = hunk;
            return (
              <span className="source-diff-hunk" key={`${beforeStart}-${afterStart}`}>
                <span className="source-diff-range">
                  @@ -{beforeStart} +{afterStart} @@
                </span>
                {diffRows(hunk).map(({ kind, text, key }) => (
                  <span className="source-diff-line" key={key} data-kind={kind}>
                    <span className="source-diff-sign">
                      {kind === 'add' ? '+' : kind === 'remove' ? '−' : ' '}
                    </span>
                    {text}
                  </span>
                ))}
              </span>
            );
          })}
        </code>
      </pre>
    </section>
  ));
}

type StagedProps = {
  ref?: Ref<StagedReviewHandle>;
  impactContext: ImpactContext;
  editor: import('./session.js').EditorSession;
  controller: StagedChanges;
  disabled?: boolean;
  guide: {
    kind: string;
    confirm: string;
    apply: string;
    conflict: string;
    applied(receipt: HistoryReceipt | void): void;
  };
};

export function StagedControls({
  ref,
  impactContext,
  editor,
  controller,
  disabled,
  guide,
}: StagedProps) {
  const t = useMessages();

  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const { mode, count, applying, guide: guided, review } = snapshot;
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

  function openReview(forGuide = false) {
    const current = controller.getSnapshot();
    if (!current.count || forGuide !== Boolean(current.guide)) return false;
    setOpen(true);
    if (!disabled && (!forGuide || current.review.status !== 'ready')) void controller.review();
    return true;
  }
  useImperativeHandle(ref, () => ({ openReview }));

  return (
    <div className="staged-controls">
      {!guided && (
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
      )}
      {!guided && count > 0 && (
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
          onClick={() => openReview()}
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
              {guided && (
                <p>
                  <strong>{guide.kind}</strong> · {guide.confirm}
                </p>
              )}
            </div>
            <Button
              label={t('Close')}
              size="sm"
              variant="ghost"
              isDisabled={applying}
              onClick={() => setOpen(false)}
            />
          </header>
          <ReviewContent
            review={review}
            disabled={disabled}
            guideConflict={guided ? guide.conflict : undefined}
            controller={controller}
            editor={editor}
            open={open}
            impactContext={impactContext}
          />
          <ReviewActions
            snapshot={snapshot}
            guide={guide}
            controller={controller}
            editor={editor}
            disabled={disabled}
            close={() => setOpen(false)}
          />
        </div>
      </dialog>
    </div>
  );
}

function ConflictDetails({
  conflict,
  guideConflict,
}: {
  conflict: StagedConflict;
  guideConflict?: string;
}) {
  const t = useMessages();
  return (
    <div className="staged-conflict">
      <p className={conflict.reason ? 'staged-error' : undefined} role="status">
        {t(
          conflict.reason
            ? conflictReasons[conflict.reason]
            : 'These edits can be applied to the current source while keeping the external changes.',
        )}
        {conflict.file && <> · {conflict.file}</>}
      </p>
      {guideConflict !== undefined && conflict.reason && <p>{guideConflict}</p>}
      <h3>{t('Original → draft')}</h3>
      {conflict.draft.length ? (
        <SourceDiff files={conflict.draft} />
      ) : (
        <p>{t('No source changes.')}</p>
      )}
      <h3>{t('Original → current source')}</h3>
      {conflict.externalOmitted ? (
        <p>{t('The external diff is too large to display.')}</p>
      ) : conflict.external.length ? (
        <SourceDiff files={conflict.external} />
      ) : (
        <p>{t('No source changes.')}</p>
      )}
    </div>
  );
}

function ReviewStatus({
  review,
  disabled,
}: {
  review: StagedSnapshot['review'];
  disabled?: boolean;
}) {
  const t = useMessages();
  switch (review.status) {
    case 'idle':
      return (
        <p role="status">
          {disabled
            ? t('Connect to Tenaoshi to review the draft.')
            : t('Review the current draft.')}
        </p>
      );
    case 'loading':
      return <p role="status">{t('Preparing source diff…')}</p>;
    case 'error':
      return (
        <p className="staged-error" role="alert">
          {notice(review.error)}
        </p>
      );
    case 'stale':
      return (
        <p className="staged-error" role="status">
          {t('Source changed during review. Compare the draft again before applying it.')}
        </p>
      );
    case 'ready':
      return null;
  }
}

function ReviewContent({
  review,
  disabled,
  guideConflict,
  controller,
  editor,
  open,
  impactContext,
}: Pick<StagedProps, 'disabled' | 'controller' | 'editor' | 'impactContext'> & {
  review: StagedSnapshot['review'];
  guideConflict?: string;
  open: boolean;
}) {
  const t = useMessages();
  const conflict = review.status === 'ready' ? review.conflict : undefined;
  const files = review.status === 'ready' && !conflict?.reason ? review.files : undefined;
  const targets = files?.length ? controller.cssTargets() : [];
  return (
    <div className="staged-review" aria-busy={review.status === 'loading'}>
      <ReviewStatus review={review} disabled={disabled} />
      {conflict && <ConflictDetails conflict={conflict} guideConflict={guideConflict} />}
      {files &&
        (files.length ? (
          <>
            {conflict && <h3>{t('Current source → proposed result')}</h3>}
            {targets.map((rule) => (
              <SharedImpact key={JSON.stringify(rule)} editor={editor} rule={rule} />
            ))}
            {open && targets.length > 0 && <PageImpact context={impactContext} files={files} />}
            <SourceDiff files={files} />
          </>
        ) : (
          <p>{t('No source changes.')}</p>
        ))}
    </div>
  );
}

function ReviewActions({
  snapshot,
  guide,
  controller,
  editor,
  disabled,
  close,
}: Pick<StagedProps, 'disabled' | 'controller' | 'editor' | 'guide'> & {
  snapshot: StagedSnapshot;
  close: () => void;
}) {
  const t = useMessages();
  const { review, applying, guide: guided } = snapshot;
  const conflict = review.status === 'ready' ? review.conflict : undefined;
  const recovery = Boolean(conflict || review.status === 'stale' || review.status === 'error');

  return (
    <footer>
      <Button
        label={t('Discard changes')}
        size="sm"
        variant="ghost"
        isDisabled={applying}
        onClick={controller.discard}
      />
      {recovery && (
        <>
          <Button
            label={t('Keep draft')}
            size="sm"
            variant="secondary"
            isDisabled={applying}
            onClick={() => close()}
          />
          {!guided && (
            <Button
              label={t('Reload preview and compare')}
              size="sm"
              variant="secondary"
              isDisabled={disabled || applying}
              onClick={editor.reloadStagedPreview}
            />
          )}
        </>
      )}
      {review.status === 'ready' && !conflict?.reason ? (
        <Button
          label={guided ? guide.apply : t(conflict ? 'Apply to current source' : 'Apply changes')}
          size="sm"
          variant="primary"
          isLoading={applying}
          isDisabled={disabled || applying || !review.reviewId || !review.files.length}
          onClick={() => {
            if (guided) void controller.apply(true).then(guide.applied);
            else void controller.apply();
          }}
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
  );
}
