import { stagedEditKey } from './staged.js';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { ArchiveRestore } from 'lucide-react';
import { layerDisplayName, layerPath, type Layer } from './editor-model.js';
import type { useAnnotations } from './annotations.js';
import {
  latestPropertyDrafts,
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
type WaitingReason = 'unidentified-layer' | 'remaining-inputs';
type ReplacementBlock = { fields: DraftProperty[]; staged: boolean };
type LayerChoices = Record<string, string>;
const noDraft = { offer: undefined, error: false };
const noop = () => () => {};
const writebackMode = (field?: DraftProperty) => field?.mode ?? 'instant';
const destinationKey = (field: DraftProperty, instanceId: string) =>
  propertyDraftKey({ ...field, target: { ...field.target, instanceId } });

async function openRecoveryPath(editor: EditorSession, path: string, matches: () => boolean) {
  const previous = editor.getSnapshot();
  const navigating = previous.previewPath !== path;
  function hasRecoverableLayer() {
    const incoming = editor.getSnapshot();
    return (
      incoming.previewReady &&
      incoming.previewPath === path &&
      (!navigating || incoming.layers !== previous.layers) &&
      matches()
    );
  }
  if (hasRecoverableLayer()) return true;
  return new Promise<boolean>((resolve) => {
    const unsubscribe = editor.subscribe(() => {
      if (hasRecoverableLayer()) finish(true);
    });
    const timeout = setTimeout(() => finish(hasRecoverableLayer()), 4000);
    function finish(ready: boolean) {
      clearTimeout(timeout);
      unsubscribe();
      resolve(ready);
    }
    if (navigating) editor.openAnnotationPath(path);
  });
}

async function reviewRecovery(
  editor: EditorSession,
  draft: SavedDraft,
  notes: Notes,
  store: DraftStorage,
  choices: LayerChoices,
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
  const validFields = draft.fields.filter((field) =>
    [field.target, ...field.revisions].map(check).every(Boolean),
  );
  const selection = draft.selection && check(draft.selection) ? draft.selection : undefined;
  const chosenTarget = (field: DraftProperty): DraftSelection => {
    const instanceId = choices[propertyDraftKey(field)];
    return instanceId ? { ...field.target, instanceId, shared: true } : field.target;
  };
  const targetsByPage = new Map<string, DraftSelection[]>();
  const targets = validFields.map(chosenTarget).reverse();
  if (selection) {
    if (!targets.length || targets.some(({ path }) => path === selection.path))
      targets.unshift(selection);
    else targets.push(selection);
  }
  for (const target of targets) {
    const pageTargets = targetsByPage.get(target.path) ?? [];
    pageTargets.push(target);
    targetsByPage.set(target.path, pageTargets);
  }
  let readyPage: string | undefined;
  for (const [path, pageTargets] of targetsByPage) {
    if (
      await openRecoveryPath(editor, path, () =>
        pageTargets.some((target) => editor.matchDraftTarget(target).layer),
      )
    ) {
      readyPage = path;
      break;
    }
  }
  if (!readyPage) {
    for (const [path] of targetsByPage) {
      const shared = validFields.filter(({ target }) => target.path === path && target.shared);
      if (
        shared.length &&
        (await openRecoveryPath(editor, path, () =>
          shared.some(({ target }) => editor.draftLayerCandidates(target).length),
        ))
      ) {
        readyPage = path;
        break;
      }
    }
  }
  const deferredFields: DraftProperty[] = [];
  const pendingTargets = new Map<string, Layer[]>();
  const blockedDestinations = new Set<string>();
  const matches = await Promise.all(
    validFields.map(async (field) => {
      const key = propertyDraftKey(field);
      const manual = !!choices[key];
      const match = editor.matchDraftTarget(chosenTarget(field));
      if (
        manual &&
        field.target.path === readyPage &&
        match.layer &&
        !(await editor.verifyManualDraftDestination({ ...field, target: match.target }))
      )
        blockedDestinations.add(key);
      return { field, manual, match };
    }),
  );
  const occupied = new Set(
    matches.flatMap(({ field, manual, match }) =>
      !manual && field.target.path === readyPage && match.layer
        ? [destinationKey(field, match.layer.instanceId)]
        : [],
    ),
  );
  let manuallySelected: Layer | undefined;
  const fields = latestPropertyDrafts(
    matches.flatMap(({ field, manual, match }) => {
      if (
        field.target.path !== readyPage ||
        !match.layer ||
        blockedDestinations.has(propertyDraftKey(field)) ||
        (manual && occupied.has(destinationKey(field, match.layer.instanceId)))
      ) {
        deferredFields.push({ ...field, target: manual ? field.target : match.target });
        if (field.target.path === readyPage && match.target.shared)
          pendingTargets.set(propertyDraftKey(field), editor.draftLayerCandidates(field.target));
        return [];
      }
      if (manual) {
        occupied.add(destinationKey(field, match.layer.instanceId));
        if (selection?.instanceId === field.target.instanceId) manuallySelected = match.layer;
      }
      return [{ ...field, target: match.target }];
    }),
  );
  const layer =
    selection && selection.path === readyPage
      ? (manuallySelected ?? editor.matchDraftTarget(selection).layer)
      : undefined;
  const deferredSelection = layer ? undefined : selection;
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
  const inputConflicts = fields.flatMap((saved) => {
    const current = store.conflictingProperty(saved);
    return current ? [{ saved, current }] : [];
  });
  return {
    inputConflicts,
    conflicts,
    staged: restoreStaged,
    annotation: restoreAnnotation,
    fields,
    deferredFields,
    deferredSelection,
    pendingTargets,
    blockedDestinations,
    occupied,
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
  const [waiting, setWaiting] = useState<WaitingReason>();
  const [conflicts, setConflicts] = useState<ReadonlySet<string>>(() => new Set());
  const [inputConflicts, setInputConflicts] = useState<InputConflict[]>([]);
  const [choices, setChoices] = useState<LayerChoices>({});
  const [layerOptions, setLayerOptions] = useState<{
    candidates: Map<string, Layer[]>;
    occupied: Set<string>;
    blocked: Set<string>;
  }>();
  const [replacementBlock, setReplacementBlock] = useState<ReplacementBlock>();
  const savedAt = offer?.savedAt;
  const formattedSavedAt = useMemo(
    () =>
      savedAt === undefined
        ? undefined
        : new Intl.DateTimeFormat(language, {
            dateStyle: 'medium',
            timeStyle: 'short',
          }).format(savedAt),
    [language, savedAt],
  );
  const view = store?.getView();
  const blockedByGuide = (draft: SavedDraft) =>
    !!editor.staged.getSnapshot().guide &&
    (!!draft.staged || draft.fields.some((field) => writebackMode(field) === 'staged'));
  const guideBlocksRestore = !!offer && blockedByGuide(offer);
  const restoreDisabled =
    busy ||
    guideBlocksRestore ||
    snapshot.connection !== 'ready' ||
    !snapshot.previewReady ||
    snapshot.saving;

  function openReview() {
    setProblem(false);
    setWaiting(undefined);
    setConflicts(new Set());
    setInputConflicts([]);
    setReplacementBlock(undefined);
    setChoices({});
    setLayerOptions(undefined);
    dialog.current?.showModal();
  }

  useDraftSelection(editor, store);

  async function restore(draft: SavedDraft, choice: RestoreChoice) {
    if (!store || busy || blockedByGuide(draft)) return;
    setBusy(true);
    setProblem(false);
    setWaiting(undefined);
    setReplacementBlock(undefined);
    try {
      const result = await reviewRecovery(editor, draft, notes, store, choices);
      if (blockedByGuide(draft)) return;
      setLayerOptions({
        candidates: result.pendingTargets,
        occupied: result.occupied,
        blocked: result.blockedDestinations,
      });
      setConflicts(result.conflicts);
      setInputConflicts(result.inputConflicts);
      if (result.blockedDestinations.size) return;
      if (
        (result.conflicts.size || result.inputConflicts.length) &&
        (choice === 'review' ||
          [...result.conflicts].some((file) => !conflicts.has(file)) ||
          JSON.stringify(result.inputConflicts) !== JSON.stringify(inputConflicts))
      )
        return;
      const conflicting = new Set(
        result.inputConflicts.map(({ saved }) => propertyDraftKey(saved)),
      );
      const requested =
        choice === 'keep-current'
          ? result.fields.filter((field) => !conflicting.has(propertyDraftKey(field)))
          : result.fields;
      const stage = editor.staged.getSnapshot();
      const replacement = choice === 'restore-saved' && result.inputConflicts.at(-1)?.saved;
      const preferred = replacement
        ? writebackMode(replacement)
        : result.staged
          ? 'staged'
          : requested.length
            ? writebackMode(requested.at(-1))
            : stage.mode;
      const replacing = requested.filter((field) => writebackMode(field) === preferred);
      const unreplaced = store.unreplacedProperties(replacing);
      const mode = stage.count || unreplaced.length ? stage.mode : preferred;
      if (replacement && mode !== preferred) {
        setReplacementBlock({ fields: unreplaced, staged: stage.count > 0 });
        return;
      }
      const fields = requested.filter((field) => writebackMode(field) === mode);
      const restoreStaged = mode === 'staged' ? result.staged : undefined;
      const deferredStage = mode === 'instant' ? result.staged : undefined;
      const deferredFields = [
        ...result.deferredFields,
        ...requested.filter((field) => writebackMode(field) !== mode),
      ];
      const deferred =
        deferredStage || deferredFields.length || result.deferredSelection
          ? {
              staged: deferredStage,
              fields: deferredFields,
              selection: result.deferredSelection,
              savedAt: draft.savedAt,
            }
          : undefined;
      if (
        deferred &&
        !fields.length &&
        !restoreStaged &&
        !result.annotation &&
        choice === 'review'
      ) {
        setWaiting(
          result.deferredFields.some(({ target }) => target.shared)
            ? 'unidentified-layer'
            : 'remaining-inputs',
        );
        return;
      }
      if (restoreStaged) {
        if (!editor.staged.restore(restoreStaged)) throw Error('Another draft is already open.');
        editor.replayRecoveredStage();
      } else if (fields.length) {
        editor.staged.setMode(mode);
      }
      if (result.annotation) {
        notes.setComposer(result.annotation);
        showAnnotations();
      }
      const layer = result.layer ?? (fields[0] && editor.matchDraftTarget(fields[0].target).layer);
      if (layer) editor.select(layer);
      store.consume(fields, deferred);
      dialog.current?.close();
    } catch {
      setProblem(true);
    } finally {
      setBusy(false);
    }
  }

  function renderLayerChoice(field: DraftProperty) {
    const key = propertyDraftKey(field);
    const candidates = layerOptions?.candidates.get(key);
    if (!candidates?.length) return null;
    const selected = choices[key] ?? '';
    const labels = candidates.map(
      (candidate) =>
        layerPath(snapshot.layers, candidate.instanceId)?.map(layerDisplayName).join(' › ') ??
        layerDisplayName(candidate),
    );
    return (
      <p>
        <label>
          {t('Layer for {0} {1}', field.property, field.value)}{' '}
          <select
            value={candidates.some(({ instanceId }) => instanceId === selected) ? selected : ''}
            disabled={busy}
            onChange={(event) => setChoices({ ...choices, [key]: event.currentTarget.value })}
          >
            <option value="">{t('Choose a layer')}</option>
            {candidates.map(({ instanceId }, index) => {
              const destination = destinationKey(field, instanceId);
              const assigned = offer?.fields.some((other) => {
                const otherKey = propertyDraftKey(other);
                return (
                  otherKey !== key &&
                  choices[otherKey] === instanceId &&
                  destinationKey(other, instanceId) === destination
                );
              });
              const label = labels[index];
              return (
                <option
                  key={instanceId}
                  value={instanceId}
                  disabled={assigned || layerOptions?.occupied.has(destination)}
                >
                  {labels.filter((other) => other === label).length > 1
                    ? `${label} (${index + 1})`
                    : label}
                </option>
              );
            })}
          </select>
        </label>
        {layerOptions?.blocked.has(key) && (
          <span role="alert" className="staged-error">
            {' '}
            {t(
              'The saved write destination could not be verified for this layer. The input is still saved.',
            )}
          </span>
        )}
      </p>
    );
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
            className="draft-recovery-wide"
            size="sm"
            variant="ghost"
            label={t('Review recovered draft')}
            onClick={openReview}
          />
          <IconButton
            className="draft-recovery-compact"
            size="sm"
            variant="ghost"
            label={t('Review recovered draft')}
            tooltip={t('Review recovered draft')}
            icon={<Icon icon={ArchiveRestore} size="sm" />}
            onClick={openReview}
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
                  <p>{formattedSavedAt}</p>
                  <p>
                    {t(
                      'Drafts are kept in this browser tab for 7 days. Choose Discard to delete this draft now.',
                    )}
                  </p>
                </div>
              </header>
              <div className="staged-review">
                {guideBlocksRestore && (
                  <p role="status">
                    {t(
                      'Skip the first edit guide before restoring Staged inputs. Your draft is still saved.',
                    )}
                  </p>
                )}
                <DraftContents offer={offer} view={view} renderLayerChoice={renderLayerChoice} />
                <RecoveryFeedback
                  conflicts={conflicts}
                  inputConflicts={inputConflicts}
                  waiting={waiting}
                  replacementBlock={replacementBlock}
                  problem={problem}
                />
              </div>
              <RecoveryActions
                busy={busy}
                restoreDisabled={restoreDisabled}
                hasInputConflicts={inputConflicts.length > 0}
                hasConflicts={conflicts.size > 0}
                close={() => dialog.current?.close()}
                discard={() => store?.consume()}
                restore={(choice) => void restore(offer, choice)}
              />
            </div>
          </dialog>
        </>
      )}
    </>
  );
}

function DraftContents({
  offer,
  view,
  renderLayerChoice,
}: {
  offer: SavedDraft;
  view: ReturnType<DraftStorage['getView']>;
  renderLayerChoice: (field: DraftProperty) => React.ReactNode;
}) {
  const t = useMessages();
  return (
    <>
      {' '}
      {offer.staged && (
        <>
          <h3>{t('Staged changes')}</h3>
          <ul>
            {offer.staged.entries.map(({ edit }) => (
              <li key={stagedEditKey(edit)}>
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
            {offer.fields.map((field) => (
              <li key={propertyDraftKey(field)}>
                {field.property} · {field.value} · {field.target.source} · {field.target.path} ·{' '}
                {t(writebackMode(field) === 'staged' ? 'Staged' : 'Instant')}
                {renderLayerChoice(field)}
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
          {t('Zoom')} · {view.zoom === null ? t('Fit') : Math.round(view.zoom * 100) + '%'}
        </p>
      )}
    </>
  );
}

function RecoveryFeedback({
  conflicts,
  inputConflicts,
  waiting,
  replacementBlock,
  problem,
}: {
  conflicts: ReadonlySet<string>;
  inputConflicts: InputConflict[];
  waiting?: WaitingReason;
  replacementBlock?: ReplacementBlock;
  problem: boolean;
}) {
  const t = useMessages();
  return (
    <>
      {' '}
      {conflicts.size > 0 && (
        <div role="alert">
          <p className="staged-error">
            {t('These draft items conflict with the current source or editing target.')}
          </p>
          <ul>
            {[...conflicts].map((file) => (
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
      {waiting && (
        <p role="status">
          {t(
            waiting === 'unidentified-layer'
              ? 'Some inputs are still saved. Their source renders multiple layers and the original layer could not be identified.'
              : 'Inputs for another page or writeback mode are still waiting to be restored.',
          )}
        </p>
      )}
      {replacementBlock && (
        <div role="status">
          <p>
            {t(
              'To use the saved values, first apply or discard the following items to switch writeback modes.',
            )}
          </p>
          <ul>
            {replacementBlock.staged && <li>{t('Staged changes')}</li>}
            {replacementBlock.fields.map((field) => (
              <li key={propertyDraftKey(field)}>
                {field.property} · {t('Current input {0}', field.value)} · {field.target.path}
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
    </>
  );
}

function RecoveryActions({
  busy,
  restoreDisabled,
  hasInputConflicts,
  hasConflicts,
  close,
  discard,
  restore,
}: {
  busy: boolean;
  restoreDisabled: boolean;
  hasInputConflicts: boolean;
  hasConflicts: boolean;
  close(): void;
  discard(): void;
  restore(choice: RestoreChoice): void;
}) {
  const t = useMessages();
  const primary = hasInputConflicts
    ? { label: t('Replace current inputs with saved values'), choice: 'restore-saved' as const }
    : hasConflicts
      ? {
          label: t('Discard conflicts and restore matching items'),
          choice: 'keep-current' as const,
        }
      : { label: t('Restore draft'), choice: 'review' as const };
  return (
    <footer>
      <Button size="sm" variant="ghost" label={t('Close')} isDisabled={busy} onClick={close} />
      <Button
        size="sm"
        variant="ghost"
        label={t('Discard')}
        isDisabled={busy}
        onClick={() => {
          close();
          discard();
        }}
      />
      {hasInputConflicts && (
        <Button
          size="sm"
          variant="ghost"
          label={t('Keep current inputs and restore matching items')}
          isDisabled={restoreDisabled}
          onClick={() => restore('keep-current')}
        />
      )}
      <Button
        size="sm"
        variant="primary"
        label={primary.label}
        isDisabled={restoreDisabled}
        isLoading={busy}
        onClick={() => restore(primary.choice)}
      />
    </footer>
  );
}

function useDraftSelection(editor: EditorSession, store: EditorSession['drafts']) {
  useEffect(() => {
    if (!store) return;
    let previous = editor.getSnapshot();
    function saveSelection() {
      const next = editor.getSnapshot();
      const { selection, sourceReady, previewReady } = next;
      const frameChanged =
        !previous.previewReady ||
        previous.previewDocumentId !== next.previewDocumentId ||
        previous.previewPath !== next.previewPath ||
        previous.layers !== next.layers;
      previous = next;
      if (previewReady && frameChanged)
        store?.rebindProperties((target) => editor.matchDraftTarget(target).target);
      if (!previewReady || (selection && !sourceReady)) return;
      store?.setSelection(selection ? editor.recoverySelection(selection) : undefined);
    }
    return editor.subscribe(saveSelection);
  }, [editor, store]);
}
