import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@astryxdesign/core/Button';
import type { useAnnotations } from './annotations.js';
import {
  propertyDraftKey,
  type DraftProperty,
  type DraftSelection,
  type DraftStorage,
  type SavedDraft,
  type SourceRevision,
} from './draft-storage.js';
import { useLanguage, useMessages } from './language.js';
import type { EditorSession } from './session.js';

type Notes = ReturnType<typeof useAnnotations>;
type InputConflict = { saved: DraftProperty; current: DraftProperty };
type RestoreChoice = 'review' | 'keep-current' | 'restore-saved';
const noDraft = { offer: undefined, error: false };
const noop = () => () => {};

async function openRecoveryPath(editor: EditorSession, target: DraftSelection) {
  if (editor.getSnapshot().previewPath === target.path) return;
  await new Promise<void>((resolve) => {
    const unsubscribe = editor.subscribe(() => {
      if (editor.recoveryLayer(target)) finish();
    });
    const timeout = setTimeout(finish, 4000);
    function finish() {
      clearTimeout(timeout);
      unsubscribe();
      resolve();
    }
    editor.openAnnotationPath(target.path);
  });
}

async function reviewRecovery(
  editor: EditorSession,
  draft: SavedDraft,
  notes: Notes,
  store: DraftStorage,
) {
  const staged = draft.staged;
  const edits =
    staged?.entries.map(({ edit }) => ({ file: edit.file, digest: edit.expectedDigest })) ?? [];
  const annotation = draft.annotation;
  const annotationSource =
    annotation?.file && annotation.sourceDigest
      ? { file: annotation.file, digest: annotation.sourceDigest }
      : undefined;
  const revisions = [
    ...edits,
    ...(staged?.applied ?? []),
    ...(annotationSource ? [annotationSource] : []),
    ...draft.fields.flatMap((field) => [field.target, ...field.revisions]),
    ...(draft.selection ? [draft.selection] : []),
  ];
  const current = await editor.recoveryRevisions([...new Set(revisions.map(({ file }) => file))]);
  const conflicts = new Set<string>();
  const check = (revision: SourceRevision) => {
    if (current.get(revision.file) === revision.digest) return true;
    conflicts.add(revision.file);
    return false;
  };
  const layerFor = (target: DraftSelection) => {
    if (!check(target)) return;
    const layer = editor.recoveryLayer(target);
    if (!layer) conflicts.add(target.file);
    return layer;
  };
  let restoreStaged = staged;
  if (
    staged?.applied?.length &&
    staged.applied.every(({ file, digest }) => current.get(file) === digest)
  )
    restoreStaged = undefined;
  else if (staged && (edits.map(check).includes(false) || editor.staged.getSnapshot().count)) {
    if (editor.staged.getSnapshot().count) edits.forEach(({ file }) => conflicts.add(file));
    restoreStaged = undefined;
  }
  if (restoreStaged) {
    const review = await editor.checkRecoveredStage(restoreStaged);
    if (!review.success || review.conflict) {
      edits.forEach(({ file }) => conflicts.add(file));
      restoreStaged = undefined;
    }
  }
  const target = draft.selection ?? draft.fields.at(-1)?.target;
  if (target && current.get(target.file) === target.digest) await openRecoveryPath(editor, target);
  const fields = draft.fields.flatMap((field) => {
    const layer = layerFor(field.target);
    const valid = field.revisions.map(check).every(Boolean);
    return layer && valid
      ? [{ ...field, target: { ...field.target, instanceId: layer.instanceId } }]
      : [];
  });
  const currentStage = editor.staged.getSnapshot();
  const usableFields = fields.filter((field) => {
    if (!currentStage.count || (field.mode ?? 'instant') === currentStage.mode) return true;
    conflicts.add(field.target.file);
    return false;
  });
  const layer = draft.selection && layerFor(draft.selection);
  let restoreAnnotation = annotation;
  if (annotation) {
    const status = await notes.checkComposer(annotation);
    if (status === 'saved') restoreAnnotation = undefined;
    else if (
      notes.composer ||
      status === 'conflict' ||
      (annotation.anchor.source && !annotationSource) ||
      (annotationSource && !check(annotationSource))
    ) {
      conflicts.add(annotation.file ?? annotation.anchor.url);
      restoreAnnotation = undefined;
    }
  }
  const inputConflicts = usableFields.flatMap((saved) => {
    const current = store.conflictingProperty(saved);
    return current ? [{ saved, current }] : [];
  });
  return {
    inputConflicts,
    conflicts: [...conflicts],
    staged: restoreStaged,
    annotation: restoreAnnotation,
    fields: usableFields,
    layer,
  };
}

export function DraftRecovery({
  editor,
  notes,
  showAnnotations,
}: {
  editor: EditorSession;
  notes: Notes;
  showAnnotations(): void;
}) {
  const t = useMessages();
  const language = useLanguage();
  const store = editor.drafts;
  const { offer, error } = useSyncExternalStore(
    store?.subscribe ?? noop,
    store?.getStatus ?? (() => noDraft),
  );
  const snapshot = useSyncExternalStore(editor.subscribe, editor.getSnapshot);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [inputConflicts, setInputConflicts] = useState<InputConflict[]>([]);
  const view = store?.getView();
  const restoreDisabled =
    busy || snapshot.connection !== 'ready' || !snapshot.previewReady || snapshot.saving;

  useEffect(() => {
    if (!store) return;
    function saveSelection() {
      const { selection, sourceReady, previewReady } = editor.getSnapshot();
      if (!previewReady || (selection && !sourceReady)) return;
      store?.setSelection(selection ? editor.recoverySelection(selection) : undefined);
    }
    return editor.subscribe(saveSelection);
  }, [editor, store]);

  async function restore(draft: SavedDraft, choice: RestoreChoice) {
    if (!store || busy) return;
    setBusy(true);
    setProblem(false);
    try {
      const result = await reviewRecovery(editor, draft, notes, store);
      setConflicts(result.conflicts);
      setInputConflicts(result.inputConflicts);
      if (
        (result.conflicts.length || result.inputConflicts.length) &&
        (choice === 'review' ||
          result.conflicts.some((file) => !conflicts.includes(file)) ||
          JSON.stringify(result.inputConflicts) !== JSON.stringify(inputConflicts))
      )
        return;
      const conflicting = new Set(
        result.inputConflicts.map(({ saved }) => propertyDraftKey(saved)),
      );
      const fields =
        choice === 'keep-current'
          ? result.fields.filter((field) => !conflicting.has(propertyDraftKey(field)))
          : result.fields;
      if (result.staged) {
        if (!editor.staged.restore(result.staged)) throw Error('Another draft is already open.');
        editor.replayRecoveredStage();
      } else if (fields.length) {
        editor.staged.setMode(fields.at(-1)?.mode ?? 'instant');
      }
      if (result.annotation) {
        notes.setComposer(result.annotation);
        showAnnotations();
      }
      const layer = result.layer ?? (fields[0] && editor.recoveryLayer(fields[0].target));
      if (layer) editor.select(layer);
      store.consume(fields);
      dialog.current?.close();
    } catch {
      setProblem(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error && (
        <span role="alert">
          {t('Could not store drafts in this tab. Browser storage may be full or unavailable.')}
        </span>
      )}
      {offer && (
        <>
          <Button
            size="sm"
            variant="ghost"
            label={t('Review recovered draft')}
            onClick={() => {
              setProblem(false);
              setConflicts([]);
              setInputConflicts([]);
              dialog.current?.showModal();
            }}
          />
          <dialog
            ref={dialog}
            className="staged-dialog"
            aria-modal="true"
            aria-labelledby="draft-recovery-title"
            onCancel={(event) => {
              if (busy) event.preventDefault();
            }}
          >
            <div className="staged-dialog-body">
              <header>
                <div>
                  <h2 id="draft-recovery-title">{t('Review recovered draft')}</h2>
                  <p>
                    {new Intl.DateTimeFormat(language, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(offer.savedAt)}
                  </p>
                  <p>
                    {t(
                      'Drafts are kept in this browser tab for 7 days. Choose Discard to delete this draft now.',
                    )}
                  </p>
                </div>
              </header>
              <div className="staged-review">
                {offer.staged && (
                  <>
                    <h3>{t('Staged changes')}</h3>
                    <ul>
                      {offer.staged.entries.map(({ edit }, index) => (
                        <li key={index}>
                          <span>
                            {edit.file}:{edit.line}
                          </span>
                          <pre>{JSON.stringify(edit.change, null, 2)}</pre>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {offer.annotation && (
                  <>
                    <h3>{t('Annotation')}</h3>
                    <p>{offer.annotation.text}</p>
                  </>
                )}
                {offer.fields.length > 0 && (
                  <>
                    <h3>{t('Unfinished property inputs')}</h3>
                    <ul>
                      {offer.fields.map((field, index) => (
                        <li key={index}>
                          {field.property} · {field.value} · {field.target.source}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {offer.selection && (
                  <p>
                    {t('Selected layer')} · {offer.selection.source}
                  </p>
                )}
                {view && (
                  <p>
                    {t('Zoom')} ·{' '}
                    {view.zoom === null ? t('Fit') : Math.round(view.zoom * 100) + '%'}
                  </p>
                )}
                {conflicts.length > 0 && (
                  <div role="alert">
                    <p className="staged-error">
                      {t('These draft items conflict with the current source or editing target.')}
                    </p>
                    <ul>
                      {conflicts.map((file) => (
                        <li key={file}>{file}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {inputConflicts.length > 0 && (
                  <div role="alert">
                    <p className="staged-error">
                      {t('Some properties have both a current and a saved input.')}
                    </p>
                    <ul>
                      {inputConflicts.map(({ saved, current }) => (
                        <li key={propertyDraftKey(saved)}>
                          {saved.property} · {t('Current input {0}', current.value)} ·{' '}
                          {t('Saved input {0}', saved.value)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {problem && (
                  <p role="alert" className="staged-error">
                    {t('Could not check draft sources. Try again when the editor is ready.')}
                  </p>
                )}
              </div>
              <footer>
                <Button
                  size="sm"
                  variant="ghost"
                  label={t('Close')}
                  isDisabled={busy}
                  onClick={() => dialog.current?.close()}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  label={t('Discard')}
                  isDisabled={busy}
                  onClick={() => {
                    dialog.current?.close();
                    store?.consume();
                  }}
                />
                {inputConflicts.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    label={t('Keep current inputs and restore matching items')}
                    isDisabled={restoreDisabled}
                    onClick={() => void restore(offer, 'keep-current')}
                  />
                )}
                <Button
                  size="sm"
                  variant="primary"
                  label={t(
                    inputConflicts.length
                      ? 'Replace current inputs with saved values'
                      : conflicts.length
                        ? 'Discard conflicts and restore matching items'
                        : 'Restore draft',
                  )}
                  isDisabled={restoreDisabled}
                  isLoading={busy}
                  onClick={() =>
                    void restore(
                      offer,
                      inputConflicts.length
                        ? 'restore-saved'
                        : conflicts.length
                          ? 'keep-current'
                          : 'review',
                    )
                  }
                />
              </footer>
            </div>
          </dialog>
        </>
      )}
    </>
  );
}
