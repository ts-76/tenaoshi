import { confirmAction } from './confirm-dialog.js';
import { useMessages, detailError, useLanguage, message, type Language } from './language.js';
import { CssComparison } from './css-comparison.js';
import {
  startTransition,
  useActionState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import {
  Check,
  MessageSquarePlus,
  MessagesSquare,
  Sparkles,
  SquareMousePointer,
} from 'lucide-react';
import type {
  Annotation,
  AnnotationAnchor,
  AnnotationViewport,
  InlineStyleReference,
  InlineStyleScan,
  AnnotationReviewGroup,
} from '@tenaoshi/core';
import type { EditorConfig } from '../editor-html.js';
import { SourceDiff } from './staged-controls.js';
import './annotations.css';
import type { DraftAnnotation } from './draft-storage.js';
import type { EditorSession } from './session.js';
import { copyText, inLanguage, type AgentActivity } from './agent-link.js';

type Command =
  | {
      action: 'create';
      text: string;
      anchor: AnnotationAnchor;
      sourceDigest?: string | null;
      draftId?: string;
    }
  | { action: 'edit'; id: string; text: string }
  | { action: 'delete'; id: string }
  | { action: 'submit'; ids: string[] }
  | { action: 'scan-inline' }
  | {
      action: 'submit-inline';
      batchId: string;
      items: InlineStyleReference[];
      viewport: AnnotationViewport;
    }
  | { action: 'reject-css'; batchId: string; part: string }
  | { action: 'reject-jsx'; batchId: string; annotationId: string }
  | { action: 'review'; batchId: string }
  | { action: 'apply'; batchId: string; groups: string[] };

/** Save one note and hand it to the agent in a single step. */
type AskCommand = {
  action: 'ask';
  note: Extract<Command, { action: 'create' | 'edit' }>;
};

type Activity = AgentActivity;
type Reply = {
  activity?: Activity;
  annotations: Annotation[];
  annotation?: Annotation;
  groups?: AnnotationReviewGroup[];
  scan?: InlineStyleScan;
  batchId?: string;
  error?: string;
};

type AgentRequest = Extract<Command, { action: 'submit' | 'submit-inline' }> | AskCommand;
type Copy = { batchId: string; state: 'copied' | 'manual' };
type Review = { batchId: string; groups: AnnotationReviewGroup[]; selected: string[] };

function agentPrompt(batchId: string, language: Language) {
  const prompt = `Use the Tenaoshi MCP server to process annotation batch ${batchId}. Call begin_annotation_batch directly. Inspect only selected items and related styles using read_annotation_styles for JSX imports. Inspect templates directly. SCSS is inspection-only. If an edit requires SCSS, report needs_review and omit dependent changes. Group independent edits by annotationId, then return proposed changes to Tenaoshi for my review.`;
  return inLanguage(prompt, language);
}

const labels: Record<Annotation['status'], string> = {
  draft: 'Draft',
  queued: 'Queued',
  running: 'In progress',
  done: 'Done',
  needs_review: 'Needs attention',
  applied: 'Applied',
};

export function useAnnotations(config: EditorConfig, visible: boolean, editor: EditorSession) {
  const language = useLanguage();
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [activity, setActivity] = useState<Activity>();
  const [loadError, setLoadError] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const [composer, updateComposer] = useState<DraftAnnotation>();
  function setComposer(next?: DraftAnnotation) {
    if (!next) {
      editor.drafts?.setAnnotation();
      updateComposer(undefined);
      return;
    }
    const draft = next.id || next.createId ? next : { ...next, createId: crypto.randomUUID?.() };
    const { x, y, viewportWidth, viewportHeight, source, kind } = draft.anchor;
    editor.drafts?.setAnnotation(
      draft.id && draft.text === draft.originalText
        ? undefined
        : {
            id: draft.id,
            createId: draft.createId,
            originalText: draft.originalText,
            text: draft.text,
            sourceDigest: draft.sourceDigest,
            file: editor.recoveryFile(source),
            anchor: {
              url: draft.anchor.url.split(/[?#]/, 1)[0],
              x,
              y,
              viewportWidth,
              viewportHeight,
              source,
              kind,
            },
          },
    );
    updateComposer(draft);
  }
  const [review, setReview] = useState<Review>();
  const [inlineScan, setInlineScan] = useState<InlineStyleScan>();
  const [scanOpen, setScanOpen] = useState(false);
  const [checked, setChecked] = useState<ReadonlySet<string> | null>(null);
  const [lastQueuedBatch, setLastQueuedBatch] = useState<string>();
  const [copy, setCopy] = useState<Copy>();
  const batchWaiter = useRef<{ resolve(batchId: string): void; reject(): void }>(undefined);
  const version = useRef(0);
  const dispatching = useRef(false);
  const received = useRef('');
  const url = config.annotationsUrl;

  // The panel polls every 1.5s. Keep the same list when nothing changed so an
  // idle poll does not re-render the whole editor.
  const receive = useCallback((list: Annotation[]) => {
    const body = JSON.stringify(list);
    if (body === received.current) return;
    received.current = body;
    setAnnotations(list);
  }, []);

  const request = useCallback(
    async (command?: Command, signal?: AbortSignal): Promise<Reply> => {
      if (!url) throw new Error('Annotations are unavailable in this editor.');
      const response = await fetch(url, {
        method: command ? 'POST' : 'GET',
        credentials: 'same-origin',
        headers: {
          Authorization: `Bearer ${config.token}`,
          ...(command ? { 'Content-Type': 'application/json' } : {}),
        },
        body: command ? JSON.stringify(command) : undefined,
        signal,
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => undefined);
        throw new Error(failure?.error ?? 'Could not load annotations.');
      }
      const result = (await response.json().catch(() => undefined)) as Reply | undefined;
      if (!Array.isArray(result?.annotations)) {
        throw new Error(result?.error ?? 'Could not load annotations.');
      }
      return result;
    },
    [url, config.token],
  );

  const [error, run, pending] = useActionState(
    async (_: string | undefined, input: Command | AskCommand) => {
      version.current++;
      try {
        let command: Command;
        if (input.action === 'ask') {
          // Save first, so that the note survives when queueing it fails.
          const { annotation, annotations } = await request(input.note);
          receive(annotations);
          const id = annotation?.id ?? (input.note.action === 'edit' ? input.note.id : undefined);
          setComposer(undefined);
          if (!id) throw new Error('Could not update annotations.');
          setFocus(id);
          command = { action: 'submit', ids: [id] };
        } else command = input;
        const result = await request(command);
        receive(result.annotations);
        setLoadError(undefined);
        if (command.action === 'create' || command.action === 'edit') {
          setComposer(undefined);
          if (command.action === 'create') {
            const created = result.annotation;
            if (created) {
              setFocus(created.id);
              setChecked((previous) => previous && new Set([...previous, created.id]));
            }
          }
        } else if (command.action === 'submit') {
          setChecked(null);
          setLastQueuedBatch(result.batchId);
          if (result.batchId) batchWaiter.current?.resolve(result.batchId);
        } else if (command.action === 'scan-inline') {
          setInlineScan(result.scan);
        } else if (command.action === 'submit-inline') {
          setScanOpen(false);
          setLastQueuedBatch(result.batchId);
          if (result.batchId) batchWaiter.current?.resolve(result.batchId);
        } else if (command.action === 'review') {
          const groups = result.groups ?? [];
          setReview({
            batchId: command.batchId,
            groups,
            selected: groups
              .filter((group) => group.files.length && !group.error)
              .map((group) => group.id),
          });
        } else if (
          command.action === 'apply' ||
          command.action === 'reject-css' ||
          command.action === 'reject-jsx'
        ) {
          setReview(undefined);
        } else if (command.action === 'delete' && command.id === focus) {
          setFocus(undefined);
          setComposer(undefined);
        }
      } catch (error) {
        return error instanceof Error ? error.message : 'Could not update annotations.';
      } finally {
        // A request that did not return a batch has nothing to copy.
        batchWaiter.current?.reject();
        batchWaiter.current = undefined;
        version.current++;
        dispatching.current = false;
      }
    },
    undefined,
  );

  // Keep looking for a result after the user leaves the panel.
  const following =
    visible || annotations.some(({ status }) => status === 'queued' || status === 'running');
  useEffect(() => {
    if (!url || !following || pending) return;
    const controller = new AbortController();
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const current = version.current;
      try {
        const result = await request(undefined, controller.signal);
        if (active && current === version.current) {
          receive(result.annotations);
          const next = result.activity;
          setActivity((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
          setLoadError(undefined);
        }
      } catch (error) {
        if (active && current === version.current) {
          setLoadError(error instanceof Error ? error.message : 'Could not load annotations.');
        }
      }
      if (active) timer = setTimeout(refresh, 1500);
    }
    void refresh();
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [url, following, pending, request, receive]);

  const drafts = annotations.filter((note) => note.status === 'draft').map((note) => note.id);
  const selected = checked ? drafts.filter((id) => checked.has(id)) : drafts;
  const queued = annotations.filter((note) => note.status === 'queued');
  const queuedBatchId = queued.some((note) => note.batchId === lastQueuedBatch)
    ? lastQueuedBatch
    : queued.at(-1)?.batchId;
  function toggleDraft(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChecked(next);
  }
  function send(command: Command | AskCommand) {
    if (dispatching.current) return;
    dispatching.current = true;
    startTransition(() => run(command));
  }
  /** One click records the selected items as a batch and copies the agent prompt that names it. */
  function requestAgent(command: AgentRequest) {
    if (dispatching.current) return;
    const batch = new Promise<string>((resolve, reject) => {
      batchWaiter.current = {
        resolve,
        reject: () => reject(new Error('The request was not created.')),
      };
    });
    setCopy(undefined);
    copyText(batch.then((batchId) => agentPrompt(batchId, language))).then(
      async () => setCopy({ batchId: await batch, state: 'copied' }),
      () =>
        batch.then(
          (batchId) => setCopy({ batchId, state: 'manual' }),
          () => undefined,
        ),
    );
    send(command);
  }
  async function copyAgain(batchId: string) {
    try {
      await copyText(agentPrompt(batchId, language));
      setCopy({ batchId, state: 'copied' });
    } catch {
      setCopy({ batchId, state: 'manual' });
    }
  }

  return {
    annotations,
    activity: loadError ? undefined : activity,
    focus,
    setFocus,
    composer,
    setComposer,
    async checkComposer(draft: DraftAnnotation) {
      const { annotations: list } = await request();
      const saved = list.find((note) => note.id === (draft.id ?? draft.createId));
      if (saved?.text === draft.text.trim()) return 'saved';
      if (!draft.id && saved) return 'conflict';
      if (draft.id && (saved?.status !== 'draft' || saved.text !== draft.originalText))
        return 'conflict';
      return 'ready';
    },
    review,
    async verifyGroup(batchId: string, group: AnnotationReviewGroup, signal: AbortSignal) {
      const result = await request({ action: 'review', batchId }, signal);
      const fresh = result.groups?.find((item) => item.id === group.id);
      return !!(fresh?.css || fresh?.jsx) && JSON.stringify(fresh) === JSON.stringify(group);
    },
    toggleGroup(id: string) {
      setReview(
        (current) =>
          current && {
            ...current,
            selected: current.selected.includes(id)
              ? current.selected.filter((key) => key !== id)
              : [...current.selected, id],
          },
      );
    },
    closeReview: () => setReview(undefined),
    inlineScan,
    scanOpen,
    closeScan: () => setScanOpen(false),
    scanInline() {
      setInlineScan(undefined);
      setScanOpen(true);
      send({ action: 'scan-inline' });
    },
    error: error ?? loadError,
    pending,
    selected,
    queuedBatchId,
    toggleDraft,
    send,
    requestAgent,
    copyAgain,
    copy: copy && copy.batchId === queuedBatchId ? copy.state : undefined,
  };
}

type Annotations = ReturnType<typeof useAnnotations>;

/** The latest request still waiting for an agent: how its prompt reached the clipboard, or the prompt to copy. */
function AgentHistory({ notes }: { notes: Annotations }) {
  const t = useMessages();
  const { activity, annotations } = notes;
  const batches = new Map<string, Annotation[]>();
  for (const note of annotations) {
    if (!note.batchId) continue;
    const group = batches.get(note.batchId) ?? [];
    group.push(note);
    batches.set(note.batchId, group);
  }
  return (
    <details className="annotation-activity">
      <summary>{t('MCP activity')}</summary>
      {activity ? (
        <>
          <p>
            {t(
              {
                off: 'Preview sharing off',
                shared: 'One tab sharing',
                multiple: 'Multiple tabs sharing — select only one',
              }[activity.sharing],
            )}
          </p>
          <p>
            {activity.lastToolAt === null
              ? t('No MCP tool calls since startup')
              : t('Last MCP tool call: {0}', new Date(activity.lastToolAt).toLocaleString())}
          </p>
          {!batches.size && <p>{t('No submitted requests')}</p>}
          {[...batches].reverse().map(([batchId, items]) => {
            const counts = new Map<string, number>();
            for (const item of items) counts.set(item.status, (counts.get(item.status) ?? 0) + 1);
            const ready =
              !counts.has('queued') &&
              !counts.has('running') &&
              items.some((n) => n.status === 'done' && n.hasProposal);
            return (
              <div key={batchId} className="annotation-request">
                <strong title={batchId}>{t('Request {0}', batchId.slice(0, 8))}</strong>
                <span>
                  {Object.entries(labels)
                    .filter(([status]) => counts.has(status))
                    .map(([status, label]) => t(label) + ' × ' + counts.get(status))
                    .join(' · ')}
                </span>
                {ready && (
                  <Button
                    label={t('Review pending proposal')}
                    size="sm"
                    variant="secondary"
                    isDisabled={notes.pending}
                    onClick={() => notes.send({ action: 'review', batchId })}
                  />
                )}
              </div>
            );
          })}
        </>
      ) : (
        <p>{t('MCP activity unavailable')}</p>
      )}
    </details>
  );
}

function AgentHandoff({ notes, batchId }: { notes: Annotations; batchId: string }) {
  const t = useMessages();
  const language = useLanguage();

  return (
    <div className="annotation-handoff">
      {notes.copy === 'copied' ? (
        <p role="status">{t('Prompt copied. Paste it into your MCP-connected coding agent.')}</p>
      ) : (
        <p>{t('Paste this prompt into your MCP-connected coding agent to start the request.')}</p>
      )}
      {notes.copy === 'manual' && (
        <textarea
          aria-label={t('Agent prompt')}
          value={agentPrompt(batchId, language)}
          readOnly
          rows={3}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
      <Button
        label={notes.copy === 'copied' ? t('Copy again') : t('Copy prompt')}
        size="sm"
        variant="secondary"
        onClick={() => void notes.copyAgain(batchId)}
      />
    </div>
  );
}

function AnnotationItem({
  note,
  index,
  notes,
  selected,
  editingDisabled,
  onFocus,
}: {
  note: Annotation;
  index: number;
  notes: Annotations;
  selected: boolean;
  editingDisabled: boolean;
  onFocus(note: Annotation): void;
}) {
  const t = useMessages();
  const { pending } = notes;
  return (
    <article
      className="annotation-item"
      data-annotation-id={note.id}
      data-active={note.id === notes.focus}
    >
      {note.status === 'draft' && (
        <label className="annotation-select">
          <input
            type="checkbox"
            aria-label={t('Include annotation {0}', index + 1)}
            checked={selected}
            disabled={pending}
            onChange={() => notes.toggleDraft(note.id)}
          />
        </label>
      )}
      <button
        type="button"
        className="annotation-jump"
        aria-label={t('Go to annotation {0}', index + 1)}
        aria-describedby={`annotation-note-${note.id}`}
        onClick={() => onFocus(note)}
      >
        <span className="annotation-number">{index + 1}</span>
        <span>
          <span className="annotation-state" data-status={note.status}>
            {(note.status === 'done' || note.status === 'applied') && (
              <Check size={13} aria-hidden="true" />
            )}
            {t(labels[note.status])}
          </span>
          <span className="annotation-target">
            {note.anchor.kind === 'source'
              ? note.anchor.source
              : note.anchor.label || note.anchor.url}
          </span>
        </span>
        <span className="annotation-note" id={`annotation-note-${note.id}`}>
          {note.text}
        </span>
      </button>
      {note.cssApproval && (
        <p className="annotation-result">
          {t(
            'CSS · {0} of {1} applied · {2} rejected',
            note.cssApproval.applied,
            note.cssApproval.total,
            note.cssApproval.rejected,
          )}
        </p>
      )}
      {note.message && <p className="annotation-result">{note.message}</p>}
      {note.status === 'draft' && (
        <div className="annotation-actions">
          <Button
            label={t('Edit')}
            size="sm"
            variant="ghost"
            isDisabled={editingDisabled}
            onClick={() =>
              notes.setComposer({
                id: note.id,
                anchor: note.anchor,
                text: note.text,
                originalText: note.text,
                sourceDigest: note.sourceDigest,
              })
            }
          />
          <Button
            label={t('Delete')}
            size="sm"
            variant="ghost"
            isDisabled={editingDisabled}
            onClick={() => notes.send({ action: 'delete', id: note.id })}
          />
        </div>
      )}
      {(note.status === 'needs_review' || note.status === 'done' || note.status === 'applied') && (
        <div className="annotation-actions">
          <Button
            label={t('Create follow-up')}
            size="sm"
            variant="ghost"
            isDisabled={editingDisabled}
            onClick={() =>
              notes.setComposer({
                anchor: note.anchor,
                text: note.text,
                sourceDigest: note.sourceDigest ?? null,
              })
            }
          />
          {note.hasProposal && note.status !== 'applied' && note.batchId && (
            <Button
              label={t('Review changes')}
              size="sm"
              variant="ghost"
              isDisabled={pending}
              onClick={() =>
                note.batchId && notes.send({ action: 'review', batchId: note.batchId })
              }
            />
          )}
        </div>
      )}
    </article>
  );
}

function AnnotationForm({
  composer,
  notes,
}: {
  composer: NonNullable<Annotations['composer']>;
  notes: Annotations;
}) {
  const t = useMessages();
  const { pending } = notes;
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, [composer.id, composer.anchor]);

  const note: AskCommand['note'] = composer.id
    ? { action: 'edit', id: composer.id, text: composer.text }
    : {
        action: 'create',
        anchor: composer.anchor,
        text: composer.text,
        sourceDigest: composer.sourceDigest,
        draftId: composer.createId,
      };
  return (
    <form
      className="annotation-composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (composer.text.trim()) notes.send(note);
      }}
    >
      <label htmlFor="annotation-text">
        {t('Annotation')}
        {composer.anchor.label ? ` · ${composer.anchor.label}` : ''}
      </label>
      <textarea
        id="annotation-text"
        ref={input}
        rows={3}
        maxLength={4000}
        value={composer.text}
        disabled={pending}
        onChange={(event) => notes.setComposer({ ...composer, text: event.currentTarget.value })}
      />
      <div className="annotation-actions">
        <Button
          type="button"
          label={t('Cancel')}
          size="sm"
          variant="ghost"
          isDisabled={pending}
          onClick={() => notes.setComposer(undefined)}
        />
        <Button
          type="submit"
          label={composer.id ? t('Save') : t('Add annotation')}
          size="sm"
          variant="secondary"
          isDisabled={pending || !composer.text.trim()}
        />
        <Button
          type="button"
          label={t('Ask AI')}
          size="sm"
          variant="primary"
          icon={<Icon icon={Sparkles} size="sm" />}
          isDisabled={pending || !composer.text.trim()}
          onClick={() => notes.requestAgent({ action: 'ask', note })}
        />
      </div>
    </form>
  );
}

export function AnnotationPanel({
  notes,
  placing,
  canPlace,
  onPlace,
  onAddToSelection,
  onFocus,
  connect,
}: {
  /** Open the steps that connect a coding agent. */
  connect(): void;
  notes: Annotations;
  placing: boolean;
  canPlace: boolean;
  onPlace(): void;
  onAddToSelection?: () => void;
  onFocus(note: Annotation): void;
}) {
  const t = useMessages();

  const { annotations, composer, pending, selected } = notes;
  const editingDisabled = pending || !!composer || placing;
  const selectedNotes = new Set(selected);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!notes.focus) return;
    list.current
      ?.querySelector<HTMLElement>(`[data-annotation-id="${CSS.escape(notes.focus)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [notes.focus]);

  return (
    <div className="annotation-panel">
      <div className="annotation-toolbar">
        <Button
          label={placing ? t('Cancel pin') : t('Add pin')}
          size="sm"
          variant="secondary"
          icon={<Icon icon={MessageSquarePlus} size="sm" />}
          onClick={onPlace}
          isDisabled={!canPlace || pending || !!composer}
        />
        <Button
          label={t('Annotate layer')}
          size="sm"
          variant="secondary"
          icon={<Icon icon={SquareMousePointer} size="sm" />}
          onClick={() => onAddToSelection?.()}
          isDisabled={!onAddToSelection || editingDisabled}
        />
        <Button
          label={t('Find inline styles…')}
          size="sm"
          variant="secondary"
          aria-haspopup="dialog"
          onClick={notes.scanInline}
          isDisabled={editingDisabled}
        />
      </div>
      {notes.activity?.configured === false && (
        <div className="annotation-handoff">
          <p>{t('Connect a coding agent first. Setup takes three steps.')}</p>
          <Button label={t('Connect AI')} size="sm" variant="secondary" onClick={connect} />
        </div>
      )}
      <AgentHistory notes={notes} />
      {notes.queuedBatchId && (
        <AgentHandoff key={notes.queuedBatchId} notes={notes} batchId={notes.queuedBatchId} />
      )}
      {composer && <AnnotationForm composer={composer} notes={notes} />}
      <div className="annotation-list" ref={list}>
        {!annotations.length && !composer && (
          <div className="annotation-empty">
            <Icon icon={MessagesSquare} size="md" />
            <p>
              {placing
                ? t('Click the canvas to place a pin.')
                : t('Add notes or find inline styles, then copy a prompt for your coding agent.')}
            </p>
          </div>
        )}
        {annotations.map((note, index) => (
          <AnnotationItem
            key={note.id}
            note={note}
            index={index}
            notes={notes}
            selected={selectedNotes.has(note.id)}
            editingDisabled={editingDisabled}
            onFocus={onFocus}
          />
        ))}
      </div>
      {notes.error && (
        <p className="annotation-error" role="alert">
          {detailError(notes.error)}
        </p>
      )}
      <footer className="annotation-footer">
        <Button
          label={t('Copy agent prompt ({0})', selected.length)}
          size="sm"
          width="100%"
          onClick={() => notes.requestAgent({ action: 'submit', ids: selected })}
          isDisabled={!selected.length || editingDisabled}
        />
      </footer>
    </div>
  );
}

const maxInlineBatchSize = 100;

function inlineLocation({ file, line, column }: InlineStyleReference) {
  return `${file}:${line}:${column}`;
}

function inlineReviewRows(
  inlineScan: InlineStyleScan | undefined,
  diagnostics: boolean,
  language: Language,
) {
  const items = inlineScan?.items ?? [];

  const issueCount = items.reduce((total, item) => total + item.issues.length, 0);
  const rows = items.flatMap<{
    item: (typeof items)[number];
    key: string;
    issue: number | undefined;
    description: string;
  }>((item) => {
    const source = inlineLocation(item);
    if (!diagnostics) return [{ item, key: source, issue: undefined, description: item.preview }];
    return item.issues.map((finding, issue) => {
      const { kind, property } = finding;
      const displayValue = (entry: string) =>
        property.startsWith('--') || !entry || entry.trim() !== entry
          ? JSON.stringify(entry)
          : entry;
      const value =
        finding.kind === 'repeated'
          ? finding.values.map(displayValue).join(' → ')
          : displayValue(finding.value);
      const label =
        kind === 'repeated'
          ? message(language, 'Repeated property (source order)')
          : kind === 'duplicate'
            ? message(language, 'Duplicate declaration')
            : kind === 'color'
              ? message(language, 'Hardcoded color')
              : message(language, 'Hardcoded spacing');
      return {
        item,
        key: source + '#' + issue,
        issue,
        description: `${label} · ${property}: ${value}`,
      };
    });
  });
  return { items, rows, issueCount };
}

function InlineScanStatus({
  inlineScan,
  pending,
}: {
  inlineScan?: InlineStyleScan;
  pending: boolean;
}) {
  const t = useMessages();
  return (
    <>
      {' '}
      {!inlineScan && pending && <p role="status">{t('Scanning JSX source…')}</p>}
      {inlineScan?.limited && (
        <p>{t('The scan reached its limit. The list shows partial results.')}</p>
      )}
      {!!inlineScan?.skipped && (
        <p>{t('{0} files or folders could not be scanned.', inlineScan.skipped)}</p>
      )}
      {inlineScan && !inlineScan.items.length && (
        <p>{t('No explicit style attributes found in scanned JSX source.')}</p>
      )}
    </>
  );
}

function InlineFindings({
  rows,
  diagnostics,
  selected,
  selectedCount,
  pending,
  changeSelection,
}: {
  rows: ReturnType<typeof inlineReviewRows>['rows'];
  diagnostics: boolean;
  selected: ReadonlySet<string>;
  selectedCount: number;
  pending: boolean;
  changeSelection(next: Set<string>): void;
}) {
  const t = useMessages();
  const overLimit = selectedCount > maxInlineBatchSize;
  return (
    <>
      {' '}
      {!!rows.length && (
        <div className="inline-style-selection">
          <Button
            label={t('Select all')}
            size="sm"
            variant="secondary"
            isDisabled={pending || selectedCount === rows.length}
            onClick={() => changeSelection(new Set(rows.map((row) => row.key)))}
          />
          <Button
            label={t('Clear selection')}
            size="sm"
            variant="ghost"
            isDisabled={pending || !selectedCount}
            onClick={() => changeSelection(new Set())}
          />
        </div>
      )}
      {overLimit && (
        <p role="status">
          {t(
            diagnostics
              ? 'Select up to {0} issues per request.'
              : 'Select up to {0} locations per request.',
            maxInlineBatchSize,
          )}
        </p>
      )}
      {!!rows.length && (
        <fieldset
          className="inline-style-findings"
          aria-label={diagnostics ? t('Style diagnostics') : t('Inline style locations')}
          disabled={pending}
        >
          {rows.map(({ item, key, description }) => {
            const checked = selected.has(key);
            return (
              <label key={key}>
                <input
                  type="checkbox"
                  aria-label={diagnostics ? inlineLocation(item) + ' ' + description : key}
                  checked={checked}
                  onChange={() => {
                    const next = new Set(selected);
                    if (checked) next.delete(key);
                    else next.add(key);
                    changeSelection(next);
                  }}
                />
                <span>
                  <strong>
                    {inlineLocation(item)} · &lt;{item.element}&gt;
                  </strong>
                  <code>{description}</code>
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
    </>
  );
}

export function InlineStyleReview({
  notes,
  viewport,
}: {
  notes: Annotations;
  viewport: AnnotationViewport;
}) {
  const t = useMessages();

  const dialog = useRef<HTMLDialogElement>(null);
  const batchId = useRef<string | undefined>(undefined);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [diagnostics, setDiagnostics] = useState(false);
  const { inlineScan, pending } = notes;
  const language = useLanguage();
  const { items, rows, issueCount } = useMemo(
    () => inlineReviewRows(inlineScan, diagnostics, language),
    [inlineScan, diagnostics, language],
  );
  const sendable = rows.filter(({ key }) => selected.has(key));
  const overLimit = sendable.length > maxInlineBatchSize;

  function changeSelection(next: Set<string>) {
    batchId.current = undefined;
    setSelected(next);
  }

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="staged-dialog"
      aria-labelledby="inline-style-review-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) notes.closeScan();
      }}
    >
      <div className="staged-dialog-body">
        <header>
          <div>
            <h2 id="inline-style-review-title">{t('Inline styles')}</h2>
            {inlineScan && (
              <p>
                {t(
                  items.length === 1 ? '{0} source location' : '{0} source locations',
                  items.length,
                )}
              </p>
            )}
          </div>
          <Button
            label={t('Close')}
            size="sm"
            variant="ghost"
            isDisabled={pending}
            onClick={notes.closeScan}
          />
        </header>
        <div className="staged-review" aria-busy={pending}>
          <InlineScanStatus inlineScan={inlineScan} pending={pending} />
          {!!items.length && (
            <div className="inline-style-selection">
              <Button
                size="sm"
                variant="secondary"
                isDisabled={pending}
                label={
                  diagnostics ? t('Show all inline styles') : t('Diagnostics ({0})', issueCount)
                }
                onClick={() => {
                  changeSelection(new Set());
                  setDiagnostics(!diagnostics);
                }}
              />
            </div>
          )}
          {diagnostics && (
            <p>
              {issueCount
                ? t(
                    'Select individual issues. Duplicates include repeated properties on one element and identical declarations within the same file.',
                  )
                : t('No hardcoded colors, spacing or duplicates detected in static values.')}
            </p>
          )}
          <InlineFindings
            rows={rows}
            diagnostics={diagnostics}
            selected={selected}
            selectedCount={sendable.length}
            pending={pending}
            changeSelection={changeSelection}
          />
          {!pending && notes.error && (
            <p className="staged-error" role="alert">
              {detailError(notes.error)}
            </p>
          )}
        </div>
        <footer>
          <Button
            label={t('Rescan')}
            size="sm"
            variant="secondary"
            isDisabled={pending}
            onClick={() => {
              changeSelection(new Set());
              notes.scanInline();
            }}
          />
          <Button
            label={t('Copy agent prompt ({0})', sendable.length)}
            size="sm"
            isDisabled={!sendable.length || overLimit || pending}
            onClick={() =>
              notes.requestAgent({
                action: 'submit-inline',
                batchId: (batchId.current ??= crypto.randomUUID()),
                items: sendable.map(({ item: { file, line, column, digest }, issue }) => ({
                  issue,
                  file,
                  line,
                  column,
                  digest,
                })),
                viewport,
              })
            }
          />
        </footer>
      </div>
    </dialog>
  );
}

function ApprovalLabel({
  annotations,
  group,
  children,
}: {
  annotations: Annotation[];
  group: AnnotationReviewGroup;
  children: ReactNode;
}) {
  const t = useMessages();
  const Container = children ? 'label' : 'div';
  const index = annotations.findIndex((note) => note.id === (group.cssPart?.owner ?? group.id));
  const note = annotations[index];
  const text = useRef<HTMLSpanElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  useEffect(() => {
    const label = text.current;
    if (!label || expanded) return;
    const observer = new ResizeObserver(() => {
      setClipped(Array.from(label.children).some((line) => line.scrollHeight > line.clientHeight));
    });
    observer.observe(label);
    return () => observer.disconnect();
  }, [expanded, note?.text, note?.message]);
  return (
    <>
      <Container className="annotation-approval-heading">
        {children}
        <span
          ref={text}
          className="annotation-approval-label"
          data-expanded={expanded}
          id={'approval-' + group.id}
        >
          <span>
            {group.cssPart
              ? group.cssPart.label
              : note
                ? `#${index + 1} ${note.text}`
                : group.files.map((file) => file.file).join(', ')}
          </span>
          {note?.message && <span>{note.message}</span>}
        </span>
      </Container>
      {(clipped || expanded) && (
        <button
          className="annotation-expand"
          type="button"
          aria-expanded={expanded}
          aria-controls={'approval-' + group.id}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? t('Collapse request') : t('Show full request')} #{index + 1}
        </button>
      )}
    </>
  );
}

export function AnnotationReview({
  notes,
  isStaged,
  revision,
  previewUrl,
  previewSuffix,
  path,
}: {
  notes: Annotations;
  isStaged: boolean;
  revision: number;
  previewUrl: string;
  previewSuffix: string;
  path: string;
}) {
  const t = useMessages();

  const dialog = useRef<HTMLDialogElement>(null);
  const { review, pending } = notes;
  const selectedGroups = new Set(review?.selected);
  useEffect(() => {
    if (review && !dialog.current?.open) dialog.current?.showModal();
    if (!review && dialog.current?.open) dialog.current?.close();
  }, [review]);

  return (
    <dialog
      ref={dialog}
      className="staged-dialog"
      aria-label={t('Annotation changes')}
      onCancel={(event) => {
        if (pending) event.preventDefault();
        else notes.closeReview();
      }}
    >
      {review && (
        <div className="staged-dialog-body">
          <header>
            <h2>{t('Annotation changes')}</h2>
            <Button
              label={t('Close')}
              size="sm"
              variant="ghost"
              isDisabled={pending}
              onClick={notes.closeReview}
            />
          </header>
          <div className="staged-review">
            {review.groups.length > 1 && (
              <p>
                {t(
                  'Choose independent changes. Unchecked changes stay available for later review.',
                )}
              </p>
            )}
            {review.groups.map((group) => (
              <section key={group.id} className="annotation-review-group">
                {group.id !== review.batchId && (
                  <ApprovalLabel annotations={notes.annotations} group={group}>
                    {review.groups.length > 1 && !group.error && (
                      <input
                        type="checkbox"
                        aria-labelledby={'approval-' + group.id}
                        checked={selectedGroups.has(group.id)}
                        disabled={pending || !group.files.length}
                        onChange={() => notes.toggleGroup(group.id)}
                      />
                    )}
                  </ApprovalLabel>
                )}
                {group.together && <p>{t(group.together)}</p>}
                {group.cssPart?.canReject && (
                  <Button
                    size="sm"
                    variant="ghost"
                    label={t('Reject this CSS change')}
                    isDisabled={pending}
                    onClick={async () => {
                      const question = t('Reject this change and keep applied CSS?');
                      if (await confirmAction({ question, action: t('Reject') }))
                        notes.send({
                          action: 'reject-css',
                          batchId: review.batchId,
                          part: group.id,
                        });
                    }}
                  />
                )}
                {group.canReject && (
                  <Button
                    size="sm"
                    label={t('Reject JSX proposal')}
                    isDisabled={pending}
                    onClick={async () => {
                      const question = t('Reject this proposal without editing the source?');
                      if (await confirmAction({ question, action: t('Reject') }))
                        notes.send({
                          action: 'reject-jsx',
                          batchId: review.batchId,
                          annotationId: group.id,
                        });
                    }}
                  />
                )}
                {group.error ? (
                  <p role="alert" className="staged-error">
                    {detailError(group.error)}
                  </p>
                ) : (
                  <>
                    {group.files.length > 1 && (
                      <p>{t('These files are linked and must be applied together.')}</p>
                    )}
                    {group.cssPart && !selectedGroups.has(group.id) ? (
                      <p>{t('Pending · excluded from this approval')}</p>
                    ) : (
                      <SourceDiff files={group.files} />
                    )}
                    {group.previewReason && (
                      <p>
                        {group.previewReason === 'jsx'
                          ? t(
                              'Source diff only. Preview supports static JSX text and sibling order. Expressions, side effects and import changes are excluded.',
                            )
                          : group.previewReason === 'css'
                            ? t(
                                'Source diff only. Preview requires one unambiguous CSS value change.',
                              )
                            : t(
                                'Source diff only. Preview supports one JSX file and one CSS file at most.',
                              )}
                      </p>
                    )}
                    {(group.css || group.jsx) &&
                      !pending &&
                      !notes.error &&
                      selectedGroups.has(group.id) && (
                        <CssComparison
                          patch={group.css}
                          jsx={group.jsx}
                          revision={revision}
                          path={path}
                          previewSuffix={previewSuffix}
                          anchor={
                            notes.annotations.find(
                              (n) =>
                                n.id === (group.cssPart?.owner ?? group.id) ||
                                ((group.cssPart?.owner ?? group.id) === review.batchId &&
                                  n.batchId === review.batchId &&
                                  n.hasProposal),
                            )?.anchor
                          }
                          previewUrl={previewUrl}
                          verify={(signal) => notes.verifyGroup(review.batchId, group, signal)}
                        />
                      )}
                  </>
                )}
              </section>
            ))}
            {!review.groups.length && <p>{t('No source changes.')}</p>}
            {notes.error && (
              <p className="staged-error" role="alert">
                {detailError(notes.error)}
              </p>
            )}
            {isStaged && <p>{t('Apply or discard your staged editor changes first.')}</p>}
          </div>
          <footer>
            <Button
              label={
                review.groups.length > 1
                  ? t('Apply selected ({0})', review.selected.length)
                  : t('Apply changes')
              }
              size="sm"
              isDisabled={pending || isStaged || !review.selected.length}
              onClick={() =>
                notes.send({ action: 'apply', batchId: review.batchId, groups: review.selected })
              }
            />
          </footer>
        </div>
      )}
    </dialog>
  );
}

export function AnnotationCanvas({
  notes,
  route,
  scroll,
  width,
  height,
  scale,
  placing,
  onPlace,
  onSelect,
  center,
}: {
  notes: Annotations;
  route: string;
  scroll: { x: number; y: number };
  width: number;
  height: number;
  scale: number;
  placing: boolean;
  onPlace(point: { x: number; y: number }, viewport: { width: number; height: number }): void;
  onSelect(note: Annotation): void;
  center?: { x: number; y: number };
}) {
  const t = useMessages();

  const placement = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (placing) placement.current?.focus({ preventScroll: true });
  }, [placing]);

  function place(event: MouseEvent<HTMLButtonElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.detail === 0 ? width / 2 : (event.clientX - box.left) / scale;
    const y = event.detail === 0 ? height / 2 : (event.clientY - box.top) / scale;
    onPlace({ x, y }, { width, height });
  }

  return (
    <div className="annotation-canvas">
      {placing && (
        <button
          type="button"
          ref={placement}
          aria-label={t('Place annotation on canvas')}
          className="annotation-placement"
          onClick={place}
        >
          <span>{t('Click to place a pin')}</span>
        </button>
      )}
      {notes.annotations.map((note, index) => {
        if (note.anchor.kind === 'source' || note.anchor.url !== route) return null;
        const active = note.id === notes.focus;
        const x =
          active && center
            ? center.x
            : note.anchor.x * (width / note.anchor.viewportWidth) - scroll.x;
        const y = active && center ? center.y : note.anchor.y - scroll.y;
        if (x < 0 || x > width || y < 0 || y > height) return null;
        const complete = note.status === 'done' || note.status === 'applied';
        return (
          <button
            type="button"
            key={note.id}
            aria-label={t('Annotation {0}, {1}', index + 1, t(labels[note.status]))}
            aria-pressed={active}
            className="annotation-pin"
            data-complete={complete}
            style={{ left: x * scale, top: y * scale }}
            onClick={() => onSelect(note)}
          >
            {complete ? <Check size={14} aria-hidden="true" /> : index + 1}
          </button>
        );
      })}
    </div>
  );
}
