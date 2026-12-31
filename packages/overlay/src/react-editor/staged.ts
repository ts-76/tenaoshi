import {
  MAX_STAGED_FILES,
  MAX_STAGED_OPERATIONS,
  type AppendModuleClassChange,
  type CvaEditTarget,
  type HistoryReceipt,
  type InspectorRule,
  type SourcePreviewFile,
  type StylexChange,
  type StyleState,
  type SourcePreviewResult,
  type StagedConflict,
} from '@tenaoshi/core';
import type { MixedStyleRoute } from './style-destinations.js';
import type { DestinationDescription } from './destination-summary.js';

type Variant = { group: string; option: string };

export interface StagedEdit {
  file: string;
  expectedDigest: string;
  line: number;
  column: number;
  hash?: string | null;
  newRuleFile?: string;
  change:
    | {
        type: 'style';
        value: Record<string, string>;
        authoringRepresentation: 'tailwind';
        breakpoint?: string;
        pseudoState?: StyleState;
        variant?: Variant;
        cvaTarget?: CvaEditTarget;
      }
    | StylexChange
    | AppendModuleClassChange
    | { type: 'remove-style'; value: string[]; removeEmptyAttribute?: boolean }
    | {
        type: 'css-rule';
        value: {
          componentStyle?: InspectorRule['componentStyle'];
          dynamicColor?: { file: string; line: number; column: number; expectedDigest: string };
          astroSlot?: {
            file: string;
            line: number;
            column: number;
            expectedDigest: string;
            layoutDigest: string;
          };
          selector: string;
          media: string | null;
          property: string;
          value: string | null;
          moveToEnd?: boolean;
          important?: boolean;
          createBase?: boolean;
          createScoped?: boolean;
          baseOf?: { selector: string; media: string | null };
        };
      }
    | { type: 'append-class'; value: string }
    | {
        type: 'text';
        value: string;
        wholeLiteral?: boolean;
        renderedText?: string;
        childDigest?: string;
        astroLayoutDigest?: string;
        row?: { key: string; text: string };
      };
}

export interface PreviewTarget {
  source: string;
  instanceId: string;
  originalText?: string;
  documentId?: string;
  unique?: boolean;
  restored?: boolean;
  omitFromRecovery?: boolean;
}

export interface StagedDestinationCheck {
  target: Pick<PreviewTarget, 'source' | 'instanceId' | 'documentId' | 'unique'>;
  preferred: string;
  width?: number;
  height?: number;
  state?: StyleState;
  tailwindScope?: string;
  property: string;
  inline: boolean;
  dynamicColor?: string;
  astroLayoutDigest?: string;
  liveRoute?: MixedStyleRoute;
  key: string;
  description: DestinationDescription;
}

interface Draft {
  edit: StagedEdit;
  targets: PreviewTarget[];
  destinations?: StagedDestinationCheck[];
}

export type SavedStaged = {
  entries: Draft[];
  applied?: { file: string; digest: string }[];
};

type Mode = 'instant' | 'staged';
type Review =
  | { status: 'idle' | 'loading' | 'stale' }
  | { status: 'error'; error: string }
  | {
      status: 'ready';
      files: SourcePreviewFile[];
      revisions?: SavedStaged['applied'];
      reviewId?: string;
      conflict?: StagedConflict;
    };

export interface StagedSnapshot {
  mode: Mode;
  count: number;
  review: Review;
  applying: boolean;
  guide?: 'editing' | 'saved';
}

export function stagedEditKey(edit: StagedEdit, kind = edit.change.type) {
  const { change } = edit;
  const scope =
    change.type === 'css-rule'
      ? [change.value.selector, change.value.media, change.value.property]
      : change.type === 'style' && change.authoringRepresentation === 'tailwind'
        ? [
            'tailwind',
            change.breakpoint,
            change.pseudoState,
            change.variant?.group,
            change.variant?.option,
            change.cvaTarget?.kind,
            change.cvaTarget?.definition,
            change.cvaTarget?.dependencies,
            change.cvaTarget?.imports,
          ]
        : change.type === 'stylex'
          ? [change.variable, change.key, change.condition?.pseudo, change.condition?.media]
          : change.type === 'append-class'
            ? [change.value]
            : change.type === 'append-module-class'
              ? [change.value.binding, change.value.key]
              : [];
  return JSON.stringify([edit.file, edit.line, edit.column, kind, ...scope]);
}

export function createStagedChanges(options: {
  postToPreview(message: object, mirror?: boolean): void;
  capture(draftId: string, files: { filePath: string; expectedDigest: string }[]): void;
  release(draftId: string): void;
  requestPreview(
    edits: StagedEdit[],
    draftId: string,
    strict?: boolean,
  ): Promise<SourcePreviewResult>;
  onDraft?(draft?: SavedStaged): void;
  confirmApply?(destinations: StagedDestinationCheck[]): Promise<boolean>;
  apply(edits: StagedEdit[], reviewId: string, guided: boolean): Promise<HistoryReceipt | void>;
  guideSelection?(): string | null | undefined;
  onChange?(snapshot: StagedSnapshot): void;
}) {
  const drafts = new Map<string, Draft>();
  const listeners = new Set<() => void>();
  let draftId: string | undefined;
  let replayBlocked = false;
  let recovered = false;
  let applyingRevisions: SavedStaged['applied'];

  function persist() {
    options.onDraft?.(
      drafts.size &&
        ![...drafts.values()].some((draft) =>
          draft.targets.some((target) => target.omitFromRecovery),
        )
        ? {
            entries: [...drafts.values()].map(({ edit, targets, destinations }) => ({
              edit: {
                file: edit.file,
                line: edit.line,
                column: edit.column,
                hash: edit.hash,
                newRuleFile: edit.newRuleFile,
                expectedDigest: edit.expectedDigest,
                change: edit.change,
              },
              targets: targets.map(({ source, instanceId }) => ({ source, instanceId })),
              destinations,
            })),
            applied: applyingRevisions,
          }
        : undefined,
    );
  }
  let deferredReplay: Parameters<typeof replay>[0];
  let previousMode: Mode;
  let guideTarget: string | undefined;
  let guideRevision = 0;
  let state: StagedSnapshot = {
    mode: 'instant',
    count: 0,
    review: { status: 'idle' },
    applying: false,
  };

  function update(change: Partial<StagedSnapshot>) {
    // A replacement element can have the same source coordinates after a reload.
    if (!drafts.size) replayBlocked = false;
    else if (change.review?.status === 'ready') replayBlocked = Boolean(change.review.conflict);
    else if (change.review && change.review.status !== 'idle') replayBlocked = true;
    state = { ...state, ...change, count: drafts.size };
    options.onChange?.(state);
    for (const listener of listeners) listener();
  }

  function show(draft: Draft, mirror = false) {
    const { change } = draft.edit;
    for (const target of draft.targets) {
      if (change.type === 'text') {
        options.postToPreview(
          {
            type: 'tenaoshi:optimistic-text',
            source: target.source,
            instanceId: target.instanceId,
            value: change.value,
            channel: 'staged',
            previousValue: target.originalText,
          },
          mirror,
        );
        // previousValue describes an inline edit already in the DOM. A new frame has its own baseline.
        target.originalText = undefined;
      }
    }
  }

  function stageMany(
    entries: {
      edit: StagedEdit;
      target?: PreviewTarget;
      destinations?: StagedDestinationCheck[];
    }[],
  ) {
    if (state.mode !== 'staged' || state.applying)
      throw new Error('Wait for the staged save to finish.');
    if (state.guide && (state.guide !== 'editing' || !guideTarget))
      throw new Error('Select one editable layer for the first edit guide.');
    const next = new Map(drafts);
    const affected = new Set<string>();
    for (const { edit, target, destinations } of entries) {
      for (const draft of next.values()) {
        if (draft.edit.file !== edit.file) continue;
        if (draft.edit.expectedDigest !== edit.expectedDigest) {
          throw new Error(
            'This file changed since staging began. Discard the draft and edit the latest source.',
          );
        }
        // Check destination evidence before coalescing by selector.
        const previous = draft.edit.change;
        const a = previous.type === 'css-rule' ? previous.value : undefined;
        const b = edit.change.type === 'css-rule' ? edit.change.value : undefined;
        if (
          (a?.componentStyle || b?.componentStyle) &&
          (!a?.componentStyle || draft.destinations?.length) &&
          (!b?.componentStyle || destinations?.length)
        ) {
          const other = a?.componentStyle ? edit.change : previous;
          if (a?.componentStyle && b?.componentStyle && a.selector !== b.selector) continue;
          if (
            other.type === 'text' &&
            !other.row &&
            !other.childDigest &&
            !other.astroLayoutDigest &&
            other.renderedText === undefined &&
            ![...next.values()].some(
              ({ edit: e }) =>
                e.file === edit.file &&
                e.change.type === 'text' &&
                stagedEditKey(e) !== stagedEditKey(previous.type === 'text' ? draft.edit : edit),
            )
          )
            continue;
        }
        if (
          (a?.componentStyle || b?.componentStyle) &&
          (!a?.componentStyle ||
            !b?.componentStyle ||
            a.selector !== b.selector ||
            a.media !== b.media ||
            a.componentStyle.index !== b.componentStyle.index ||
            a.componentStyle.line !== b.componentStyle.line ||
            a.componentStyle.column !== b.componentStyle.column)
        )
          throw new Error(
            'Review the current draft before editing another component rule or its markup.',
          );
      }
      const key = stagedEditKey(edit);
      const existing = next.get(key);
      const change = edit.change;
      let nextChange = change;
      if (change.type === 'stylex' && existing?.edit.change.type === 'stylex') {
        nextChange = { ...change, styles: { ...existing.edit.change.styles, ...change.styles } };
      } else if (change.type === 'style' && change.authoringRepresentation === 'tailwind') {
        if (existing?.edit.change.type === 'style') {
          nextChange = { ...change, value: { ...existing.edit.change.value, ...change.value } };
        }
      } else if (change.type === 'remove-style' && existing?.edit.change.type === 'remove-style') {
        nextChange = {
          ...change,
          value: [...new Set([...existing.edit.change.value, ...change.value])],
        };
      } else if (change.type === 'css-rule' && existing?.edit.change.type === 'css-rule') {
        nextChange = {
          ...change,
          value: {
            ...change.value,
            ...(existing.edit.change.value.createBase && {
              createBase: true,
              baseOf: existing.edit.change.value.baseOf,
            }),
            ...(existing.edit.change.value.createScoped && { createScoped: true }),
            ...(existing.edit.change.value.moveToEnd && { moveToEnd: true }),
            ...(existing.edit.change.value.important && { important: true }),
          },
        };
      } else if (
        change.type === 'css-rule' &&
        (change.value.createBase || change.value.createScoped) &&
        [...next.values()].some(
          ({ edit: draft }) =>
            draft.file === edit.file &&
            draft.change.type === 'css-rule' &&
            draft.change.value.selector === change.value.selector &&
            draft.change.value.media === change.value.media,
        )
      ) {
        nextChange = {
          ...change,
          value: {
            ...change.value,
            createBase: undefined,
            createScoped: undefined,
            baseOf: undefined,
          },
        };
      }
      const targets =
        existing?.targets.filter((item) => item.instanceId !== target?.instanceId) ?? [];
      const previousChecks = existing?.destinations?.filter(({ property }) => {
        if (change.type === 'style') return !(property in change.value);
        if (change.type === 'stylex') return !(property in change.styles);
        return false;
      });
      const checks = [...(previousChecks ?? []), ...(destinations ?? [])];
      next.set(key, {
        edit: { ...edit, change: nextChange },
        targets: target ? [...targets, { ...target }] : targets,
        destinations: checks.length ? checks : undefined,
      });
      affected.add(key);
    }
    const edits = [...next.values()].map((draft) => draft.edit);
    // Apply rechecks a mixed literal against the current selection. Only one
    // distinct target can meet that condition, even across different files.
    if (
      edits.filter(({ change }) => change.type === 'text' && change.renderedText !== undefined)
        .length > 1
    )
      throw new Error(
        'Select the first layer and apply its fixed text before editing another layer.',
      );
    if (edits.length > MAX_STAGED_OPERATIONS) {
      throw new Error(
        `Review up to ${MAX_STAGED_OPERATIONS} staged edits before making more changes.`,
      );
    }
    const capture = captureFiles(edits);
    if (capture.length > MAX_STAGED_FILES) {
      throw new Error(`Review up to ${MAX_STAGED_FILES} source files before staging another file.`);
    }
    if (new TextEncoder().encode(JSON.stringify(edits)).byteLength > 128 * 1024) {
      throw new Error('Review the current draft before staging more text or styles.');
    }
    draftId ??= crypto.randomUUID();
    options.capture(draftId, capture);
    drafts.clear();
    for (const [key, draft] of next) {
      drafts.set(key, draft);
      if (affected.has(key)) show(draft, true);
    }
    applyingRevisions = undefined;
    persist();
    update({ review: { status: 'idle' } });
  }

  async function stage(edit: StagedEdit, target: PreviewTarget) {
    stageMany([{ edit, target }]);
  }

  function newRuleNames(
    ref: Pick<StagedEdit, 'file' | 'line' | 'column'>,
    stylesheet: string,
    module: boolean,
  ) {
    const used = new Set<string>();
    let own: string | undefined;
    for (const { edit } of drafts.values()) {
      const { change } = edit;
      if (
        !edit.newRuleFile ||
        (module
          ? change.type !== 'append-module-class' || edit.newRuleFile !== stylesheet
          : change.type !== 'append-class')
      )
        continue;
      const name =
        change.type === 'append-class'
          ? change.value
          : change.type === 'append-module-class'
            ? change.value.key
            : undefined;
      if (!name) continue;
      if (
        edit.file === ref.file &&
        edit.line === ref.line &&
        edit.column === ref.column &&
        edit.newRuleFile === stylesheet
      )
        own = name;
      else used.add(name);
    }
    return { own, used };
  }

  function cssValues(file: string, selector: string, media: string | null) {
    const values: Record<string, string | null> = {};
    for (const { edit } of drafts.values()) {
      const { change } = edit;
      if (
        edit.file === file &&
        change.type === 'css-rule' &&
        change.value.selector === selector &&
        change.value.media === media
      ) {
        values[change.value.property] = change.value.value;
      }
    }
    return values;
  }

  function inlineValues(edit: Pick<StagedEdit, 'file' | 'line' | 'column'>) {
    const values: Record<string, string | null> = {};
    for (const draft of drafts.values()) {
      if (
        draft.edit.file !== edit.file ||
        draft.edit.line !== edit.line ||
        draft.edit.column !== edit.column
      )
        continue;
      const { change } = draft.edit;
      if (change.type === 'remove-style')
        for (const property of change.value) values[property] = null;
    }
    return values;
  }

  function tailwindValues(
    edit: Pick<StagedEdit, 'file' | 'line' | 'column'>,
    breakpoint?: string,
    pseudoState?: StyleState,
    variant?: Variant,
    cvaTarget?: CvaEditTarget,
  ) {
    const key = stagedEditKey({
      ...edit,
      expectedDigest: '',
      change: {
        type: 'style',
        authoringRepresentation: 'tailwind',
        breakpoint,
        pseudoState,
        variant,
        cvaTarget,
        value: {},
      },
    });
    const change = drafts.get(key)?.edit.change;
    return change?.type === 'style' ? change.value : {};
  }

  function stylexValues(
    edit: Pick<StagedEdit, 'file' | 'line' | 'column'>,
    source: Pick<StylexChange, 'variable' | 'key'>,
    condition: StylexChange['condition'],
  ) {
    const key = stagedEditKey({
      ...edit,
      expectedDigest: '',
      change: { type: 'stylex', ...source, condition, styles: {} },
    });
    const change = drafts.get(key)?.edit.change;
    return change?.type === 'stylex' ? change.styles : {};
  }

  function replay(resolveInstance?: (target: PreviewTarget) => string | undefined) {
    if (replayBlocked) {
      deferredReplay = resolveInstance;
      return;
    }
    deferredReplay = undefined;
    for (const draft of drafts.values()) {
      if (!resolveInstance) {
        show(draft);
        continue;
      }
      const resolved = new Map<string, PreviewTarget>();
      for (const target of draft.targets) {
        const id = resolveInstance(target);
        if (id) {
          target.instanceId = id;
          resolved.set(id, target);
        }
      }
      show({ ...draft, targets: [...resolved.values()] });
    }
  }

  function clear(keep: boolean) {
    if (draftId) options.release(draftId);
    draftId = undefined;
    recovered = false;
    deferredReplay = undefined;
    options.postToPreview({ type: 'tenaoshi:clear-preview', channel: 'staged', keep });
    options.postToPreview({ type: 'tenaoshi:clear-text-preview', keep });
    drafts.clear();
    applyingRevisions = undefined;
    persist();
    update({ review: { status: 'idle' }, applying: false });
  }

  function draftForReview() {
    return draftId && drafts.size
      ? {
          draftId,
          edits: [...drafts.values()].map(({ edit: { newRuleFile: _, ...edit } }) => edit),
          strict: recovered,
        }
      : undefined;
  }

  function syncGuideTarget(recoveredTarget = false) {
    if (state.guide !== 'editing' || state.applying) return;
    const target = options.guideSelection?.();
    // Null means the previous selection is still being verified in the new preview.
    if (target === null || target === guideTarget) return;
    guideTarget = target;
    guideRevision++;
    if (drafts.size && !(recoveredTarget && target)) clear(false);
  }

  async function review() {
    const draft = draftForReview();
    if (!draft || state.applying || state.review.status === 'loading') return;
    const pending: Review = { status: 'loading' };
    update({ review: pending });
    try {
      const result = await options.requestPreview(draft.edits, draft.draftId, draft.strict);
      if (state.review !== pending) return;
      update({
        review: result.success
          ? {
              status: 'ready',
              files: result.files,
              reviewId: result.reviewId,
              revisions: result.revisions,
              conflict: result.conflict,
            }
          : { status: 'error', error: result.error },
      });
      if (!replayBlocked && deferredReplay) replay(deferredReplay);
    } catch (error) {
      if (state.review === pending)
        update({ review: { status: 'error', error: errorMessage(error) } });
    }
  }

  function errorMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }

  async function apply(guided = false) {
    if (guided ? state.guide !== 'editing' || !options.guideSelection?.() : Boolean(state.guide))
      return;
    syncGuideTarget();
    const { review } = state;
    if (state.applying || review.status !== 'ready' || !review.reviewId || !review.files.length)
      return;
    const edits = [...drafts.values()].map(({ edit: { newRuleFile: _, ...edit } }) => edit);
    update({ applying: true });
    try {
      const destinations = [...drafts.values()].flatMap((draft) => draft.destinations ?? []);
      if (
        destinations.length &&
        options.confirmApply &&
        !(await options.confirmApply(destinations))
      ) {
        update({ applying: false });
        return;
      }
      applyingRevisions = review.revisions;
      persist();
      const receipt = await options.apply(edits, review.reviewId, guided);
      if (guided && receipt) update({ guide: 'saved' });
      clear(true);
      return receipt;
    } catch (error) {
      update({ review: { status: 'error', error: errorMessage(error) }, applying: false });
    }
  }

  return {
    restore(saved: SavedStaged) {
      if (state.guide || drafts.size || state.applying || !saved.entries.length) return false;
      draftId = crypto.randomUUID();
      recovered = true;
      options.capture(draftId, [
        ...new Map(
          saved.entries.map(({ edit }) => [
            edit.file,
            {
              filePath: edit.file,
              expectedDigest: edit.expectedDigest,
            },
          ]),
        ).values(),
      ]);
      for (const draft of saved.entries) {
        // A persisted instance ID belongs to an earlier document. An exact,
        // unique source match is required before this target can be replayed.
        const targets = draft.targets.map(({ source, instanceId }) => ({
          source,
          instanceId,
          restored: true,
        }));
        drafts.set(stagedEditKey(draft.edit), { ...draft, targets });
      }
      persist();
      update({ mode: 'staged', review: { status: 'stale' } });
      return true;
    },
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setMode(mode: Mode) {
      if (!state.guide && !drafts.size && !state.applying) update({ mode });
    },
    startGuide(saved: boolean) {
      if (state.guide || drafts.size || state.applying) return false;
      previousMode = state.mode;
      guideTarget = options.guideSelection?.() ?? undefined;
      guideRevision++;
      update({ mode: 'staged', guide: saved ? 'saved' : 'editing' });
      return true;
    },
    stopGuide() {
      if (!state.guide || state.applying) return false;
      if (drafts.size) clear(false);
      guideTarget = undefined;
      guideRevision++;
      update({ mode: previousMode, guide: undefined });
      return true;
    },
    syncGuideTarget,
    guideRevision: () => guideRevision,
    checkGuideRevision(revision: number) {
      if (revision !== guideRevision || (state.guide && options.guideSelection?.() === null))
        throw new Error('The first edit guide or its selection changed. Try editing again.');
    },
    stage,
    stageMany,
    cssTargets() {
      const targets = new Map<string, InspectorRule>();
      for (const {
        edit: { file, change },
      } of drafts.values()) {
        if (change.type !== 'css-rule') continue;
        const { selector, media } = change.value;
        targets.set(JSON.stringify([file, selector, media]), {
          file,
          selector,
          media,
          ...(change.value.componentStyle && { componentStyle: change.value.componentStyle }),
        });
      }
      return [...targets.values()];
    },
    newRuleNames,
    cssValues,
    inlineValues,
    stylexValues,
    tailwindValues,
    recapture() {
      if (draftId)
        options.capture(draftId, captureFiles([...drafts.values()].map(({ edit }) => edit)));
    },
    previewTargets() {
      return [...drafts.values()].flatMap(({ targets }) => targets);
    },
    invalidateReview() {
      if (drafts.size && !state.applying) update({ review: { status: 'stale' } });
    },
    draftForReview,
    review,
    apply,
    replay,
    discard() {
      if (!state.applying && drafts.size) clear(false);
    },
  };
}

export type StagedChanges = ReturnType<typeof createStagedChanges>;

function captureFiles(edits: StagedEdit[]) {
  const files = new Map<string, { filePath: string; expectedDigest: string }>();
  for (const { file, expectedDigest, change } of edits) {
    for (const ref of [
      { filePath: file, expectedDigest },
      ...(change.type === 'style' ? (change.cvaTarget?.dependencies ?? []) : []),
    ]) {
      if (files.has(ref.filePath) && files.get(ref.filePath)?.expectedDigest !== ref.expectedDigest)
        throw new Error('A cva source changed. Select the scope again.');
      files.set(ref.filePath, ref);
    }
  }
  return [...files.values()];
}
