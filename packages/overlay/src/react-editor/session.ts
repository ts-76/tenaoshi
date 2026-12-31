import { matchesLiteralEdge } from '@tenaoshi/core';
import { readRenderedAudit } from './rendered-audit-result.js';
import type { SavedStaged } from './staged.js';
import type { DraftProperty, DraftSelection, DraftStorage } from './draft-storage.js';
import { mixedStyleRoutes } from './mixed-styles.js';
import { externalWidthAllowed } from './dynamic-color.js';
import { translate } from './language.js';
import { confirmAction } from './confirm-dialog.js';
import { createPreviewSharing } from './preview-sharing.js';
import { layerProtection, lockReason, type LayerToggle } from './layer-protection.js';
import { historyCommandBlock } from './editor-command-availability.js';
import {
  baseStyleSelector as baseSelector,
  camelToKebab,
  sectioningTags,
  motionUtility,
  nextPageEntry,
  markLayerCopy,
  assetPaste,
  editorShortcut,
  trustedWindowMessage,
  hasErrorCode,
  replyError,
  MAX_STAGED_FILES,
  MAX_STAGED_OPERATIONS,
  type ComponentOwner,
  type InspectorRule,
  type DeclarationTrace,
  type DependencyBranch,
  type DependencyQuery,
  type EditorShortcut,
  type ErrorReply,
  type HistoryReceipt,
  type SourceErrorCode,
  type SourcePreviewResult,
  type WatchAnchor,
  type WatchSource,
  type WatchTarget,
  type WorkbenchDrag,
  type CanvasPlacement,
  type StyleSources,
  type StyleState,
} from '@tenaoshi/core';
import { arrangement, type Arrangement, type LayerBox } from './arrange.js';
import { workspace } from './workspace.js';
import { comparisonUrl, initialPreviewPath, matchingWidths } from './responsive-boards.js';
import { createMutationTransport } from '../mutation-transport.js';
import { createSourceMapping, type SelectionRemap } from '../source-mapping.js';
import {
  authoredCssRules,
  matchesStyleWidth,
  destinationReadOnly,
  dedicatedInlineDestination,
  hasAuthoredFlowOffset,
  newRuleKey,
  resolveNewRule,
  resolveStyleDestination,
  sameMixedStyleRoute,
  ruleKey,
  unresolvedDestination,
  mixedStyleReason,
  type StyleDestination,
  tailwindScopeOptions,
  componentScope,
  type DestinationContext,
} from './style-destinations.js';
import {
  destinationKey,
  formatDestinationSummary,
  summarizeDestination,
} from './destination-summary.js';
import type { EditorConfig } from '../editor-html.js';
import { canReparentLayer } from './layer-reorder.js';
import {
  createStagedChanges,
  type PreviewTarget,
  type StagedDestinationCheck,
  type StagedEdit,
} from './staged.js';
import {
  assertMigrationCascade,
  authoredInlineDeclarations,
  declarationProperties,
  equivalentProperties,
  expandedInlineValues,
  hasLogicalAlias,
  inlineDeclarations,
  inlineOverrides,
  kebabToCamel,
  overlappingInlineDeclarations,
  viewportStyleFlow,
} from './style-cascade.js';
import {
  canRecoverText,
  canEditCanvasSelection,
  canInsert,
  insertTools,
  layerPath,
  layerShape,
  structureActions,
  type CssDestination,
  type EditorSnapshot,
  type InlineMigrationDestination,
  type InsertTool,
  type InspectorSource,
  type Layer,
  type LayerDropPosition,
  type LayerMove,
  type Selection,
  type StructureAction,
  type StyleProperty,
} from './editor-model.js';

type SavedRemap = SelectionRemap & { newDigest: string };

type PreviewReply = SourcePreviewResult & { watch?: WatchSource; dependencies?: DependencyBranch };

type Point = { x: number; y: number };
type ContainerHit = Point & { parentId: string; display?: string; own?: Point };
type StructureResult = (layers: Layer[]) => Layer | undefined;
type HistoryAction = 'undo' | 'redo';
type PreviewIssue = NonNullable<EditorSnapshot['previewIssue']>;
const retryDelays = [500, 1000, 2000, 4000];
const probeInterval = 2500;
const probeDeadline = 7000;
const recoveryStableAfter = 10000;
type Timer = ReturnType<typeof setTimeout>;

export function historyErrorMessage(action: HistoryAction, error: unknown) {
  const label = action === 'undo' ? 'Undo' : 'Redo';
  const message = error instanceof Error ? error.message : String(error);
  const detail = message.replace(/^[A-Z_]+: /, '');
  if (hasErrorCode(error, 'RECOVERY_CONFLICT'))
    return `${label} stopped during rollback. An external edit was preserved. Review all affected files before continuing.`;
  if (hasErrorCode(error, 'STALE_DIGEST')) {
    const verb = action === 'undo' ? 'revert' : 'reapply';
    return `${label} stopped. ${detail} To keep your external edits, manually ${verb} the canvas change in your code editor.`;
  }
  if (hasErrorCode(error, 'HISTORY_CONFLICT'))
    return `${label} stopped because the source or history changed. ${detail} Review the current files and reconcile changes in your editor before retrying.`;
  if (/^(EACCES|EPERM|EROFS|ENOSPC|EBUSY|EIO|ENOENT):/.test(message))
    return `${label} failed. Check the files, write permissions and free space, then retry. ${message}`;
  return detail || 'Tenaoshi could not restore history.';
}

type AnnotationPoint = {
  sourceDigest?: string;
  x: number;
  y: number;
  source?: string;
  label?: string;
};
type MotionTarget = {
  selector: string;
  file: string;
  count: number;
  scripted: boolean;
  inline: boolean;
  authored: boolean;
  hasMotion: boolean;
};
type MotionSettings = {
  range?: { start: number; end: number };
  name: string;
  duration: number;
  loop: boolean;
  easing: string;
};
type MotionSource = {
  version?: 3 | 4;
  existing?: Record<string, string>;
  entry?: string;
  current?: MotionSettings;
  available: string[];
  authored: string[];
};
export type ComparisonSample = {
  label: string;
  id: string;
  values: Record<string, string>;
  writingMode: string;
  direction: string;
  states: string;
  trace: DeclarationTrace;
};
type InspectorResponse = {
  renderedAudit?: unknown;
  themeCount?: number;
  renderedInstances?: number;
  revisions?: (string | null)[];
  comparison?: { width: number; samples: (ComparisonSample | null)[] };
  paths?: string[];
  highlight?: { count: number; limited: boolean };
  impact?: { count: number; examples: string[]; width: number; path: string; active: boolean };
  boxes?: LayerBox[];
  motion?: MotionTarget[];
  utilitySafe?: boolean;
  keyframes?: Record<string, number>;
  plainImage?: boolean;
  rules?: InspectorRule[];
  measurement?: import('./selection-verification.js').Measurement;
  flowTrace?: Parameters<typeof viewportStyleFlow>[0];
  owners?: ComponentOwner[];
  computed?: string;
  trace?: DeclarationTrace;
  cascadeIncomplete?: boolean;
  stylesheets?: string[];
  styles?: InspectorSource & { motion?: MotionSource };
  point?: AnnotationPoint;
  sources?: StyleSources;
  excerpt?: { file: string; line: number; first: number; lines: string[] };
  documentId?: string;
  hotUpdateAttempted?: boolean;
  health?: import('@tenaoshi/core').ProjectHealthReport;
};
type ChangedFile = { path: string; newDigest: string };
type Applied = (remaps: SelectionRemap[], files: ChangedFile[], receipt?: HistoryReceipt) => void;

export function createEditorSession(
  config: EditorConfig,
  location: Location,
  drafts?: DraftStorage,
) {
  const preview = new URL(config.previewUrl, location.origin);
  if (config.hosted && ['127.0.0.1', '[::1]'].includes(preview.hostname))
    preview.hostname = 'localhost';
  // Keep the configured isolated proxy origin. Routers need the real pathname at hydration.
  const initialPath =
    !config.hosted && preview.origin !== location.origin && preview.hostname === 'localhost'
      ? initialPreviewPath(location.search)
      : undefined;
  if (initialPath) preview.pathname = '/';
  const socketUrl = new URL(config.hosted ? '/__tenaoshi/ws' : '/', location.href);
  socketUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const mapping = createSourceMapping();
  const digests = new Map<string, string>();
  const jsxParents = new Map<string, { digest: string; positions: Record<string, number> }>();
  const aliases = new Map<string, string>();
  const requested = new Map<string, number>();
  let sourceRequest = 0;
  const sourceReads = new Map<string, (digest?: string) => void>();
  const scopeRevisions = new WeakMap<StyleSources, number>();
  const restoredFiles = new Set<string>();
  const listeners = new Set<() => void>();
  const watchSaveListeners = new Set<(remaps: SavedRemap[], files: ChangedFile[]) => void>();
  const watchSourceListeners = new Set<(target?: WatchTarget, dependencies?: boolean) => void>();
  const commandPaletteListeners = new Set<() => void>();
  const previewPointerListeners = new Set<() => void>();
  const canvasDragListeners = new Set<(event: WorkbenchDrag) => void>();
  const inspectorReads = new Map<
    string,
    {
      finish(data?: InspectorResponse & Partial<ErrorReply>): void;
      channel: 'preview' | 'server';
      retryStyleRead?: () => void;
      droppedDuringLoad?: boolean;
    }
  >();
  const landingQueries = new Map<string, (placement?: CanvasPlacement) => void>();
  const containerQueries = new Map<string, (hit?: ContainerHit) => void>();
  let clipboard: string | undefined;
  // Select the result of a structural edit once the preview shows the edited tree.
  let restoreStructure:
    | { pick: StructureResult; before: string; expires: number; instanceId?: string }
    | undefined;
  let insertGesture: object | undefined;
  let drawing:
    | { start: Point; hit: Promise<ContainerHit | undefined>; source?: string }
    | undefined;
  let frame: HTMLIFrameElement | null = null;
  let documentChallenge: string | undefined;
  let documentDeadline: Timer | undefined;
  let verifyingLoad = false;
  let renderDuringLoad = false;
  let challengeSequence = 0;
  let previewRetry: Timer | undefined;
  let previewAttempts = 0;
  let failedPreviewUrl: string | undefined;
  let healthySince: number | undefined;
  let previewRevision = 0;
  let socketRetry: Timer | undefined;
  let socketDeadline: Timer | undefined;
  let socketAttempts = 0;
  let connectionProbe: { id: number; deadline: Timer } | undefined;
  let running = false;
  let upstreamListening = true;
  let socket: WebSocket | null = null;
  let remapsWaitingForRender: SelectionRemap[][] = [];
  let held: { event: MessageEvent; rendered: boolean }[] = [];
  let replayStaged = false;
  let inlineEditEpoch = 0;
  const sourcePreviews = new Map<string, { finish(result?: PreviewReply): void }>();
  let previousTreeJson = '';
  let selectionRevision: { instanceId: string; source: string; digest: string } | undefined;
  let selectionToRestore:
    | {
        source: string;
        digest?: string;
        unique: boolean;
        path: string;
        suffix?: string;
        instanceId?: string;
      }
    | undefined;
  let draftNeedsReview = false;
  let recheckingDocument: string | undefined;
  let selectionDeadline: Timer | undefined;
  let selectAfterRender: { source: string; parent: boolean; instanceId?: string } | undefined;
  let layerSelection: { source: string; instanceId: string; expires: number } | undefined;
  // A right-click on selection chrome that lies over another element opens the menu for that element.
  let menuAfterSelect: { point: Point; expires: number } | undefined;
  let pending: {
    id: string;
    applied: Applied;
    history: boolean;
    resolve: () => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  let snapshot: EditorSnapshot = {
    insertTool: null,
    frameTag: 'div',
    contextMenu: null,
    connection: 'connecting',
    protection: layerProtection([]),
    selectionLocked: false,
    layers: [],
    selection: null,
    selectedIds: [],
    selectedStyles: {},
    hovered: null,
    previewReady: false,
    previewPath: initialPath ?? '/',
    ...(initialPath && {
      previewReload: { revision: 0, url: comparisonUrl(preview.href, initialPath) },
    }),
    previewScroll: { x: 0, y: 0 },
    previewScrolling: false,
    styleRulesRevision: 0,
    externalSourceRevision: 0,
    previewStylesRevision: 0,
    title: 'Live preview',
    interacting: false,
    sourceReady: false,
    removableAutoLayout: false,
    canUndo: false,
    canRedo: false,
    saving: false,
    stagedMode: false,
    hasDraft: false,
    error: null,
    actionError: null,
  };

  function update(change: Partial<EditorSnapshot>, recoveredGuideTarget = false) {
    if (
      change.previewReady === false ||
      change.previewPath !== undefined ||
      change.layers ||
      (change.selectedIds &&
        JSON.stringify(change.selectedIds) !== JSON.stringify(snapshot.selectedIds))
    )
      sharing.invalidate();
    const previousProtection = snapshot.protection;
    const wasMultiple = snapshot.selectedIds.length > 1;
    const previous = snapshot;
    snapshot = { ...snapshot, ...change };
    if (
      previous.selection?.instanceId !== snapshot.selection?.instanceId ||
      previous.selection?.source !== snapshot.selection?.source ||
      previous.selection?.previewDigest !== snapshot.selection?.previewDigest ||
      previous.previewPath !== snapshot.previewPath ||
      previous.styleRulesRevision !== snapshot.styleRulesRevision ||
      snapshot.selectedIds.length !== 1 ||
      !snapshot.sourceReady ||
      snapshot.connection !== 'ready'
    )
      snapshot.sourceCapabilities = undefined;
    if (
      snapshot.componentScopeChoice &&
      (snapshot.componentScopeChoice.instanceId !== snapshot.selection?.instanceId ||
        snapshot.componentScopeChoice.previewPath !== snapshot.previewPath ||
        snapshot.selectedIds.length !== 1)
    )
      snapshot.componentScopeChoice = undefined;
    if (change.layers && !change.protection) {
      const { locked, hidden } = snapshot.protection;
      if (locked.size || hidden.size)
        snapshot.protection = layerProtection(change.layers, locked, hidden);
    }
    if (change.protection || change.layers || change.selectedIds) {
      const { blocked, invisible, hidden } = snapshot.protection;
      snapshot.selectionLocked = snapshot.selectedIds.some((id) => blocked.has(id));
      if (snapshot.protection !== previousProtection)
        sendToPreview({
          type: 'tenaoshi:layer-protection',
          hidden: [...hidden],
          blocked: [...blocked],
        });
      if (snapshot.selectedIds.some((id) => invisible.has(id))) {
        layerSelection = undefined;
        menuAfterSelect = undefined;
        snapshot = {
          ...snapshot,
          selection: null,
          selectedIds: [],
          selectedStyles: {},
          sourceReady: false,
          contextMenu: null,
          selectionLocked: false,
        };
        sendToPreview({ type: 'tenaoshi:clear-selection' });
      }
    }
    if (change.selectedIds) {
      snapshot = {
        ...snapshot,
        selectedStyles: Object.fromEntries(
          snapshot.selectedIds.flatMap((id) => {
            const styles = snapshot.selectedStyles[id];
            return styles ? [[id, styles]] : [];
          }),
        ),
      };
    }
    if (wasMultiple !== snapshot.selectedIds.length > 1) syncOverlayMode();
    staged.syncGuideTarget(recoveredGuideTarget);
    listeners.forEach((listener) => listener());
  }

  function toggleLayer(id: string, key: LayerToggle) {
    const deepUnlock = key === 'locked' && snapshot.protection.deepLocks.has(id);
    if (snapshot.saving || (!deepUnlock && !layerPath(snapshot.layers, id))) return;
    if (key === 'locked' && snapshot.hasDraft) {
      reportActionError('Apply or discard staged edits before changing locks.');
      return;
    }
    const next = { ...snapshot.protection };
    next[key] = new Set(next[key]);
    if (!next[key].delete(id)) next[key].add(id);
    update({
      protection: layerProtection(snapshot.layers, next.locked, next.hidden),
      actionError: null,
      contextMenu: null,
    });
  }

  function requireUnlocked(ids: string[]) {
    if (ids.some((id) => snapshot.protection.blocked.has(id))) throw new Error(lockReason);
  }

  function syncOverlayMode() {
    sendToPreview({
      type: 'tenaoshi:workbench-overlay',
      multiple: snapshot.selectedIds.length > 1,
    });
  }

  const send = (message: object) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  async function compareElements(ids: string[], signal?: AbortSignal) {
    const { comparison } = await readInspector(
      'preview',
      { type: 'tenaoshi:compare-elements', ids },
      signal,
    );
    if (
      !comparison ||
      comparison.samples.length !== ids.length ||
      comparison.samples.some((item, i) => item?.id !== ids[i])
    )
      return;
    return { width: comparison.width, samples: comparison.samples as ComparisonSample[] };
  }
  const sharing = createPreviewSharing(
    preview.href,
    send,
    () => snapshot,
    () => frame,
    compareElements,
    (instanceId, traceNames) =>
      readInspector('preview', {
        type: 'tenaoshi:inspector-rules',
        instanceId,
        traceNames,
        computeProperty: true,
      }),
    async (instanceId, measureNames) =>
      (
        await readInspector('preview', {
          type: 'tenaoshi:inspector-rules',
          instanceId,
          measureNames,
          measureVisual: true,
        })
      ).measurement,
  );
  const sendToPreview = (message: object) =>
    frame?.contentWindow?.postMessage(
      { ...message, documentId: snapshot.previewDocumentId },
      preview.origin,
    );

  let comparisonFrames: (() => Iterable<HTMLIFrameElement>) | undefined;

  function sendToComparisonBoards(message: object, allPages = false) {
    const activeUrl = comparisonUrl(preview.href, snapshot.previewPath, snapshot.previewSuffix);
    for (const board of comparisonFrames?.() ?? []) {
      const url = new URL(board.src);
      if (url.origin !== preview.origin) continue;
      // src identifies the allowed origin. The document checks its live route after redirects.
      board.contentWindow?.postMessage(
        {
          type: 'tenaoshi:comparison-preview',
          url: allPages ? null : activeUrl,
          operation: message,
        },
        url.origin,
      );
    }
  }

  function clearComparisonPreviews() {
    sendToComparisonBoards({ type: 'tenaoshi:clear-preview', channel: 'canvas' }, true);
    sendToComparisonBoards({ type: 'tenaoshi:clear-text-preview' }, true);
  }

  function clearDocumentProbe() {
    documentChallenge = undefined;
    verifyingLoad = false;
    clearTimeout(documentDeadline);
  }

  function verifyFrame(replace = false) {
    if (!frame || !running || (documentChallenge && !replace)) return;
    clearTimeout(documentDeadline);
    const challenge = globalThis.crypto?.randomUUID?.() ?? String(++challengeSequence);
    documentChallenge = challenge;
    documentDeadline = setTimeout(() => {
      clearDocumentProbe();
      if (!document.hidden) failPreview(upstreamListening ? 'timeout' : 'connection');
    }, probeDeadline);
    frame.contentWindow?.postMessage(
      {
        type: 'tenaoshi:probe-preview',
        challenge,
        currentDocument: snapshot.previewDocumentId ?? '',
        refreshTree: verifyingLoad,
        selectedInstance: snapshot.selection?.instanceId,
      },
      preview.origin,
    );
  }

  function leaveDocument() {
    clearComparisonPreviews();
    clearDocumentProbe();
    renderDuringLoad = false;
    recheckingDocument = undefined;
    healthySince = undefined;
    clearTimeout(selectionDeadline);
    if (snapshot.previewDocumentId) {
      const selected = snapshot.selection;
      if (selected && !selectionToRestore) {
        selectionToRestore = {
          source: selected.source,
          digest:
            selectionRevision?.instanceId === selected.instanceId &&
            selectionRevision.source === selected.source
              ? selectionRevision.digest
              : undefined,
          unique: selected.sharedInstances === 1 && snapshot.selectedIds.length === 1,
          path: snapshot.previewPath,
          suffix: snapshot.previewSuffix,
        };
      }
      if (selectionToRestore) selectionToRestore.instanceId = undefined;
      if (snapshot.hasDraft) draftNeedsReview = true;
      staged.invalidateReview();
      setInsertTool(null);
      layerSelection = undefined;
      menuAfterSelect = undefined;
    }
    selectionRevision = undefined;
    if (snapshot.previewDocumentId) sharing.departed(snapshot.previewDocumentId);
    inspectorReads.forEach((request) => {
      if (request.channel === 'preview') request.finish();
    });
    landingQueries.forEach((complete) => complete());
    containerQueries.forEach((complete) => complete());
    update({ previewDocumentId: undefined, previewReady: false, sourceReady: false });
  }

  function stopPreviewRetry() {
    clearTimeout(previewRetry);
    previewRetry = undefined;
  }

  function reloadPreview() {
    stopPreviewRetry();
    if (!frame) return;
    const url =
      failedPreviewUrl ??
      (snapshot.previewSuffix !== undefined
        ? comparisonUrl(preview.href, snapshot.previewPath, snapshot.previewSuffix)
        : (snapshot.previewReload?.url ?? frame.src));
    leaveDocument();
    update({ previewRetrying: true, previewReload: { revision: ++previewRevision, url } });
  }

  function failPreview(issue: PreviewIssue) {
    if (snapshot.previewDocumentId) leaveDocument();
    update({ previewIssue: issue });
    if (previewRetry) return;
    const delay = retryDelays[previewAttempts];
    if (delay === undefined || snapshot.connection !== 'ready') {
      update({ previewRetrying: false });
      return;
    }
    previewRetry = setTimeout(() => {
      previewAttempts++;
      reloadPreview();
    }, delay);
    update({ previewRetrying: true });
  }

  function draftInstance(target: PreviewTarget) {
    const matches = findLayers(snapshot.layers, target.source);
    const mounted =
      target.documentId === snapshot.previewDocumentId &&
      matches.find((layer) => layer.instanceId === target.instanceId);
    if (mounted) return mounted.instanceId;
    if ((!target.unique && !target.restored) || matches.length !== 1) return;
    const original = sourceRef(target.source);
    const current = sourceRef(matches[0].id);
    if (!current?.hash || current.hash === original?.hash) return matches[0].instanceId;
  }

  function replayStagedDraft(documentId: string) {
    const { applying, review } = staged.getSnapshot();
    if (!snapshot.previewReady || snapshot.previewDocumentId !== documentId || applying) return;
    replayStaged = staged.previewTargets().some((target) => !draftInstance(target));
    staged.replay((target) => {
      if (snapshot.previewReady && snapshot.previewDocumentId === documentId)
        return draftInstance(target);
    });
    if (
      draftNeedsReview &&
      snapshot.connection === 'ready' &&
      (review.status === 'idle' ||
        review.status === 'stale' ||
        (review.status === 'error' && !replayStaged))
    )
      void staged.review();
  }

  function previewCanSave() {
    return (
      snapshot.previewReady &&
      !verifyingLoad &&
      !snapshot.reconcilingPreview &&
      !snapshot.previewIssue
    );
  }

  function previewBatch(edits: StagedEdit[]) {
    return requestDiff({ type: 'preview-batch', edits });
  }
  function requestDiff(message: object, signal?: AbortSignal): Promise<PreviewReply> {
    return new Promise((resolve, reject) => {
      if (snapshot.connection !== 'ready') {
        reject(new Error('Reconnect to Tenaoshi to review changes.'));
        return;
      }
      const requestId = crypto.randomUUID();
      const timer = setTimeout(() => finish(), 12000);
      const abort = () => finish();
      function finish(result?: PreviewReply) {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        sourcePreviews.delete(requestId);
        if (result) resolve(result);
        else
          reject(
            new Error(
              'Tenaoshi did not return the source preview. Try reviewing the changes again.',
            ),
          );
      }
      if (signal?.aborted) return finish();
      signal?.addEventListener('abort', abort, { once: true });
      sourcePreviews.set(requestId, { finish });
      send({ ...message, requestId });
    });
  }

  function readInspector(
    channel: 'preview' | 'server',
    message: object,
    signal?: AbortSignal,
    options?: { retryStyleRead: true },
  ) {
    return new Promise<InspectorResponse>((resolve, reject) => {
      let requestId = crypto.randomUUID();
      const abort = () => finish({ error: 'Style inspection was canceled.' });
      const timer = setTimeout(() => finish(), 3000);
      function finish(data?: InspectorResponse & Partial<ErrorReply>) {
        clearTimeout(timer);
        inspectorReads.delete(requestId);
        signal?.removeEventListener('abort', abort);
        if (data && !data.error) resolve(data);
        else
          reject(
            replyError({
              error:
                data?.error?.replace(/^[A-Z_]+: /, '') ||
                'Tenaoshi could not read the style source.',
              code: data?.code,
            }),
          );
      }
      if (signal?.aborted) {
        abort();
        return;
      }
      signal?.addEventListener('abort', abort, { once: true });
      // The bridge can be ready before the iframe load event. Re-read only
      // interrupted style lookups, once, with the original deadline and signal.
      function retryStyleRead() {
        inspectorReads.delete(requestId);
        requestId = crypto.randomUUID();
        inspectorReads.set(requestId, { channel, finish });
        sendToPreview({ ...message, requestId });
      }
      inspectorReads.set(requestId, {
        channel,
        finish,
        retryStyleRead:
          channel === 'preview' && options?.retryStyleRead ? retryStyleRead : undefined,
      });
      (channel === 'preview' ? sendToPreview : send)({ ...message, requestId });
    });
  }

  function receiveInspector(channel: 'preview' | 'server', data: any) {
    const request = inspectorReads.get(data.requestId);
    if (request?.channel === channel) request.finish(data);
  }

  const staged = createStagedChanges({
    postToPreview(message, mirror) {
      sendToPreview(message);
      if (mirror && 'type' in message && message.type === 'tenaoshi:optimistic-text')
        sendToComparisonBoards(message);
      if ('type' in message && message.type === 'tenaoshi:clear-text-preview')
        sendToComparisonBoards({ ...message, channel: 'staged' }, true);
    },
    capture: (draftId, files) => send({ type: 'capture-staged-source', draftId, files }),
    release: (draftId) => send({ type: 'release-staged-source', draftId }),
    requestPreview: (edits, draftId, strict) =>
      requestDiff({ type: 'preview-batch', edits, draftId, strict }),
    onDraft: drafts?.setStaged,
    confirmApply: confirmStagedDestinations,
    async apply(edits, reviewId, guided) {
      for (const edit of edits) {
        if (edit.change.type !== 'text' || edit.change.renderedText === undefined) continue;
        const target = snapshot.selection;
        const ref = target && sourceRef(target.source);
        if (
          !target ||
          target.sharedInstances !== 1 ||
          target.text !== edit.change.renderedText ||
          !ref ||
          ref.file !== edit.file ||
          ref.line !== edit.line ||
          ref.column !== edit.column
        )
          throw changedDuringReview();
      }
      if (draftNeedsReview && staged.previewTargets().some((target) => !draftInstance(target)))
        throw new Error(
          'A staged preview target could not be matched. Check Project Health and review the draft.',
        );
      // The approved proposal uses the server's reviewed revisions, which may
      // differ from the original draft when the user reviewed external edits.
      let receipt: HistoryReceipt | undefined;
      await submit(
        { type: 'batch-edit', edits, reviewId, guided },
        (_remaps, _files, historyReceipt) => {
          receipt = historyReceipt;
        },
        false,
        guided,
      );
      return receipt;
    },
    guideSelection() {
      if (selectionToRestore) return null;
      const {
        selection,
        selectedIds,
        selectionLocked,
        previewPath,
        previewSuffix,
        previewDocumentId,
      } = snapshot;
      if (
        !selection ||
        selectedIds.length !== 1 ||
        selectionLocked ||
        selection.sharedInstances !== 1
      )
        return;
      return JSON.stringify([
        previewPath,
        previewSuffix,
        previewDocumentId,
        selection.instanceId,
        selection.source,
      ]);
    },
    onChange: (state) => {
      if (state.count === 0) draftNeedsReview = false;
      if (
        state.review.status === 'error' ||
        (state.review.status === 'ready' && state.review.conflict)
      )
        clearComparisonPreviews();
      const firstEditActive = Boolean(state.guide);
      if (firstEditActive !== Boolean(snapshot.firstEditActive)) {
        inlineEditEpoch++;
        sendToPreview({ type: 'tenaoshi:set-inline-edit-epoch', epoch: inlineEditEpoch });
      }
      update({
        stagedMode: state.mode === 'staged',
        hasDraft: state.count > 0,
        firstEditActive,
      });
    },
  });

  function setInteractionMode(enabled: boolean) {
    setInsertTool(null);
    update({ interacting: enabled, hovered: null, contextMenu: null });
    sendToPreview({ type: 'tenaoshi:set-interaction-mode', enabled });
  }
  const normalize = (file: string) => file.replaceAll('\\', '/');
  const canonical = (file: string) => aliases.get(normalize(file)) || normalize(file);

  function sourceRef(value: string) {
    const parsed = mapping.parse(value);
    return parsed ? { ...parsed, file: canonical(parsed.file) } : null;
  }

  function liveSource(value: string) {
    const ref = sourceRef(value);
    if (!ref) return value;
    const source = `${ref.file}:${ref.line}:${ref.column}` + (ref.hash ? ':' + ref.hash : '');
    return remapsWaitingForRender.reduce(
      (current, remaps) => mapping.remap(current, remaps),
      source,
    );
  }

  function findLayers(
    nodes: Layer[],
    source: string,
    priorRender = false,
    limit = Infinity,
  ): Layer[] {
    const ref = sourceRef(source);
    if (!ref) return [];
    const { file, line, column } = ref;
    const remap = priorRender && remapsWaitingForRender.length > 0;
    const matches: Layer[] = [];
    function visit(branch: Layer[]) {
      for (const node of branch) {
        const target = sourceRef(remap ? liveSource(node.id) : node.id);
        if (target?.file === file && target.line === line && target.column === column)
          matches.push(node);
        if (matches.length === limit) return;
        visit(node.children);
        if (matches.length === limit) return;
      }
    }
    visit(nodes);
    return matches;
  }

  function matchDraftTarget(target: DraftSelection): { layer?: Layer; target: DraftSelection } {
    if (!snapshot.previewReady || snapshot.previewPath !== target.path) return { target };
    const candidates = findLayers(snapshot.layers, target.source);
    const shared = target.shared || candidates.length > 1;
    const layer =
      candidates.find((candidate) => candidate.instanceId === target.instanceId) ??
      (!shared && candidates.length === 1 ? candidates[0] : undefined);
    const visible =
      layer && !snapshot.protection.invisible.has(layer.instanceId) ? layer : undefined;
    const instanceId = visible?.instanceId ?? target.instanceId;
    const nextShared = shared ? true : undefined;
    return {
      layer: visible,
      target:
        instanceId === target.instanceId && nextShared === target.shared
          ? target
          : { ...target, instanceId, shared: nextShared },
    };
  }

  // The save remaps source while previewSource still names the old DOM node.
  // Vite stamps only coordinates, but any supplied hash must agree with the save.
  function savedReplacement(
    previous: Selection,
    event: 'refresh' | 'ambiguous',
    remount?: { instanceId: string; digest: string },
  ): Layer | undefined {
    const before = sourceRef(previous.previewSource);
    const after = sourceRef(previous.source);
    if (!before || !after?.hash || before.file !== after.file) return;
    const matches = findLayers(snapshot.layers, previous.source);
    if (matches.length !== 1) return;
    if (before.line === after.line && before.column === after.column) {
      if (event === 'ambiguous') {
        // Template remaps use a placeholder hash. A coordinate alone cannot
        // prove that an element at the same position belongs to this save.
        if (
          !remount ||
          remount.instanceId !== matches[0].instanceId ||
          !/\.(svelte|vue|astro|html)$/i.test(after.file) ||
          after.hash !== '00000000' ||
          !previous.previewDigest ||
          previous.previewDigest === remount.digest ||
          !/^[a-f0-9]{64}$/.test(remount.digest) ||
          selectionRevision?.instanceId !== previous.instanceId ||
          selectionRevision.digest !== remount.digest ||
          digests.get(after.file) !== remount.digest
        )
          return;
      } else if (before.hash === after.hash) return;
    }
    const candidate = sourceRef(matches[0].id);
    if (candidate && (!candidate.hash || candidate.hash === after.hash)) return matches[0];
  }

  /**
   * After Undo or Redo the page's stamps for a file are trusted again once they match the restored source:
   * a full reload reports a rendered tree, but hot reload of a change that moved no element reports nothing.
   */
  function releaseRestoredFile(file: string, tree: unknown) {
    if (!restoredFiles.has(file) || !Array.isArray(tree)) return;
    const authored = new Set<string>();
    // Template trees use page stamps. JSX tree ids have a zero-based column.
    const template = /\.(svelte|vue|astro|html)$/i.test(file);
    const collect = (nodes: { id?: unknown; children?: unknown }[]) =>
      nodes.forEach((node) => {
        if (typeof node.id === 'string') {
          if (template) {
            const ref = sourceRef(node.id);
            if (ref?.file === file) authored.add(`${ref.line}:${ref.column}`);
          } else {
            const position = /^line:(\d+):col:(\d+)(?::|$)/.exec(node.id);
            if (position) authored.add(`${position[1]}:${Number(position[2]) + 1}`);
          }
        }
        if (Array.isArray(node.children)) collect(node.children);
      });
    collect(tree);
    const stamped: string[] = [];
    const visit = (layers: Layer[]) =>
      layers.forEach((layer) => {
        const ref = sourceRef(layer.id);
        if (ref?.file === file) stamped.push(`${ref.line}:${ref.column}`);
        visit(layer.children);
      });
    visit(snapshot.layers);
    if (stamped.length && stamped.every((position) => authored.has(position))) {
      restoredFiles.delete(file);
      refreshMapping();
    }
  }

  function requestSource(file: string) {
    if (snapshot.connection !== 'ready' || requested.has(file)) return;
    const requestId = ++sourceRequest;
    requested.set(file, requestId);
    send({ type: 'get-tree', file, requestId });
  }

  function layerRevision(file: string) {
    const cached = digests.get(file);
    if (cached) return Promise.resolve(cached);
    sourceReads.get(file)?.();
    return new Promise<string | undefined>((resolve) => {
      const complete = (digest?: string) => {
        clearTimeout(timer);
        sourceReads.delete(file);
        resolve(digest);
      };
      const timer = setTimeout(() => {
        requested.delete(file);
        complete();
      }, 3000);
      sourceReads.set(file, complete);
      requestSource(file);
    });
  }

  function refreshMapping() {
    const source = snapshot.selection && sourceRef(snapshot.selection.source);
    const digest = source && !restoredFiles.has(source.file) && digests.get(source.file);
    const ready =
      !!digest &&
      (!selectionRevision || selectionRevision.digest === digest) &&
      previewCanSave() &&
      snapshot.connection === 'ready' &&
      !!snapshot.selection &&
      snapshot.selectedIds.includes(snapshot.selection.instanceId);
    if (snapshot.sourceReady !== ready) update({ sourceReady: ready });
    const selection = snapshot.selection;
    if (
      ready &&
      selection &&
      digest &&
      (selectionRevision?.instanceId !== selection.instanceId ||
        selectionRevision.source !== selection.source)
    )
      selectionRevision = { instanceId: selection.instanceId, source: selection.source, digest };
    const removableAutoLayout =
      !!selection &&
      snapshot.selectedIds.length === 1 &&
      selection.sharedInstances === 1 &&
      layerPath(snapshot.layers, selection.instanceId)?.at(-1)?.autoLayout === true;
    if (snapshot.removableAutoLayout !== removableAutoLayout) update({ removableAutoLayout });
    if (
      source &&
      !restoredFiles.has(source.file) &&
      (!digest ||
        (snapshot.selectedIds.length > 1 && jsxParents.get(source.file)?.digest !== digest))
    )
      requestSource(source.file);
  }

  function finish(error?: string, code?: SourceErrorCode) {
    const write = pending;
    if (!write) return;
    pending = null;
    clearTimeout(write.timer);
    update({ saving: false, ...(error ? { historyNotice: 'Save not confirmed. ' + error } : {}) });
    if (error) write.reject(replyError({ error, code }));
    else write.resolve();
    const messages = held;
    held = [];
    messages.forEach(({ event, rendered }) => receivePreview(event, rendered));
  }

  const transport = createMutationTransport({
    send: (value) => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(value);
    },
    digest: (file) => digests.get(canonical(file)),
    currentFile: () =>
      snapshot.selection ? (sourceRef(snapshot.selection.source)?.file ?? null) : null,
    id: () => crypto.randomUUID(),
    error: finish,
    stale: (files) => {
      files.forEach((file) => {
        digests.delete(canonical(file));
        requestSource(canonical(file));
      });
      update({ styleRulesRevision: snapshot.styleRulesRevision + 1 });
      refreshMapping();
    },
    mapping,
  });

  function receiveServer(event: MessageEvent) {
    const message = JSON.parse(event.data);
    if (message.type === 'preview-connection-check') {
      if (message.requestId !== connectionProbe?.id) return;
      clearConnectionProbe();
      const wasListening = upstreamListening;
      upstreamListening = message.listening === true;
      if (!upstreamListening && snapshot.previewIssue !== 'connection') failPreview('connection');
      if (upstreamListening && !wasListening) verifyFrame();
      return;
    }
    if (message.type === 'external-source-change' && typeof message.file === 'string') {
      staged.invalidateReview();
      update({
        externalSourceRevision: snapshot.externalSourceRevision + 1,
        historyNotice:
          'Changed outside Tenaoshi · ' + message.file + '. Saved diffs describe earlier writes.',
      });
      return;
    }
    if (message.type === 'project-health') {
      receiveInspector('server', message);
      return;
    }
    if (message.type === 'direct-token')
      return update({
        direct: message.grant,
        ...(message.error ? { actionError: message.error } : {}),
      });
    if (message.type === 'preview-read') return void sharing.answer(message, sendToPreview);
    if (message.type === 'authenticated') {
      const reconnect = socketAttempts > 0;
      socketAttempts = 0;
      clearTimeout(socketDeadline);
      update({ connection: 'ready', reconnecting: false, error: null });
      transport.connected();
      send({ type: 'GET_HISTORY' });
      if (reconnect) {
        staged.recapture();
        previewAttempts = 0;
        reloadPreview();
      }
      refreshMapping();
    } else if (
      message.type === 'HISTORY_UPDATE' &&
      Number.isInteger(message.currentIndex) &&
      Array.isArray(message.stack)
    ) {
      update({
        historyNotice:
          message.revision !== snapshot.history?.revision &&
          !snapshot.historyNotice?.startsWith('Save not confirmed.')
            ? undefined
            : snapshot.historyNotice,
        recent: message.recent,
        history: {
          revision: message.revision,
          stack: message.stack,
          currentIndex: message.currentIndex,
        },
        canUndo: message.currentIndex >= 0,
        canRedo: message.currentIndex < message.stack.length - 1,
      });
    } else if (message.type === 'tree') {
      const requestedFile = message.requestedFile ?? (message.error ? message.file : undefined);
      if (message.requestId !== undefined && requested.get(requestedFile) !== message.requestId)
        return;
      const complete = requestedFile && sourceReads.get(requestedFile);
      if (requestedFile) requested.delete(requestedFile);
      if (typeof message.file === 'string' && typeof message.digest === 'string') {
        if (requestedFile) aliases.set(normalize(requestedFile), normalize(message.file));
        digests.set(canonical(message.file), message.digest);
        jsxParents.set(canonical(message.file), {
          digest: message.digest,
          positions: message.directParents ?? {},
        });
        if (snapshot.selectedIds.length > 1) update({});
        releaseRestoredFile(canonical(message.file), message.tree);
        if (complete) complete(message.digest);
        refreshMapping();
      } else {
        if (complete) complete();
        if (snapshot.selection && sourceRef(snapshot.selection.source)?.file === requestedFile) {
          update({ sourceReady: false, error: message.error });
        }
      }
    } else if (
      message.type === 'inspector-style-source' ||
      message.type === 'style-sources' ||
      message.type === 'inspector-source-excerpt' ||
      message.type === 'draft-revisions'
    ) {
      receiveInspector('server', message);
    } else if (message.type === 'source-preview' && typeof message.requestId === 'string') {
      sourcePreviews.get(message.requestId)?.finish(message);
    } else if (message.type === 'status' && pending && message.transactionId === pending.id) {
      if (message.success) {
        const files: ChangedFile[] = message.changedFiles || [];
        for (const file of files) digests.set(canonical(file.path), file.newDigest);
        const remaps: SavedRemap[] = message.selectionRemaps || [];
        if (remaps.length) remapsWaitingForRender.push(remaps);
        if (files.length) watchSaveListeners.forEach((advance) => advance(remaps, files));
        const selection = snapshot.selection;
        if (selection)
          update({
            selection: {
              ...selection,
              source: mapping.remap(selection.source, remaps),
              owners: selection.owners?.map((owner) => ({
                ...owner,
                source: mapping.remap(owner.source, remaps),
              })),
            },
          });
        if (clipboard) {
          const ref = sourceRef(clipboard);
          clipboard =
            ref && message.deletedSourceIds?.includes(`${ref.file}:${ref.line}:${ref.column}`)
              ? undefined
              : mapping.remap(clipboard, remaps);
        }
        // Only an acknowledgement touching the selected file can advance its captured revision.
        if (
          selection &&
          files.some(({ path }) => canonical(path) === sourceRef(selection.source)?.file)
        )
          selectionRevision = undefined;
        pending.applied(remaps, files, message.historyReceipt);
        update({ styleRulesRevision: snapshot.styleRulesRevision + 1 });
        refreshMapping();
      }
      transport.accept(message);
      if (message.success) finish();
      else finish(message.error || 'Tenaoshi could not save the change.', message.code);
    } else if (message.type === 'annotation-source-changed' && Array.isArray(message.files)) {
      for (const file of message.files)
        if (typeof file === 'string') digests.delete(canonical(file));
      refreshMapping();
      update({ styleRulesRevision: snapshot.styleRulesRevision + 1 });
    } else if (message.type === 'style-file-changed' && typeof message.file === 'string') {
      digests.delete(canonical(message.file));
      update({ styleRulesRevision: snapshot.styleRulesRevision + 1 });
    } else if (message.type === 'scene_update' && !pending && typeof message.file === 'string') {
      digests.delete(canonical(message.file));
      if (
        snapshot.selection?.owners?.some(
          (owner) => sourceRef(owner.source)?.file === canonical(message.file),
        )
      ) {
        update({ styleRulesRevision: snapshot.styleRulesRevision + 1 });
      }
      refreshMapping();
    }
  }

  let imageDrop: ((file: File | null, pasted?: string) => void) | undefined;
  function previewViewport(data: { path?: unknown; suffix?: unknown; x?: unknown; y?: unknown }) {
    if (typeof data.path !== 'string' || !/^\/(?!\/)/.test(data.path)) return;
    return {
      previewPath: data.path.replace(/^\/__tenaoshi_proxy__(?=\/|$)/, '') || '/',
      previewSuffix: typeof data.suffix === 'string' ? data.suffix : '',
      previewScroll: {
        x: typeof data.x === 'number' && Number.isFinite(data.x) ? data.x : 0,
        y: typeof data.y === 'number' && Number.isFinite(data.y) ? data.y : 0,
      },
    };
  }

  function previewTitle(title: string) {
    return title.trim().slice(0, 120) || 'Live preview';
  }

  function acceptDocument(data: {
    documentId: string;
    path?: string;
    suffix?: string;
    title?: string;
  }) {
    leaveDocument();
    failedPreviewUrl = undefined;
    sharing.ready(data.documentId);
    replayStaged = true;
    const needsRecheck = !!selectionToRestore && !selectAfterRender && !restoringStructure();
    healthySince = Date.now();
    if (!needsRecheck) selectionToRestore = undefined;
    stopPreviewRetry();
    update({
      ...previewViewport(data),
      previewReady: false,
      previewDocumentId: data.documentId,
      previewIssue: undefined,
      previewRetrying: false,
      reconcilingPreview: needsRecheck,
      ...(needsRecheck && { selection: null }),
      hovered: null,
      sourceReady: false,
      selectedIds: [],
      contextMenu: null,
      previewScrolling: false,
      title: previewTitle(typeof data.title === 'string' ? data.title : ''),
    });
    sendToPreview({ type: 'tenaoshi:enable-editor-shortcuts' });
    sendToPreview({ type: 'tenaoshi:set-inline-edit-epoch', epoch: inlineEditEpoch });
    syncOverlayMode();
    if (snapshot.interacting)
      sendToPreview({ type: 'tenaoshi:set-interaction-mode', enabled: true });
    if (needsRecheck)
      selectionDeadline = setTimeout(() => {
        if (snapshot.previewDocumentId === data.documentId)
          void reconcileSelection(data.documentId, true);
      }, 2500);
    sharing.verify(sendToPreview);
  }

  async function reconcileSelection(documentId: string, deadline = false) {
    const previous = selectionToRestore;
    if (!previous || recheckingDocument === documentId) return;
    if (
      !deadline &&
      previous.unique &&
      previous.digest &&
      findLayers(snapshot.layers, previous.source).length !== 1
    )
      return;
    clearTimeout(selectionDeadline);
    recheckingDocument = documentId;
    const ref = sourceRef(previous.source);
    if (ref && previous.unique && previous.digest) {
      digests.delete(ref.file);
      requested.delete(ref.file);
    }
    const digest = ref && previous.unique && previous.digest && (await layerRevision(ref.file));
    if (recheckingDocument !== documentId || previous !== selectionToRestore) return;
    const matches = findLayers(snapshot.layers, previous.source);
    const match = matches.length === 1 ? matches[0] : undefined;
    const stamp = match && sourceRef(match.id);
    if (
      match &&
      digest === previous.digest &&
      !!digest &&
      (!stamp?.hash || stamp.hash === ref?.hash)
    ) {
      previous.instanceId = match.instanceId;
      selectionDeadline = setTimeout(() => {
        if (selectionToRestore === previous && snapshot.previewDocumentId === documentId)
          cancelSelectionRecovery();
      }, 2500);
      sendToPreview({
        type: 'tenaoshi:select-element-by-id',
        id: match.id,
        instanceId: match.instanceId,
      });
    } else {
      clearSelectionRecovery();
      update({
        reconcilingPreview: false,
        ...(ref && {
          actionError:
            'The previous selection could not be matched. Select the current element or check Project Health.',
        }),
      });
    }
  }

  function clearSelectionRecovery() {
    selectionToRestore = undefined;
    recheckingDocument = undefined;
    clearTimeout(selectionDeadline);
  }

  function cancelSelectionRecovery() {
    clearSelectionRecovery();
    update({ reconcilingPreview: false });
  }

  function receivePreview(event: MessageEvent, heldRender = false) {
    if (!trustedWindowMessage(event, frame?.contentWindow, preview.href)) return;
    const data = event.data;
    if (data.type === 'tenaoshi:preview-pointerdown') {
      previewPointerListeners.forEach((listener) => listener());
      return;
    }
    if (data.type === 'tenaoshi:ready') {
      if (data.documentId !== snapshot.previewDocumentId) verifyFrame(true);
      return;
    }
    if (data.type === 'tenaoshi:verified-document') {
      sharing.verified(data.documentId, data.challenge);
      return;
    }
    if (data.type === 'tenaoshi:preview-probed') {
      if (
        !documentChallenge ||
        data.challenge !== documentChallenge ||
        typeof data.documentId !== 'string'
      )
        return;
      clearDocumentProbe();
      if (data.buildError) {
        const viewport = previewViewport(data);
        // Keep the retry destination without accepting the failed document as editable.
        if (viewport)
          failedPreviewUrl = comparisonUrl(
            preview.href,
            viewport.previewPath,
            viewport.previewSuffix,
          );
        failPreview('build');
        return;
      }
      if (!upstreamListening) return;
      if (data.documentId !== snapshot.previewDocumentId) acceptDocument(data);
      else {
        for (const request of inspectorReads.values()) {
          if (request.droppedDuringLoad) request.retryStyleRead?.();
        }
        if (
          snapshot.previewReady &&
          healthySince !== undefined &&
          Date.now() - healthySince >= recoveryStableAfter
        )
          previewAttempts = 0;
      }
      return;
    }
    if (!snapshot.previewDocumentId || data.documentId !== snapshot.previewDocumentId) return;
    if (data.type === 'tenaoshi:document-departed') {
      leaveDocument();
      return;
    }
    if (verifyingLoad) {
      if (data.type === 'tenaoshi:inspector-rules-result') {
        const request = inspectorReads.get(data.requestId);
        if (request?.retryStyleRead) request.droppedDuringLoad = true;
      }
      if (data.type === 'tenaoshi:dom-tree' && data.rendered) renderDuringLoad = true;
      return;
    }
    if (data.type === 'tenaoshi:asset-paste') {
      pasteAsset(data);
      return;
    }
    if (data.type === 'tenaoshi:image-drop') {
      imageDrop?.(data.file instanceof File ? data.file : null);
      return;
    }
    if (data.type === 'tenaoshi:annotation-viewport') {
      const viewport = previewViewport(data);
      if (!viewport || !Number.isFinite(data.x) || !Number.isFinite(data.y)) return;
      const title = typeof data.title === 'string' ? previewTitle(data.title) : snapshot.title;
      if (
        snapshot.previewSuffix !== viewport.previewSuffix ||
        snapshot.previewPath !== viewport.previewPath ||
        snapshot.previewScroll.x !== viewport.previewScroll.x ||
        snapshot.previewScroll.y !== viewport.previewScroll.y ||
        snapshot.title !== title
      ) {
        update({ ...viewport, title });
      }
      return;
    }
    if (
      data.type === 'tenaoshi:health-result' ||
      data.type === 'tenaoshi:preview-theme-result' ||
      data.type === 'tenaoshi:rendered-audit-result' ||
      data.type === 'tenaoshi:highlight-token-result' ||
      data.type === 'tenaoshi:impact-pages-result' ||
      data.type === 'tenaoshi:class-impact-result' ||
      data.type === 'tenaoshi:watch-rendered-result' ||
      data.type === 'tenaoshi:inspector-rules-result' ||
      data.type === 'tenaoshi:compare-elements-result' ||
      data.type === 'tenaoshi:measure-layers-result' ||
      data.type === 'tenaoshi:check-image-result' ||
      data.type === 'tenaoshi:annotation-point-result'
    ) {
      receiveInspector('preview', data);
      return;
    }
    if (data.type === 'tenaoshi:query-result') {
      const hit = data.result;
      containerQueries.get(data.id)?.(
        typeof hit?.parentId === 'string' && Number.isFinite(hit.x) && Number.isFinite(hit.y)
          ? hit
          : undefined,
      );
      return;
    }
    const treeMessage = data.type === 'tenaoshi:dom-tree';
    const rendered = treeMessage && (heldRender || !!data.rendered || renderDuringLoad);
    if (treeMessage) renderDuringLoad = false;
    if (
      pending &&
      (pending.history || held.length || rendered) &&
      ['tenaoshi:dom-tree', 'tenaoshi:overlay', 'tenaoshi:clear-selection'].includes(data.type)
    ) {
      held.push({ event, rendered });
      return;
    }
    if (treeMessage && Array.isArray(data.tree)) {
      sharing.tree(data.documentId);
      const firstTree = !snapshot.previewReady;
      if (firstTree) update({ previewReady: true });
      if (rendered) {
        remapsWaitingForRender = [];
        restoredFiles.clear();
        update({ styleRulesRevision: snapshot.styleRulesRevision + 1 });
      } else if (data.stylesChanged) {
        update({ previewStylesRevision: snapshot.previewStylesRevision + 1 });
      }
      const treeJson = JSON.stringify(data.tree);
      if (treeJson !== previousTreeJson) {
        previousTreeJson = treeJson;
        // Only the primary node emits a deselection. A render can remove multiple
        // selected rows at once, including secondary rows that never send a message.
        if (snapshot.selectedIds.length > 1) {
          // Removing an unstamped node also changes the tree. On these updates, keep
          // IDs not yet listed in the previous tree until the preview reports them.
          const mounted = snapshot.selectedIds.filter(
            (id) => layerPath(data.tree, id) || (!rendered && !layerPath(snapshot.layers, id)),
          );
          if (mounted.length !== snapshot.selectedIds.length) {
            const keepPrimary =
              snapshot.selection && mounted.includes(snapshot.selection.instanceId);
            update({
              selectedIds: mounted,
              contextMenu: null,
              ...(!keepPrimary && { selection: null, sourceReady: false }),
            });
            if (!mounted.length) {
              layerSelection = undefined;
              menuAfterSelect = undefined;
              sendToPreview({ type: 'tenaoshi:clear-selection' });
            }
          }
        }
        const selection = snapshot.selection;
        const sharedInstances = selection
          ? findLayers(data.tree, selection.source, true).length
          : 0;
        // Check the old tree before the new count makes a surviving sibling look unique.
        if (
          selection &&
          snapshot.selectedIds.length === 1 &&
          snapshot.selectedIds[0] === selection.instanceId &&
          selection.sharedInstances !== 1 &&
          !layerPath(data.tree, selection.instanceId)
        ) {
          layerSelection = undefined;
          menuAfterSelect = undefined;
          update({ layers: data.tree, selection: null, selectedIds: [], contextMenu: null });
          sendToPreview({ type: 'tenaoshi:clear-selection' });
        } else {
          update({
            layers: data.tree,
            ...(selection && sharedInstances !== selection.sharedInstances
              ? { selection: { ...selection, sharedInstances } }
              : {}),
          });
        }
        refreshMapping();
      }
      if ((firstTree || rendered) && selectionToRestore && snapshot.connection === 'ready')
        void reconcileSelection(data.documentId);
      if (replayStaged && (firstTree || rendered) && data.tree.length)
        replayStagedDraft(data.documentId);
      if (rendered && restoreStructure && Date.now() > restoreStructure.expires)
        restoreStructure = undefined;
      // Vite's reload reports an empty tree, and a render of the old tree can arrive first. Its sources
      // may already equal remapped ones (after Delete, B takes A's old column), so wait for a changed tree.
      if (
        rendered &&
        restoreStructure &&
        data.tree.length &&
        layerShape(data.tree) !== restoreStructure.before
      ) {
        const layer = restoreStructure.pick(data.tree);
        if (layer) {
          // Keep the intent until the bridge selects the result. If HMR replaces
          // this document before the reply, the fresh tree can attempt it again.
          if (restoreStructure.instanceId !== layer.instanceId) {
            restoreStructure.instanceId = layer.instanceId;
            sendToPreview({
              type: 'tenaoshi:select-element-by-id',
              id: layer.id,
              instanceId: layer.instanceId,
            });
          }
          return;
        }
      }
      if (rendered && selectAfterRender) {
        const anchors = findLayers(data.tree, selectAfterRender.source);
        const anchor = anchors.length === 1 ? anchors[0] : undefined;
        const layer =
          anchor && selectAfterRender.parent
            ? layerPath(data.tree, anchor.instanceId)?.at(-2)
            : anchor;
        if (layer && selectAfterRender.instanceId !== layer.instanceId) {
          selectAfterRender.instanceId = layer.instanceId;
          sendToPreview({
            type: 'tenaoshi:select-element-by-id',
            id: layer.id,
            instanceId: layer.instanceId,
          });
        }
      }
      if (rendered && layerSelection && Date.now() <= layerSelection.expires) {
        // A click can arrive as Vite replaces the frame, before the new instance list is available.
        // Retry a distinct authored target once per rendered instance. Shift-click is never replayed.
        const source = layerSelection.source;
        const matches = findLayers(data.tree, source).filter(
          (layer) => liveSource(layer.id) === source,
        );
        if (matches.length === 1 && matches[0].instanceId !== layerSelection.instanceId) {
          const [layer] = matches;
          layerSelection.instanceId = layer.instanceId;
          sendToPreview({
            type: 'tenaoshi:select-element-by-id',
            id: layer.id,
            instanceId: layer.instanceId,
            scrollIntoView: true,
          });
          return;
        }
      }
    } else if (data.type === 'tenaoshi:overlay' && typeof data.instanceId === 'string') {
      if (data.isHover) {
        // The Layers pointer already highlights the row via CSS :hover.
        const hovered = data.fromLayer === true ? null : data.instanceId;
        if (snapshot.hovered !== hovered) update({ hovered });
        return;
      }
      if (typeof data.source !== 'string' || !data.computedStyles) return;
      if (snapshot.reconcilingPreview && data.refresh) return;
      if (selectAfterRender && data.refresh) return;
      if (!data.refresh) {
        // A newly chosen element supersedes our queued automatic selection.
        // A probe can also echo an existing selection without user input.
        if (!data.selectionSnapshot || selectAfterRender?.instanceId === data.instanceId)
          selectAfterRender = undefined;
        if (!data.selectionSnapshot || restoreStructure?.instanceId === data.instanceId)
          restoreStructure = undefined;
      }
      const source = liveSource(data.source);
      // A remount can replace a selected DOM node without reloading the iframe. The bridge
      // publishes the new tree first. Never revive a cleared selection or guess among repeats.
      const replaced = data.refresh && !snapshot.selectedIds.includes(data.instanceId);
      if (replaced) {
        const previous = snapshot.selection;
        if (
          !previous ||
          snapshot.selectedIds.length !== 1 ||
          snapshot.selectedIds[0] !== previous.instanceId ||
          layerPath(snapshot.layers, previous.instanceId)
        )
          return;
        if (previous.source !== source) {
          const destination = savedReplacement(previous, 'refresh');
          if (
            !destination ||
            destination.instanceId !== data.instanceId ||
            destination.id !== data.source
          )
            return;
        } else {
          const matches = findLayers(snapshot.layers, source, true);
          if (matches.length !== 1 || matches[0].instanceId !== data.instanceId) return;
        }
      }
      const file = sourceRef(source)?.file;
      if (file && restoredFiles.has(file)) return;
      const previous = snapshot.reconcilingPreview ? selectionToRestore : undefined;
      const recoveredGuideTarget =
        !!previous &&
        previous.instanceId === data.instanceId &&
        previous.source === source &&
        previous.path === snapshot.previewPath &&
        previous.suffix === snapshot.previewSuffix &&
        !data.isShift;
      if (previous) clearSelectionRecovery();
      if (!data.refresh) {
        layerSelection = undefined;
        selectionRevision = undefined;
      }
      // Pin the revision from the same render that supplied the coordinates.
      // Passive refreshes must not replace the revision of an existing selection.
      const previewDigest =
        typeof data.sourceDigest === 'string' && /^[a-f0-9]{64}$/.test(data.sourceDigest)
          ? data.sourceDigest
          : undefined;
      if (previewDigest && selectionRevision && selectionRevision.digest !== previewDigest) {
        if (pending) {
          held.push({ event, rendered });
          return;
        }
        // A queued refresh of the pre-save DOM can arrive after our acknowledgement.
        if (
          data.refresh &&
          snapshot.selection?.instanceId === data.instanceId &&
          snapshot.selection?.previewDigest === previewDigest
        )
          return;
        update({
          selection: null,
          selectedIds: [],
          selectedStyles: {},
          sourceReady: false,
          contextMenu: null,
        });
        sendToPreview({ type: 'tenaoshi:clear-selection' });
        return;
      }
      if (previewDigest)
        selectionRevision = { instanceId: data.instanceId, source, digest: previewDigest };
      const selectedIds =
        !replaced && (data.isShift || data.refresh)
          ? [...new Set([...snapshot.selectedIds, data.instanceId])]
          : [data.instanceId];
      const rect = data.rect;
      const selectedStyles: EditorSnapshot['selectedStyles'] = {
        ...snapshot.selectedStyles,
        [data.instanceId]: data.computedStyles,
      };
      if (data.refresh && data.selectedDisplays) {
        for (const id of selectedIds) {
          const display = data.selectedDisplays[id];
          if (typeof display === 'string' && selectedStyles[id])
            selectedStyles[id] = { ...selectedStyles[id], display };
        }
      }
      const selectionChange: Partial<EditorSnapshot> = {
        ...(previous && { reconcilingPreview: false }),
        selection: {
          instanceId: data.instanceId,
          source,
          previewSource: data.source,
          previewDigest,
          liveStates: typeof data.liveStates === 'string' ? data.liveStates : undefined,
          svg: data.svg,
          plainImage: data.plainImage === true,
          styles: data.computedStyles,
          owners: Array.isArray(data.owners)
            ? data.owners.slice(0, 6).flatMap((owner: ComponentOwner) =>
                typeof owner?.name === 'string' &&
                typeof owner.source === 'string' &&
                owner.source.length <= 2048
                  ? [
                      {
                        name: owner.name,
                        source: liveSource(owner.source),
                        props: owner.props,
                        root: owner.root === true,
                      },
                    ]
                  : [],
              )
            : [],
          inlineStyle:
            typeof data.computedStyles.inlineStyle === 'string'
              ? data.computedStyles.inlineStyle
              : undefined,
          sizing: data.sizing ?? {
            mainAxis: null,
            width: '',
            height: '',
            flexGrow: '',
            flexBasis: '',
          },
          size: { width: rect?.width ?? 0, height: rect?.height ?? 0 },
          rect:
            rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ? rect : null,
          tag:
            typeof data.computedStyles.tagName === 'string'
              ? data.computedStyles.tagName
              : 'Element',
          text: typeof data.textContent === 'string' ? data.textContent : undefined,
          rowKey:
            typeof data.rowKey === 'string' && data.rowKey.length <= 64 ? data.rowKey : undefined,
          textEditable: data.textEditable === true,
          applicationText: data.applicationText === true,
          sharedInstances: findLayers(snapshot.layers, source, true).length,
        },
        selectedIds,
        selectedStyles,
        ...(snapshot.contextMenu &&
        !data.refresh &&
        snapshot.contextMenu.instanceId !== data.instanceId
          ? { contextMenu: null }
          : {}),
        error: null,
        ...(data.refresh ? {} : { actionError: null }),
      };
      update(selectionChange, recoveredGuideTarget);
      refreshMapping();
      const pendingMenu = !data.refresh && !data.isShift ? menuAfterSelect : undefined;
      if (pendingMenu) {
        menuAfterSelect = undefined;
        if (Date.now() <= pendingMenu.expires)
          update({ contextMenu: { ...pendingMenu.point, instanceId: data.instanceId } });
      }
    } else if (data.type === 'tenaoshi:clear-selection') {
      if (data.fromPointer) {
        selectAfterRender = undefined;
        restoreStructure = undefined;
        if (snapshot.reconcilingPreview) cancelSelectionRecovery();
      }
      const previous = snapshot.selection;
      let restore: Layer | undefined;
      if (data.ambiguousInstanceId) {
        if (
          !previous ||
          previous.instanceId !== data.ambiguousInstanceId ||
          snapshot.selectedIds.length !== 1 ||
          snapshot.selectedIds[0] !== previous.instanceId ||
          layerPath(snapshot.layers, previous.instanceId)
        )
          return;
        // A template remount can also replace the previously selected parent.
        // Do not let its recovery override the result of a move or insertion.
        if (!selectAfterRender && !restoringStructure())
          restore = savedReplacement(previous, 'ambiguous', data.remountedTemplate);
      }
      menuAfterSelect = undefined;
      update({
        selection: null,
        selectedIds: [],
        sourceReady: false,
        removableAutoLayout: false,
        contextMenu: null,
        actionError: null,
      });
      if (restore)
        sendToPreview({
          type: 'tenaoshi:select-element-by-id',
          id: restore.id,
          instanceId: restore.instanceId,
        });
    } else if (data.type === 'tenaoshi:element-deselected') {
      const selectedIds = snapshot.selectedIds.filter((id) => id !== data.instanceId);
      const wasPrimary = snapshot.selection?.instanceId === data.instanceId;
      update({
        selectedIds,
        actionError: null,
        ...(wasPrimary ? { selection: null, sourceReady: false } : {}),
      });
      refreshMapping();
    } else if (
      data.type === 'tenaoshi:workbench-landings-result' &&
      typeof data.requestId === 'string'
    ) {
      landingQueries.get(data.requestId)?.(
        Array.isArray(data.candidates)
          ? { candidates: data.candidates.slice(0, 12), absolute: data.absolute }
          : undefined,
      );
    } else if (data.type === 'tenaoshi:workbench-drag') {
      if (
        ['start', 'move', 'end', 'cancel'].includes(data.phase) &&
        typeof data.instanceId === 'string' &&
        Number.isInteger(data.pointerId) &&
        Number.isFinite(data.clientX) &&
        Number.isFinite(data.clientY) &&
        typeof data.altKey === 'boolean'
      ) {
        canvasDragListeners.forEach((listener) => listener(data));
      }
    } else if (data.type === 'tenaoshi:check-inline-text') {
      const target = snapshot.selection;
      if (
        target &&
        data.epoch === inlineEditEpoch &&
        data.documentId === snapshot.previewDocumentId &&
        data.instanceId === target.instanceId &&
        data.source === target.previewSource &&
        typeof data.text === 'string' &&
        Number.isInteger(data.requestId)
      ) {
        void checkInlineText(target, data);
      }
    } else if (data.type === 'tenaoshi:inline-text-edit') {
      if (
        data.epoch === inlineEditEpoch &&
        data.documentId === snapshot.previewDocumentId &&
        typeof data.source === 'string' &&
        typeof data.value === 'string' &&
        typeof data.instanceId === 'string' &&
        typeof data.previousValue === 'string'
      ) {
        void saveCanvasText(data);
      }
    } else if (data.type === 'tenaoshi:editor-shortcut') {
      if (globalThis.document?.querySelector('dialog:modal')) return;
      if (data.action === 'command-palette' && !snapshot.interacting)
        commandPaletteListeners.forEach((open) => open());
      else if (typeof data.action === 'string' && canRunShortcut(data.action))
        runShortcut(data.action);
    } else if (
      data.type === 'tenaoshi:contextmenu' &&
      !snapshot.interacting &&
      !snapshot.insertTool &&
      typeof data.source === 'string' &&
      Number.isFinite(data.clientX) &&
      Number.isFinite(data.clientY)
    ) {
      const rect = frame?.getBoundingClientRect();
      const width = frame?.offsetWidth;
      if (!rect || !width) return;
      const scale = rect.width / width;
      const source = liveSource(data.source);
      const candidates = findLayers(snapshot.layers, source, true);
      const selectedIds = new Set(snapshot.selectedIds);
      const selected =
        candidates.find((layer) => selectedIds.has(layer.instanceId)) ??
        (candidates.length === 1
          ? layerPath(snapshot.layers, candidates[0].instanceId)
              ?.reverse()
              .find((layer) => selectedIds.has(layer.instanceId))
          : undefined);
      if (selected || candidates.length === 1) {
        openContextMenu(
          { x: rect.left + data.clientX * scale, y: rect.top + data.clientY * scale },
          selected ?? candidates[0],
        );
      }
    } else if (data.type === 'tenaoshi:element-hover-exit') {
      if (snapshot.hovered !== null) update({ hovered: null });
    } else if (
      data.type === 'tenaoshi:preview-scrolling' &&
      snapshot.previewScrolling !== !!data.active
    ) {
      update({ previewScrolling: !!data.active });
    }
  }

  function submit(
    message: object,
    applied: Applied,
    history = false,
    guided = false,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (snapshot.firstEditActive && !guided) {
        reject(new Error('Finish or skip the first edit guide first.'));
        return;
      }
      if (snapshot.connection !== 'ready' || pending || (!history && !previewCanSave())) {
        reject(
          new Error(
            'Wait for the preview to reconnect and match the current source before saving.',
          ),
        );
        return;
      }
      const id = crypto.randomUUID();
      const timer = setTimeout(() => {
        socket?.close();
        held = [];
        transport.disconnected();
        finish('Check the current source before retrying this change.');
      }, 12000);
      pending = { id, applied, history, resolve, reject, timer };
      update({ saving: true });
      transport.send(JSON.stringify({ ...message, transactionId: id }));
    });
  }

  function selectedEdit(target: Selection) {
    requireUnlocked([target.instanceId, ...snapshot.selectedIds]);
    return selectedSource(target);
  }

  // Inspection must keep working while locked. Properties caches these reads across unlock.
  function selectedSource(target: Selection) {
    const current = snapshot.selection;
    const ref =
      current?.instanceId === target.instanceId &&
      current.previewDigest === target.previewDigest &&
      sourceRef(current.source);
    const digest = ref && digests.get(ref.file);
    if (
      !ref ||
      !digest ||
      !snapshot.sourceReady ||
      (selectionRevision && selectionRevision.digest !== digest)
    )
      throw new Error('The selected source is unavailable.');
    return { ...ref, expectedDigest: digest };
  }

  async function mutate(target: Selection, change: object, applied: Applied) {
    return submit({ type: 'edit', ...selectedEdit(target), change }, applied);
  }

  async function editProperties(
    target: Selection,
    change: StagedEdit['change'],
    applied: Applied,
    originalText?: string,
  ) {
    if (snapshot.stagedMode) {
      if (target.sharedInstances !== 1)
        throw new Error('Select a layer with its own source to stage edits.');
      const edit = { ...selectedEdit(target), change };
      // Replacing textContent would discard the live interpolation during review.
      if (
        change.type === 'text' &&
        snapshot.sourceCapabilities?.literalText !== undefined &&
        (snapshot.sourceCapabilities.mixedText ||
          snapshot.sourceCapabilities.literalText !== target.text)
      ) {
        staged.stageMany([{ edit }]);
        return;
      }
      await staged.stage(edit, {
        source: target.previewSource,
        instanceId: target.instanceId,
        originalText,
        documentId: snapshot.previewDocumentId,
        unique: findLayers(snapshot.layers, target.source, true).length === 1,
        omitFromRecovery: change.type === 'text' && !canRecoverText(target),
      });
      return;
    }
    await mutate(target, change, applied);
  }

  function validateStyles(styles: Partial<Record<StyleProperty, string>>) {
    if (
      !Object.entries(styles).every(([property, value]) =>
        CSS.supports(camelToKebab(property), value),
      )
    ) {
      throw new Error('Enter a valid CSS value.');
    }
  }

  async function motionOptions(target: Selection) {
    const ref = selectedEdit(target);
    const { motion, keyframes, utilitySafe, stylesheets } = await readInspector('preview', {
      type: 'tenaoshi:inspector-rules',
      instanceId: target.instanceId,
      motion: true,
    });
    const options: (MotionSource & {
      selector: string;
      file: string;
      count: number;
      source: string;
      digest: string;
      usageDigest?: string;
    })[] = [];
    let reason = motion?.length
      ? 'No editable CSS animation target.'
      : 'Choose a layer with a simple class in an imported plain CSS file.';
    for (const item of motion ?? []) {
      if (item.scripted) {
        reason = 'JavaScript controls an animation on this class. Edit it in code.';
        continue;
      }
      if (item.inline) {
        reason = 'An inline animation controls this class. Edit it in code.';
        continue;
      }
      try {
        const { styles } = await readInspector('server', {
          type: 'inspect-motion',
          file: item.file,
          selector: item.selector,
        });
        if (!styles?.motion) continue;
        if (item.authored || (item.hasMotion && !styles.motion.current)) {
          reason = 'An existing CSS animation controls this layer. Its rules are read-only.';
          continue;
        }
        const info = styles.motion;
        const authored = new Set(info.authored);
        const available = info.available.filter((name) => {
          const count = keyframes && Object.hasOwn(keyframes, name) ? keyframes[name] : 0;
          return authored.has(name) ? count === 1 : count === 0;
        });
        if (!available.length || (info.current && !available.includes(info.current.name))) {
          reason = 'Keyframes are missing or ambiguous on this page.';
          continue;
        }
        options.push({ ...item, ...info, available, digest: styles.digest, source: styles.file });
      } catch (e) {
        reason = String(e);
      }
    }
    if (utilitySafe && target.sharedInstances === 1 && /\.[jt]sx$/.test(ref.file)) {
      for (const file of (stylesheets ?? []).filter((file) => /\.css$/i.test(file))) {
        try {
          const { styles } = await readInspector('server', {
            type: 'inspect-tailwind-motion',
            file,
          });
          const info = styles?.motion;
          if (!styles || !info?.version) continue;
          const available = info.available.filter(
            (name) =>
              !keyframes ||
              !Object.hasOwn(keyframes, name) ||
              (!!info.existing?.[name] && keyframes[name] === 1),
          );
          if (available.length)
            options.push({
              ...info,
              available,
              selector: 'Tailwind v' + info.version,
              file: styles.file,
              count: 1,
              digest: styles.digest,
              source: styles.file,
              usageDigest: ref.expectedDigest,
            });
        } catch {
          /* Ordinary stylesheets have no Tailwind destination. */
        }
      }
    }
    if (!options.length) throw Error(reason);
    return options;
  }
  function utilityEdits(
    target: Selection,
    option: Awaited<ReturnType<typeof motionOptions>>[number],
    settings: MotionSettings,
  ) {
    const ref = selectedEdit(target);
    if (!option.entry || option.usageDigest !== ref.expectedDigest || settings.range)
      throw Error('The class or selection changed. Reopen Animation.');
    return [
      {
        file: option.source,
        expectedDigest: option.digest,
        line: 1,
        column: 1,
        change: { type: 'motion-definition', value: { entry: option.entry, settings } },
      },
      { ...ref, change: { type: 'motion-class', value: motionUtility(settings, option.existing) } },
    ];
  }
  async function previewMotion(
    target: Selection,
    option: Awaited<ReturnType<typeof motionOptions>>[number],
    settings: MotionSettings,
  ) {
    const result = await requestDiff({
      type: 'preview-batch',
      edits: utilityEdits(target, option, settings),
    });
    if (!result.success) throw Error(result.error);
    return result.files;
  }
  async function saveMotion(
    target: Selection,
    option: Awaited<ReturnType<typeof motionOptions>>[number],
    settings: MotionSettings,
  ) {
    const before = selectedEdit(target);
    const available = await motionOptions(target);
    if (
      !available.some(
        (o) =>
          o.selector === option.selector &&
          o.entry === option.entry &&
          o.usageDigest === option.usageDigest &&
          o.source === option.source &&
          o.digest === option.digest &&
          o.count === option.count &&
          o.available.includes(settings.name),
      ) ||
      selectedEdit(target).expectedDigest !== before.expectedDigest ||
      snapshot.selection?.source !== target.source ||
      !canInsert(snapshot) ||
      snapshot.stagedMode ||
      snapshot.selectedIds.length !== 1
    )
      throw Error('The class or selection changed. Reopen Animation.');
    if (option.version)
      return submit(
        { type: 'batch-edit', edits: utilityEdits(target, option, settings) },
        () => {},
      );
    await submit(
      {
        type: 'edit',
        file: option.source,
        expectedDigest: option.digest,
        line: 1,
        column: 1,
        change: { type: 'css-motion', value: { ...settings, selector: option.selector } },
      },
      () => {},
    );
  }

  async function styleRules(
    instanceId: string,
    signal?: AbortSignal,
    viewport?: { width: number; height?: number },
  ) {
    const { rules, stylesheets, cascadeIncomplete } = await readInspector(
      'preview',
      { type: 'tenaoshi:inspector-rules', instanceId, viewport },
      signal,
      { retryStyleRead: true },
    );
    return {
      rules: Array.isArray(rules) ? rules.slice(0, 60) : [],
      cascadeIncomplete: cascadeIncomplete === true || (Array.isArray(rules) && rules.length > 60),
      stylesheets: Array.isArray(stylesheets)
        ? stylesheets.slice(0, 60).filter((file) => typeof file === 'string' && file.length <= 2048)
        : [],
    };
  }

  async function readInlineStyles(target: Selection) {
    const ref = selectedSource(target);
    const { styles } = await readInspector('server', { type: 'inspect-inline-styles', ...ref });
    if (!styles) throw new Error('Tenaoshi could not read the element’s inline styles.');
    return styles;
  }

  function inlineValues(target: Selection) {
    const ref = sourceRef(target.source);
    return ref ? staged.inlineValues(ref) : {};
  }

  async function readCssRule(rule: InspectorRule, signal?: AbortSignal): Promise<CssDestination> {
    const revision = snapshot.styleRulesRevision;
    const { styles } = await readInspector('server', { type: 'inspect-css-rule', ...rule }, signal);
    if (!styles || (signal && revision !== snapshot.styleRulesRevision)) {
      throw new Error('Tenaoshi could not read the current CSS rule.');
    }
    digests.set(canonical(styles.file), styles.digest);
    if (!styles.readOnly || typeof document === 'undefined') return { rule, source: styles };
    const readOnly = { ...styles.readOnly };
    for (const [property, reason] of Object.entries(styles.readOnly)) {
      for (const longhand of declarationProperties(property, 'var(--tenaoshi-source-value)')) {
        // The server ranks explicit gap longhands independently, including
        // overrides from gap, grid-gap and all in the same rule.
        if (property === 'gap' && Object.hasOwn(styles.declarations, longhand)) continue;
        readOnly[longhand] ??= reason;
      }
    }
    return { rule, source: { ...styles, readOnly } };
  }

  async function readAuthoredCssRules(
    rules: InspectorRule[],
    sources: StyleSources | undefined,
    width: number,
    signal?: AbortSignal,
  ) {
    const entries = await Promise.all(
      authoredCssRules(rules, sources, width).map(async ({ rule, disabled, cascadeOnly }) => {
        if (cascadeOnly) return { rule, cascadeOnly };
        if (disabled) return { rule, reason: disabled };
        try {
          return { rule, destination: await readCssRule(rule, signal) };
        } catch (error) {
          if (hasErrorCode(error, 'GENERATED_RULE')) return;
          const reason = error instanceof Error ? error.message : String(error);
          return { rule, reason };
        }
      }),
    );
    return entries.filter((entry) => entry !== undefined);
  }

  async function readStyleSources(target: Selection, signal?: AbortSignal) {
    const { file, line, column, expectedDigest, hash } = selectedSource(target);
    const revision = snapshot.styleRulesRevision;
    const path = snapshot.previewPath;
    const sources = await inspectStyleSources(
      { file, line, column, expectedDigest, hash },
      target.owners,
      signal,
      target.rowKey,
    );
    const current = selectedSource(target);
    if (
      (sources.editScopes &&
        (revision !== snapshot.styleRulesRevision ||
          JSON.stringify(target.owners) !== JSON.stringify(snapshot.selection?.owners))) ||
      current.expectedDigest !== expectedDigest ||
      current.file !== file ||
      current.line !== line ||
      current.column !== column
    ) {
      throw new Error('Tenaoshi could not read the current style sources.');
    }
    if (sources.editScopes) scopeRevisions.set(sources, revision);
    if (
      !signal?.aborted &&
      path === snapshot.previewPath &&
      revision === snapshot.styleRulesRevision &&
      snapshot.selectedIds.length === 1 &&
      JSON.stringify(snapshot.sourceCapabilities) !== JSON.stringify(sources.capabilities)
    )
      update({ sourceCapabilities: sources.capabilities });
    return sources;
  }

  async function inspectStyleSources(
    ref: ElementEditRef,
    componentOwners?: ComponentOwner[],
    signal?: AbortSignal,
    rowKey?: string,
  ) {
    const { file, line, column, expectedDigest } = ref;
    const owners = componentOwners?.map((owner) => {
      const ref = sourceRef(owner.source);
      return {
        name: owner.name,
        props: owner.props,
        ...ref,
        expectedDigest: (ref && digests.get(ref.file)) || undefined,
      };
    });
    const { sources } = await readInspector(
      'server',
      {
        type: 'inspect-style-sources',
        ...(rowKey && { rowKey }),
        file,
        line,
        column,
        expectedDigest,
        ...(owners?.length && { owners }),
      },
      signal,
    );
    if (!sources || sources.digest !== expectedDigest)
      throw new Error('Tenaoshi could not read the current style sources.');
    return sources;
  }

  function tailwindTarget(target: Selection, sources?: StyleSources, choice?: string) {
    const ref = selectedEdit(target);
    if (!sources?.editScopes) {
      if (target.owners?.length || (choice && choice !== 'element'))
        throw new Error('The component scope could not be verified. Select the layer again.');
      return { ref };
    }
    if (
      scopeRevisions.get(sources) !== snapshot.styleRulesRevision ||
      JSON.stringify(target.owners) !== JSON.stringify(snapshot.selection?.owners)
    ) {
      throw new Error('The component scopes changed. Wait for Properties to refresh.');
    }
    const options = tailwindScopeOptions(sources);
    const { selected: scope, reason } = componentScope(options, choice);
    if (!scope) throw new Error(reason);
    if (scope.usage) {
      const { file, line, column, expectedDigest } = scope.usage;
      const current = digests.get(canonical(file));
      if (!expectedDigest || (current && current !== expectedDigest)) {
        throw new Error('The component usage changed. Wait for Properties to refresh.');
      }
      return { ref: { file, line, column, expectedDigest } };
    }
    if (scope.cvaTarget && !snapshot.stagedMode)
      throw new Error('Choose Staged mode to review this shared cva edit.');
    const variant = scope.variant && { group: scope.variant.group, option: scope.variant.option };
    return { ref, variant, cvaTarget: scope.cvaTarget };
  }

  function stagedTailwindValues(
    target: Selection,
    breakpoint?: string,
    state?: StyleState,
    sources?: StyleSources,
    choice?: string,
  ) {
    if (!snapshot.hasDraft) return {};
    try {
      const { ref, variant, cvaTarget } = tailwindTarget(target, sources, choice);
      return staged.tailwindValues(ref, breakpoint, state, variant, cvaTarget);
    } catch {
      return {};
    }
  }

  function stagedStylexValues(
    target: Selection,
    destination: {
      source: { variable: string; key: string };
      condition: { pseudo?: string; media?: string };
    },
  ) {
    const ref = sourceRef(target.source);
    return ref ? staged.stylexValues(ref, destination.source, destination.condition) : {};
  }

  type ElementEditRef = ReturnType<typeof selectedEdit>;
  type Styles = Partial<Record<StyleProperty, string>>;
  type NewRule = Extract<StyleDestination, { kind: 'new-rule' }>;

  async function readAutoStyleContext(
    ref: ElementEditRef,
    instanceId: string,
    width: number,
    readSources = inspectStyleSources(ref),
    viewport?: { width: number; height?: number },
  ) {
    const [sources, preview] = await Promise.all([
      readSources,
      styleRules(instanceId, undefined, viewport),
    ]);
    const entries = await readAuthoredCssRules(preview.rules, sources, width);
    const rules = entries.flatMap((entry) => (entry.destination ? [entry.destination] : []));
    return {
      preferred: 'auto',
      width,
      sources,
      rules,
      stylesheets: preview.stylesheets,
      matchedRules: entries.map((entry) => entry.rule),
      cascadeIncomplete: preview.cascadeIncomplete,
      inlineHas: () => false,
      cssHas,
    } satisfies DestinationContext;
  }

  const changedDuringReview = () =>
    new Error(
      translate('The writeback destination changed during review. Review it again before saving.'),
    );

  async function confirmStagedDestinations(checks: StagedDestinationCheck[]) {
    const groups = new Map<string, StagedDestinationCheck[]>();
    for (const check of checks) {
      const key = JSON.stringify([
        check.target,
        check.preferred,
        check.width,
        check.height,
        check.state,
        check.tailwindScope,
      ]);
      const group = groups.get(key);
      if (group) group.push(check);
      else groups.set(key, [check]);
    }
    const currentView = () => [
      snapshot.previewPath,
      snapshot.previewDocumentId,
      snapshot.styleRulesRevision,
      snapshot.previewStylesRevision,
      frame?.clientWidth,
      frame?.clientHeight,
    ];
    const reviewView = JSON.stringify(currentView());
    async function readDestinations() {
      const results = await Promise.all(
        [...groups.values()].map(async (group) => {
          const { target, preferred, state, tailwindScope } = group[0];
          const width = group[0].width ?? frame?.clientWidth;
          const height = group[0].height;
          const instanceId = draftInstance(target);
          const layer =
            instanceId &&
            findLayers(snapshot.layers, target.source).find(
              (candidate) => candidate.instanceId === instanceId,
            );
          const source = layer && liveSource(layer.id);
          const ref = source && sourceRef(source);
          const expectedDigest = ref && digests.get(ref.file);
          if (!snapshot.previewReady || !instanceId || !source || !ref || !expectedDigest || !width)
            return group.map((check) => ({ check, current: undefined }));

          const viewport = { width, height };
          const needsFlow =
            preferred === 'auto' && group.some(({ property }) => hasLogicalAlias(property));
          const { measurement, owners, flowTrace } = await readInspector('preview', {
            type: 'tenaoshi:inspector-rules',
            instanceId,
            measureNames: ['direction', 'writing-mode'],
            includeOwners: true,
            traceFlow: needsFlow,
            viewport,
          });
          if (!measurement) return group.map((check) => ({ check, current: undefined }));
          const componentOwners = owners?.map((owner) => ({
            ...owner,
            source: liveSource(owner.source),
          }));
          const editRef = { ...ref, expectedDigest };
          const auto = await readAutoStyleContext(
            editRef,
            instanceId,
            width,
            inspectStyleSources(editRef, componentOwners),
            viewport,
          );
          const { selected: scope } = componentScope(
            tailwindScopeOptions(auto.sources),
            tailwindScope,
          );
          const variant = scope?.variant && {
            group: scope.variant.group,
            option: scope.variant.option,
          };
          const context: DestinationContext = {
            ...auto,
            preferred,
            state,
            tailwindScope,
            inlineHas: (property) =>
              group.some((check) => check.property === property && check.inline),
            tailwindValues: (breakpoint, pseudo) =>
              staged.tailwindValues(
                scope?.usage ?? ref,
                breakpoint,
                pseudo,
                variant,
                scope?.cvaTarget,
              ),
            stylexValues: (destination) =>
              staged.stylexValues(ref, destination.source, destination.condition),
          };
          const cssProperties = new Set(
            group
              .filter(({ liveRoute }) => liveRoute !== undefined)
              .map(({ property }) => property),
          );
          const flow = flowTrace
            ? viewportStyleFlow(flowTrace)
            : measurement.width === width && (height === undefined || measurement.height === height)
              ? {
                  direction: measurement.values.direction,
                  writingMode: measurement.values['writing-mode'],
                }
              : undefined;
          const routes = await mixedStyleRoutes(
            context,
            flow,
            async (traceNames) =>
              (
                await readInspector('preview', {
                  type: 'tenaoshi:inspector-rules',
                  instanceId,
                  traceNames,
                  traceState: state,
                  viewport,
                })
              ).trace,
            group.map(({ property }) => property),
            cssProperties,
          );
          // An unchanged winner can still be inherited by the staged rule.
          // Keep the normal writeback routing unless the live CSS winner moved.
          for (const { property, liveRoute } of group) {
            const route = routes.get(property);
            if (
              liveRoute !== undefined &&
              sameMixedStyleRoute(route, liveRoute) &&
              (route !== null || flow || !hasLogicalAlias(property))
            )
              routes.delete(property);
          }
          context.mixedRoutes = routes;
          for (const check of group) {
            if (
              (check.dynamicColor &&
                (check.dynamicColor !== expectedDigest ||
                  !context.sources?.capabilities?.dynamicColor)) ||
              (check.astroLayoutDigest &&
                (check.astroLayoutDigest !==
                  context.sources?.capabilities?.astroSlot?.layoutDigest ||
                  findLayers(snapshot.layers, source, true).length !== 1)) ||
              ((check.dynamicColor || check.astroLayoutDigest) &&
                !externalWidthAllowed(context, check.property))
            )
              throw changedDuringReview();
          }
          const selection = {
            source,
            owners: componentOwners,
            sharedInstances: findLayers(snapshot.layers, source, true).length,
          };
          return group.map((check) => ({
            check,
            current: summarizeDestination(selection, context, check.property),
          }));
        }),
      );
      if (JSON.stringify(currentView()) !== reviewView) throw changedDuringReview();
      return results.flat();
    }

    const current = await readDestinations();
    const changed = current.filter(({ check, current }) => check.key !== destinationKey(current));
    if (!changed.length) return true;
    if (changed.some(({ check }) => check.dynamicColor || check.astroLayoutDigest))
      throw changedDuringReview();
    if (
      !(await confirmAction({
        question: translate(
          'The current writeback destination differs from the reviewed diff. Apply the diff to its reviewed destination?',
        ),
        action: translate('Apply reviewed diff'),
        detail: changed
          .map(({ check, current }) =>
            translate(
              '{0}\nReviewed: {1}\nCurrent: {2}',
              camelToKebab(check.property),
              formatDestinationSummary(check.description, translate),
              formatDestinationSummary(current, translate),
            ),
          )
          .join('\n\n'),
      }))
    )
      return false;

    const latest = await readDestinations();
    if (
      latest.some(
        ({ current: next }, i) => destinationKey(next) !== destinationKey(current[i].current),
      )
    )
      throw changedDuringReview();
    return true;
  }

  async function structureStyleTarget(ref: ElementEditRef, instanceId: string) {
    const [sources, preview] = await Promise.all([
      inspectStyleSources(ref),
      styleRules(instanceId),
    ]);
    if (sources.tailwind.available) return { kind: 'tailwind' } as const;
    const pages = preview.stylesheets?.filter((file) => nextPageEntry(file)) ?? [];
    if (pages.length) {
      if (sources.stylesheets.length > 1 || (!sources.stylesheets.length && pages.length !== 1))
        throw new Error(
          'Cannot identify one Next.js page stylesheet. Import CSS in the component.',
        );
      if (!sources.stylesheets.length) return { kind: 'next-page', bundle: pages[0] } as const;
    }
    const matchedRules = authoredCssRules(preview.rules, sources, frame?.clientWidth ?? 0).map(
      ({ rule }) => rule,
    );
    const rule = resolveNewRule({
      preferred: 'auto',
      width: frame?.clientWidth ?? 0,
      sources: { ...sources, staticClasses: [] },
      rules: [],
      matchedRules,
      stylesheets: preview.stylesheets,
      inlineHas: () => false,
      cssHas: () => false,
    });
    if (!rule) throw new Error('Import a stylesheet to insert layers here.');
    return { kind: 'stylesheet', file: rule.file } as const;
  }

  function ruleInsertion(context: DestinationContext, source: InspectorSource, rule: NewRule) {
    const media = rule.media?.replace(/^@media\s*/i, '').replace(/\s+/g, '');
    const base = baseSelector(rule.selector);
    const baseOffset =
      base !== rule.selector &&
      context.rules.find(
        (candidate) =>
          canonical(candidate.rule.file) === canonical(rule.file) &&
          candidate.rule.selector === base &&
          candidate.rule.media === null,
      )?.source.ruleOffset;
    const offsets = source.insertionOffsets;
    const offset = media
      ? (offsets?.media.find((entry) => entry.condition.replace(/\s+/g, '') === media)?.offset ??
        (offsets && Number.MAX_SAFE_INTEGER))
      : typeof baseOffset === 'number'
        ? baseOffset + 1
        : offsets?.base;
    return { file: rule.file, offset };
  }

  async function stylesheetSource(file: string) {
    const { styles } = await readInspector('server', { type: 'inspect-stylesheet', file });
    if (!styles) throw new Error('Tenaoshi could not read this stylesheet.');
    aliases.set(normalize(file), normalize(styles.file));
    return styles;
  }

  function cssEdit(
    source: InspectorSource,
    selector: string,
    media: string | null,
    property: string,
    value: string | null,
    options?: {
      dynamicColor?: ElementEditRef;
      astroSlot?: ElementEditRef & { layoutDigest: string };
      createBase?: boolean;
      createScoped?: boolean;
      moveToEnd?: boolean;
      important?: boolean;
      baseOf?: { selector: string; media: string | null };
    },
  ): StagedEdit {
    return {
      file: source.file,
      expectedDigest: source.digest,
      line: 1,
      column: 1,
      change: {
        type: 'css-rule',
        value: {
          selector,
          media,
          property,
          value,
          ...options,
          ...(source.componentStyle && { componentStyle: source.componentStyle }),
        },
      },
    };
  }

  function removeInline(ref: ElementEditRef, keys: string[]): StagedEdit {
    return { ...ref, change: { type: 'remove-style', value: keys, removeEmptyAttribute: true } };
  }

  async function inspectInline(ref: ElementEditRef, inlineStyle?: string) {
    const { styles } = await readInspector('server', { type: 'inspect-inline-styles', ...ref });
    if (!styles || styles.digest !== ref.expectedDigest)
      throw new Error('Tenaoshi could not read the element’s inline styles.');
    return authoredInlineDeclarations(styles.declarations, inlineStyle);
  }

  async function destinationEdits(
    ref: ElementEditRef,
    context: DestinationContext,
    styles: Styles,
    inline: Awaited<ReturnType<typeof inspectInline>>,
    target?: Selection,
    created?: Map<string, NewRule>,
    restoreFlow = false,
  ): Promise<StagedEdit[]> {
    const properties = Object.keys(styles);
    if (!properties.length) return [];
    validateStyles(styles);
    if (context.sources && ref.expectedDigest !== context.sources.digest) {
      throw new Error('The style sources changed. Wait for Properties to refresh.');
    }
    const routing =
      restoreFlow && context.sources
        ? { ...context, sources: { ...context.sources, stylex: [] } }
        : context;
    const axis = styles.width != null ? 'width' : styles.height != null ? 'height' : undefined;
    let destination = resolveStyleDestination(routing, axis ?? properties[0]);
    if (!destination) throw new Error(unresolvedDestination(context, axis ?? properties[0]));
    if (
      snapshot.stagedMode &&
      target &&
      target.sharedInstances !== 1 &&
      (destination.kind !== 'tailwind' || !context.sources?.editScopes)
    ) {
      throw new Error('Use Instant to edit layers that share this source.');
    }
    const moving = inline.length ? overlappingInlineDeclarations(inline, properties) : [];
    const original = destination;
    const requiresDedicated = moving.length > 0 || restoreFlow;
    if (
      requiresDedicated &&
      target &&
      original.kind === 'tailwind' &&
      context.sources?.editScopes
    ) {
      const { selected, reason } = componentScope(
        tailwindScopeOptions(context.sources),
        context.tailwindScope,
      );
      if (!selected) throw new Error(reason);
      if (selected.usage || selected.variant || selected.cvaTarget)
        throw new Error(
          'Moving inline styles would also change the shared definition. Choose Definition first.',
        );
    }
    if (requiresDedicated) {
      destination = dedicatedInlineDestination(context, destination);
      if (!destination) throw new Error('Choose an authored stylesheet for this layer’s styles.');
    }
    const declarations = new Map<string, string>();
    for (const property of properties) {
      const route =
        destination.kind === 'css' ? resolveStyleDestination(routing, property) : undefined;
      const matched =
        route?.kind === 'css' &&
        destination.kind === 'css' &&
        route.destination === destination.destination
          ? route
          : destination;
      const reason = destinationReadOnly(matched, property, context.state);
      if (matched.kind === 'css' && matched.declaration && matched === route) {
        declarations.set(property, matched.declaration);
      }
      if (reason) throw new Error(reason);
    }
    const edited = new Set(properties.map(camelToKebab));
    const scoped =
      destination.kind === 'tailwind'
        ? !!(destination.breakpoint || destination.state)
        : destination.kind === 'stylex'
          ? !!(destination.condition.media || destination.condition.pseudo)
          : destination.kind === 'css'
            ? !!destination.destination.rule.media ||
              baseSelector(destination.destination.rule.selector) !==
                destination.destination.rule.selector
            : !!destination.media || baseSelector(destination.selector) !== destination.selector;
    const preserve = scoped ? moving : moving.filter((item) => !edited.has(item.property));
    for (const { property, value } of preserve) {
      if (!value || property === 'all' || /\b(?:url|(?:-webkit-)?image-set)\s*\(/i.test(value)) {
        throw new Error(`${property} cannot be moved safely. Remove or move it in source first.`);
      }
    }
    const preservedValues =
      preserve.length && (destination.kind === 'tailwind' || destination.kind === 'stylex')
        ? expandedInlineValues(
            preserve,
            new Set(
              scoped
                ? []
                : properties.flatMap((property) =>
                    declarationProperties(
                      camelToKebab(property),
                      styles[property as StyleProperty]!,
                    ).flatMap(equivalentProperties),
                  ),
            ),
          )
        : preserve.map(({ property, value }) => [property, value] as const);
    const baseValues = Object.fromEntries(
      preservedValues.map(([property, value]) => [kebabToCamel(property), value]),
    );
    const values: Record<string, string> = scoped ? styles : { ...baseValues, ...styles };
    const edits: StagedEdit[] = moving.length
      ? [
          removeInline(
            ref,
            moving.map((item) => item.key),
          ),
        ]
      : [];

    if (requiresDedicated && (destination.kind === 'tailwind' || destination.kind === 'stylex')) {
      assertMigrationCascade(context, destination, Object.keys(values));
      if (scoped && preserve.length) {
        assertMigrationCascade(
          context,
          destination.kind === 'tailwind'
            ? { kind: 'tailwind' }
            : { ...destination, condition: {} },
          Object.keys(baseValues),
          { baseScope: true },
        );
      }
    }
    if (destination.kind === 'tailwind') {
      const tailwind = target
        ? tailwindTarget(target, context.sources, context.tailwindScope)
        : { ref, variant: undefined, cvaTarget: undefined };
      const write = (
        value: Record<string, string>,
        breakpoint?: string,
        pseudoState?: StyleState,
      ) =>
        edits.push({
          ...tailwind.ref,
          change: {
            type: 'style',
            value,
            authoringRepresentation: 'tailwind',
            breakpoint,
            pseudoState,
            variant: tailwind.variant,
            cvaTarget: tailwind.cvaTarget,
          },
        });
      if (scoped && preserve.length) write(baseValues);
      write(values, destination.breakpoint, destination.state);
    } else if (destination.kind === 'stylex') {
      const { variable, key } = destination.source;
      if (scoped && preserve.length)
        edits.push({
          ...ref,
          change: { type: 'stylex', variable, key, styles: baseValues, condition: {} },
        });
      edits.push({
        ...ref,
        change: { type: 'stylex', variable, key, styles: values, condition: destination.condition },
      });
    } else {
      if (requiresDedicated && destination.kind === 'css') {
        // Updating the important declaration itself preserves its existing priority.
        assertMigrationCascade(context, destination, Object.keys(values), {
          replaceImportant: !restoreFlow,
        });
      }
      const source =
        destination.kind === 'css'
          ? destination.destination.source
          : await stylesheetSource(destination.file);
      if (destination.kind === 'new-rule') {
        destination = reservedNewRule(ref, destination, source.file, created, source.classNames);
        if (requiresDedicated)
          assertMigrationCascade(
            context,
            destination,
            Object.keys(values),
            ruleInsertion(context, source, destination),
          );
      }
      let createBase = destination.kind === 'new-rule';
      if (destination.kind === 'new-rule' && created) {
        const key = (rule: NewRule) =>
          JSON.stringify([source.file, rule.selector, rule.media ?? null]);
        createBase = !created.has(key(destination));
        created.set(key(destination), destination);
      }
      const rule =
        destination.kind === 'css'
          ? destination.destination.rule
          : { selector: destination.selector, media: destination.media ?? null };
      if (destination.kind === 'new-rule') {
        const attachment = { ...ref, ...(snapshot.stagedMode && { newRuleFile: source.file }) };
        if (destination.module)
          edits.push({
            ...attachment,
            change: { type: 'append-module-class', value: destination.module },
          });
        else if (destination.className)
          edits.push({
            ...attachment,
            change: { type: 'append-class', value: destination.className },
          });
      }
      const write = (
        targetSource: InspectorSource,
        selector: string,
        media: string | null,
        declarations: Record<string, string>,
        create: boolean,
        baseOf?: { selector: string; media: string | null },
        priorities?: string[],
        propertyNames?: ReadonlyMap<string, string>,
      ) => {
        const promoted = priorities && new Set(priorities);
        const existing = requiresDedicated ? new Set(targetSource.important) : undefined;
        for (const [index, [property, value]] of Object.entries(declarations).entries()) {
          const name = propertyNames?.get(property) ?? camelToKebab(property);
          edits.push(
            cssEdit(targetSource, selector, media, name, value, {
              ...(context.sources?.capabilities?.dynamicColor && { dynamicColor: ref }),
              ...(context.sources?.capabilities?.astroSlot && {
                astroSlot: {
                  ...ref,
                  layoutDigest: context.sources.capabilities.astroSlot.layoutDigest,
                },
              }),
              ...(create &&
                index === 0 &&
                (media !== null
                  ? { createScoped: true }
                  : { createBase: true, ...(baseOf && { baseOf }) })),
              ...(promoted?.has(name)
                ? { important: true }
                : existing && !existing.has(name) && { moveToEnd: true }),
            }),
          );
        }
      };
      if (scoped && preserve.length) {
        const selector = baseSelector(rule.selector);
        let base = context.rules.find(
          (candidate) =>
            candidate.rule.selector === selector &&
            candidate.rule.media === null &&
            canonical(candidate.source.file) === canonical(source.file),
        )?.source;
        if (!base && !(destination !== original && destination.kind === 'new-rule')) {
          try {
            base = (await readCssRule({ file: source.file, selector, media: null })).source;
          } catch (error) {
            if (!hasErrorCode(error, 'GENERATED_RULE')) throw error;
          }
        }
        if (base && base.digest !== source.digest)
          throw new Error('The stylesheet changed before saving. Try again.');
        for (const property of Object.keys(baseValues)) {
          const reason = base?.readOnly?.[camelToKebab(property)];
          if (reason) throw new Error(reason);
        }
        if (requiresDedicated) {
          const baseRule = { ...rule, file: source.file, selector, media: null };
          const placement: NewRule = { kind: 'new-rule', ...baseRule };
          const css = base && context.rules.find((candidate) => candidate.source === base);
          assertMigrationCascade(
            context,
            css ? { kind: 'css', destination: css } : placement,
            Object.keys(baseValues),
            {
              baseScope: true,
              ...(base
                ? { file: source.file, offset: base.ruleOffset }
                : ruleInsertion(context, source, placement)),
            },
          );
        }
        write(
          base ?? { ...source, important: [] },
          selector,
          null,
          baseValues,
          !base,
          destination.kind === 'css' && !/^\.[a-z_][\w-]*$/i.test(selector)
            ? { selector: rule.selector, media: rule.media }
            : undefined,
        );
      }
      const priorities =
        destination !== original && original.kind === 'css'
          ? original.destination.source.important
          : undefined;
      write(
        source,
        rule.selector,
        rule.media,
        values,
        createBase,
        undefined,
        priorities,
        declarations,
      );
    }
    return edits;
  }

  async function saveStyleEdits(edits: StagedEdit[], applied: Applied = () => {}) {
    if (!edits.length) return;
    if (snapshot.stagedMode) staged.stageMany(edits.map((edit) => ({ edit })));
    else await submit({ type: 'batch-edit', edits }, applied);
  }

  function sharedOverrideWidths(media: string, width: number) {
    const matches = matchingWidths(config.viewport.width, workspace.sizes ?? [], (size) =>
      matchesStyleWidth(media, size),
    );
    if (!matches.some((item) => item.size === width))
      matches.push({ label: 'Custom', size: width });
    return matches.length > 1
      ? matches.map(({ label, size }) => label + ' (' + size + 'px)').join(', ')
      : '';
  }

  async function removeResponsiveOverride(
    target: Selection,
    context: DestinationContext,
    property: StyleProperty,
  ) {
    const guideRevision = staged.guideRevision();
    const ref = selectedEdit(target);
    const destination = resolveStyleDestination(context, property);
    if (context.sources && context.sources.digest !== ref.expectedDigest)
      throw new Error('The style sources changed. Wait for Properties to refresh.');
    if (
      destination?.kind !== 'css' ||
      context.state ||
      destinationReadOnly(destination, property) ||
      (snapshot.stagedMode && target.sharedInstances !== 1)
    )
      throw new Error('Choose an editable responsive rule.');
    const { rule, source } = destination.destination;
    const key = camelToKebab(property);
    if (!rule.media || !rule.matchesViewport || source.declarations[key] == null)
      throw new Error('No override at this width.');
    const shared = sharedOverrideWidths(rule.media, context.width);
    if (
      shared &&
      !(await confirmAction({
        question: translate(
          'Remove {0} from {1} in {2}? This changes the shared rule for all matching widths, including {3}.',
          key,
          rule.selector,
          rule.media,
          shared,
        ),
        action: translate('Remove'),
      }))
    )
      return;
    staged.checkGuideRevision(guideRevision);
    await saveStyleEdits([cssEdit(source, rule.selector, rule.media, key, null)]);
  }

  async function writeDestinationStyles(
    target: Selection,
    context: DestinationContext,
    styles: Styles,
    visibleScopeStillCurrent?: () => boolean,
  ) {
    const guideRevision = staged.guideRevision();
    const choice = snapshot.componentScopeChoice;
    const ref = selectedEdit(target);
    const shown = context;
    const properties = Object.keys(styles);
    const widthAtReview = frame?.clientWidth || context.width;
    const heightAtReview = frame?.clientHeight;
    const styleRulesAtReview = snapshot.styleRulesRevision;
    const previewStylesAtReview = snapshot.previewStylesRevision;
    async function readCurrentDestination(): Promise<DestinationContext> {
      const latest = await readAutoStyleContext(
        ref,
        target.instanceId,
        widthAtReview,
        readStyleSources(target),
      );
      return {
        ...latest,
        preferred: shown.preferred,
        state: shown.state,
        tailwindScope: shown.tailwindScope,
        inlineHas: shown.inlineHas,
        inlineImportant: shown.inlineImportant,
        tailwindValues: shown.tailwindValues,
        stylexValues: shown.stylexValues,
      };
    }
    const readRoutes = (current: DestinationContext, traceCssProperties?: ReadonlySet<string>) =>
      mixedStyleRoutes(
        current,
        target.styles,
        async (traceNames) =>
          (
            await readInspector('preview', {
              type: 'tenaoshi:inspector-rules',
              instanceId: target.instanceId,
              traceNames,
              traceState: current.state,
            })
          ).trace,
        traceCssProperties ? [...traceCssProperties] : properties,
        traceCssProperties,
      );
    if (visibleScopeStillCurrent) context = await readCurrentDestination();
    const restriction = context.sources?.capabilities?.blocked.style;
    const dynamicColor = context.sources?.capabilities?.dynamicColor;
    const astroLayoutDigest = context.sources?.capabilities?.astroSlot?.layoutDigest;
    if (
      astroLayoutDigest !== shown.sources?.capabilities?.astroSlot?.layoutDigest ||
      (astroLayoutDigest && target.sharedInstances !== 1)
    )
      throw changedDuringReview();
    if (restriction && !(properties.length === 1 && externalWidthAllowed(context, properties[0])))
      throw new Error(translate(restriction));
    const inline =
      !dynamicColor && (target.inlineStyle !== undefined || properties.some(context.inlineHas))
        ? await inspectInline(ref, target.inlineStyle)
        : [];
    if (context.preferred === 'auto' && context.matchedRules) {
      const mixedRoutes = await readRoutes(context);
      for (const property of properties) {
        if (
          context.mixedRoutes &&
          !sameMixedStyleRoute(context.mixedRoutes.get(property), mixedRoutes.get(property))
        )
          throw new Error(mixedStyleReason);
      }
      context = { ...context, mixedRoutes };
      const primary = resolveStyleDestination(
        context,
        styles.width != null ? 'width' : styles.height != null ? 'height' : properties[0],
      );
      for (const property of mixedRoutes.keys()) {
        const route = resolveStyleDestination(context, property);
        if (!route) throw new Error(mixedStyleReason);
        if (
          property !== 'width' &&
          property !== 'height' &&
          (route.kind !== primary?.kind ||
            (route.kind === 'css' &&
              primary.kind === 'css' &&
              route.destination !== primary.destination))
        )
          throw new Error(mixedStyleReason);
      }
    }
    if (
      dynamicColor &&
      (!externalWidthAllowed(context, properties[0]) ||
        Array.from(inlineDeclarations(target.inlineStyle) ?? []).some((name) => name !== 'color'))
    )
      throw new Error(translate(restriction!));
    if (visibleScopeStillCurrent) {
      const changed = properties.flatMap((property) => {
        const previous = summarizeDestination(target, shown, property);
        const next = summarizeDestination(target, context, property);
        if (destinationKey(previous) === destinationKey(next)) return [];
        if (astroLayoutDigest || dynamicColor || shown.sources?.capabilities?.dynamicColor)
          throw new Error(
            translate(
              'The writeback destination changed during review. Review it again before saving.',
            ),
          );
        if (!next)
          throw new Error(
            translate(
              'The current writeback destination is unavailable. Your input is still available.',
            ),
          );
        return [
          translate(
            '{0}\nShown: {1}\nCurrent: {2}',
            camelToKebab(property),
            formatDestinationSummary(previous, translate),
            formatDestinationSummary(next, translate),
          ),
        ];
      });
      if (
        changed.length &&
        !(await confirmAction({
          question: translate(
            'The writeback destination changed. Save to the current destination?',
          ),
          action: translate('Save to current destination'),
          detail: changed.join('\n\n'),
        }))
      )
        throw new Error(translate('Save canceled. Your input is still available.'));
      if (changed.length) {
        // CSSOM changes during confirmation need not bump the editor's revision counters.
        const current = await readCurrentDestination();
        if (current.preferred === 'auto' && current.matchedRules)
          current.mixedRoutes = await readRoutes(current);
        for (const property of properties) {
          if (
            destinationKey(summarizeDestination(target, current, property)) !==
            destinationKey(summarizeDestination(target, context, property))
          )
            throw new Error(
              translate(
                'The writeback destination changed during review. Review it again before saving.',
              ),
            );
        }
      }
    }
    const edits: StagedEdit[] = [];
    const width = styles.width != null && resolveStyleDestination(context, 'width');
    const height = styles.height != null && resolveStyleDestination(context, 'height');
    if (
      width &&
      height &&
      (width.kind === 'css' || height.kind === 'css') &&
      (width.kind !== 'css' || height.kind !== 'css' || width.destination !== height.destination)
    ) {
      // Route each dimension as an individual Properties edit. Keep flex sizing
      // with its main axis and submit both groups in one history transaction.
      const { width: w, height: h, display, ...flex } = styles;
      const vertical = target.sizing.mainAxis === 'height';
      const horizontalStyles = { width: w, ...(display && { display }), ...(!vertical && flex) };
      const verticalStyles = { height: h, ...(vertical && flex) };
      for (const group of [horizontalStyles, verticalStyles]) {
        edits.push(...(await destinationEdits(ref, context, group, inline, target)));
      }
    } else {
      edits.push(...(await destinationEdits(ref, context, styles, inline, target)));
    }
    const cssProperties = new Set(
      snapshot.stagedMode && context.preferred === 'auto'
        ? properties.filter(
            (property) =>
              !context.mixedRoutes?.has(property) &&
              !context.inlineHas(property) &&
              resolveStyleDestination(context, property)?.kind === 'css',
          )
        : [],
    );
    const liveRoutes = cssProperties.size ? await readRoutes(context, cssProperties) : undefined;
    if (JSON.stringify(selectedEdit(target)) !== JSON.stringify(ref))
      throw new Error('The selected source changed before saving. Try again.');
    if (choice !== snapshot.componentScopeChoice)
      throw new Error('The component scope changed before saving. Try again.');
    if (
      visibleScopeStillCurrent &&
      (!visibleScopeStillCurrent() ||
        widthAtReview !== (frame?.clientWidth || context.width) ||
        heightAtReview !== frame?.clientHeight ||
        styleRulesAtReview !== snapshot.styleRulesRevision ||
        previewStylesAtReview !== snapshot.previewStylesRevision)
    )
      throw new Error(
        translate(
          'The writeback destination changed during review. Review it again before saving.',
        ),
      );
    staged.checkGuideRevision(guideRevision);
    if (!snapshot.stagedMode) {
      await saveStyleEdits(edits);
      return;
    }
    const checks = properties.flatMap((property): StagedDestinationCheck[] => {
      const summary = summarizeDestination(target, context, property);
      if (!summary) return [];
      const { target: _, ...description } = summary;
      return [
        {
          target: {
            source: target.previewSource,
            instanceId: target.instanceId,
            documentId: snapshot.previewDocumentId,
            unique: target.sharedInstances === 1,
          },
          preferred: context.preferred,
          width: context.width,
          height: heightAtReview,
          state: context.state,
          tailwindScope: context.tailwindScope,
          property,
          inline: context.inlineHas(property),
          ...(dynamicColor && { dynamicColor: ref.expectedDigest }),
          ...(astroLayoutDigest && { astroLayoutDigest }),
          liveRoute: liveRoutes?.get(property),
          key: destinationKey(summary),
          description,
        },
      ];
    });
    staged.stageMany(
      edits.map((edit) => ({
        edit,
        destinations: checks.filter(({ property, description }) => {
          const { change } = edit;
          if (change.type === 'css-rule')
            return change.value.property === (description.declaration ?? camelToKebab(property));
          if (change.type === 'style') return Object.hasOwn(change.value, property);
          if (change.type === 'stylex') return Object.hasOwn(change.styles, property);
          return false;
        }),
      })),
    );
  }

  async function writeAutoStyles(target: Selection, styles: Styles) {
    const guideRevision = staged.guideRevision();
    const ref = selectedEdit(target);
    const choice = snapshot.componentScopeChoice;
    const context = await readAutoStyleContext(
      ref,
      target.instanceId,
      frame?.clientWidth ?? 0,
      readStyleSources(target),
    );
    if (JSON.stringify(selectedEdit(target)) !== JSON.stringify(ref))
      throw new Error('The selected source changed before saving. Try again.');
    if (choice !== snapshot.componentScopeChoice)
      throw new Error('The component scope changed before saving. Try again.');
    staged.checkGuideRevision(guideRevision);
    return writeDestinationStyles(target, { ...context, tailwindScope: choice?.value }, styles);
  }

  function reservedNewRule(
    ref: Pick<StagedEdit, 'file' | 'line' | 'column'>,
    rule: NewRule,
    file: string,
    created?: Map<string, NewRule>,
    stylesheetNames: string[] = [],
  ): NewRule {
    const proposed = rule.module?.key ?? rule.className;
    if (!proposed || (!snapshot.hasDraft && !created?.size && !stylesheetNames.length)) return rule;
    const { own, used } = staged.newRuleNames(ref, file, !!rule.module);
    for (const name of stylesheetNames) used.add(name);
    for (const candidate of created?.values() ?? []) {
      const name = rule.module
        ? canonical(candidate.file) === file
          ? candidate.module?.key
          : undefined
        : candidate.className;
      if (name) used.add(name);
    }
    const available = [proposed, ...(rule.alternatives ?? [])].find((name) => !used.has(name));
    let name = own ?? available;
    if (!name) {
      let n = 2;
      do {
        name = proposed + (rule.module ? '' : '-') + n++;
      } while (used.has(name));
    }
    const suffix = rule.selector.slice(proposed.length + 1);
    return {
      ...rule,
      selector: '.' + name + suffix,
      ...(rule.module ? { module: { ...rule.module, key: name } } : { className: name }),
    };
  }

  function newRuleValues(target: Selection, destination: NewRule) {
    const file = canonical(destination.file);
    const ref = sourceRef(target.source);
    const rule = ref ? reservedNewRule(ref, destination, file) : destination;
    return staged.cssValues(file, rule.selector, rule.media ?? null);
  }

  function cssHas(destination: CssDestination, property: string) {
    const values = cssValues(destination);
    const css = inlineDeclarations(
      Object.entries(values)
        .flatMap(([name, value]) => (value == null ? [] : [name + ':' + value]))
        .join(';'),
    );
    return equivalentProperties(property).some(
      (name) => values[name] != null || inlineOverrides(css, name),
    );
  }

  function cssValues(destination: CssDestination) {
    const { source, rule } = destination;
    return { ...source.declarations, ...staged.cssValues(source.file, rule.selector, rule.media) };
  }

  function migrationSource(target: Selection) {
    if (!canEditCanvasSelection(snapshot, target) || snapshot.hasDraft || snapshot.insertTool) {
      throw new Error(
        'Select one editable layer and finish any pending edits before moving styles.',
      );
    }
    return selectedEdit(target);
  }

  async function previewInlineMigration(
    target: Selection,
    inline: InspectorSource,
    destination: InlineMigrationDestination,
    keys: string[],
  ) {
    const ref = migrationSource(target);
    if (ref.expectedDigest !== inline.digest)
      throw new Error('The layer changed. Reopen Move inline styles.');
    const requestedSelector =
      destination.kind === 'existing' ? destination.rule.selector : destination.selector;
    const file = destination.kind === 'existing' ? destination.rule.file : destination.file;
    if (destination.kind === 'existing' && destination.rule.media !== null)
      throw new Error('Choose a base CSS rule.');
    if (
      destination.kind === 'new' &&
      requestedSelector &&
      !inline.staticClasses?.includes(requestedSelector.slice(1))
    ) {
      throw new Error('Choose a class that is statically authored on this layer.');
    }
    const context = await readAutoStyleContext(ref, target.instanceId, frame?.clientWidth ?? 0);
    let existingCss: CssDestination | undefined;
    let rule: NewRule | undefined;
    let selector = requestedSelector;
    let source: InspectorSource | undefined;
    if (requestedSelector) {
      const original =
        destination.kind === 'existing'
          ? { kind: 'css' as const, destination: await readCssRule(destination.rule) }
          : { kind: 'new-rule' as const, file, selector: requestedSelector };
      const planned = dedicatedInlineDestination(
        {
          ...context,
          preferred: newRuleKey(file),
        },
        original,
      );
      if (!planned)
        throw new Error('Choose an authored stylesheet for this layer’s inline styles.');
      if (planned.kind === 'new-rule') rule = planned;
      if (planned.kind === 'css') {
        existingCss = planned.destination;
        source = existingCss.source;
      }
    } else {
      const className = `tenaoshi-layer-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
      rule = { kind: 'new-rule', file, selector: '.' + className, className };
    }
    if (rule) {
      source = await stylesheetSource(rule.file);
      rule = reservedNewRule(ref, rule, source.file, undefined, source.classNames);
      selector = rule.selector;
    }
    if (!source || !selector) throw new Error('Choose an authored stylesheet rule.');

    // The migration dialog explicitly targets Base. Responsive rules retain their overrides.
    if (existingCss)
      assertMigrationCascade(context, { kind: 'css', destination: existingCss }, keys, {
        baseScope: true,
      });
    if (rule)
      assertMigrationCascade(context, rule, keys, {
        ...ruleInsertion(context, source, rule),
        baseScope: true,
      });

    const maxDeclarations = MAX_STAGED_OPERATIONS - (rule?.className || rule?.module ? 2 : 1);
    const chosen = new Set(keys);
    if (
      !chosen.size ||
      chosen.size > maxDeclarations ||
      keys.some((key) => !Object.hasOwn(inline.declarations, key))
    ) {
      throw new Error(`Choose 1–${maxDeclarations} current inline declarations.`);
    }
    const declarations = authoredInlineDeclarations(inline.declarations, target.inlineStyle);
    const remaining = new Set(
      declarations.filter((item) => !chosen.has(item.key)).flatMap((item) => item.affected),
    );
    const { declarations: baseDeclarations, important: priorities } = source;
    const important = new Set(
      (priorities ?? []).flatMap((property) =>
        declarationProperties(property, baseDeclarations[property]),
      ),
    );
    const edits: StagedEdit[] = declarations
      .filter((item) => chosen.has(item.key))
      .map(({ property, value, affected }, index) => {
        if (
          !/^(?:-[a-z]+-)?[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(property) ||
          !value ||
          property === 'all' ||
          /\b(?:url|(?:-webkit-)?image-set)\s*\(/i.test(value)
        ) {
          throw new Error(
            `${property} cannot be moved safely. Deselect it to move the other styles.`,
          );
        }
        if (remaining.has('all') || affected.some((name) => remaining.has(name))) {
          throw new Error(`Select any overlapping inline declarations together with ${property}.`);
        }
        if (important.has('all') || affected.some((name) => important.has(name))) {
          throw new Error(`An important declaration in the base rule overrides ${property}.`);
        }
        return cssEdit(source, selector, null, property, value, {
          moveToEnd: true,
          ...(rule && index === 0 && { createBase: true }),
        });
      });
    migrationSource(target);
    if (rule?.module)
      edits.push({ ...ref, change: { type: 'append-module-class', value: rule.module } });
    else if (rule?.className)
      edits.push({ ...ref, change: { type: 'append-class', value: rule.className } });
    edits.push(removeInline(ref, [...chosen]));
    const preview = await previewBatch(edits);
    if (!preview.success) throw new Error(preview.error.replace(/^[A-Z_]+: /, ''));
    return { edits, files: preview.files };
  }

  async function applyInlineMigration(target: Selection, edits: StagedEdit[]) {
    migrationSource(target);
    await submit({ type: 'batch-edit', edits }, () => {});
  }

  function resetInlineStyle(target: Selection, property: StyleProperty) {
    return editProperties(
      target,
      { type: 'remove-style', value: [property], removeEmptyAttribute: true },
      () => {
        if (snapshot.selection?.instanceId === target.instanceId) {
          sendToPreview({
            type: 'tenaoshi:refresh-inspector-selection',
            instanceId: target.instanceId,
          });
        }
      },
    );
  }

  function batchReason(ids: string[]) {
    if (ids.some((id) => snapshot.protection.blocked.has(id)))
      return 'Unlock the selected layers first.';
    if (ids.some((id) => snapshot.protection.invisible.has(id))) return 'Show hidden layers first.';
    const paths = ids.map((id) => layerPath(snapshot.layers, id));
    if (
      paths.some(
        (path) =>
          !path || findLayers(snapshot.layers, liveSource(path.at(-1)!.id), true).length !== 1,
      )
    )
      return 'Repeated or unstamped layers need separate editable sources.';
    const parent = paths[0]?.at(-2);
    // Top-level layers share the preview root. The bridge and JSX writer
    // verify the actual DOM and source parents before applying edits.
    if (paths.some((path) => path?.at(-2) !== parent))
      return 'Select layers under the same parent.';
    if (ids.length > MAX_STAGED_OPERATIONS) return 'Select fewer layers.';
  }

  async function arrangeSelected(ids: string[], axis: 'x' | 'y', mode: Arrangement) {
    const reason = batchReason(ids);
    if (reason) throw new Error(reason);
    if (!canInsert(snapshot) || snapshot.stagedMode)
      throw new Error('Use Instant mode and finish pending edits first.');
    const { boxes } = await readInspector('preview', { type: 'tenaoshi:measure-layers', ids });
    if (!boxes || boxes.length !== ids.length || boxes.some((box, i) => box.id !== ids[i]))
      throw new Error('Select visible block siblings without a scaled or transformed parent.');
    const offsets = arrangement(boxes, axis, mode);
    if (offsets.size) await writeSelectedStyles(ids, {}, offsets);
  }

  async function writeSelectedStyles(
    ids: string[],
    styles: Partial<Record<StyleProperty, string>>,
    offsets?: Map<string, string>,
  ) {
    const guideRevision = staged.guideRevision();
    requireUnlocked(ids);
    validateStyles(styles);
    if (ids.length < 2 || ids.length > MAX_STAGED_OPERATIONS) {
      throw new Error(`Select 2–${MAX_STAGED_OPERATIONS} editable layers.`);
    }
    const entries = ids.map((id) => {
      const layer = layerPath(snapshot.layers, id)?.at(-1);
      const ref = layer && sourceRef(liveSource(layer.id));
      if (!layer || !ref || findLayers(snapshot.layers, liveSource(layer.id), true).length !== 1) {
        throw new Error('Each selected layer needs its own editable source.');
      }
      return { layer, ref };
    });
    const files = [...new Set(entries.map(({ ref }) => ref.file))];
    if (files.length > MAX_STAGED_FILES)
      throw new Error(`Select layers in up to ${MAX_STAGED_FILES} files.`);
    function canSaveSelection() {
      if (
        snapshot.saving ||
        snapshot.interacting ||
        snapshot.connection !== 'ready' ||
        ids.length !== snapshot.selectedIds.length
      )
        return false;
      const selected = new Set(snapshot.selectedIds);
      return ids.every((id) => selected.has(id));
    }
    await Promise.all(files.map(layerRevision));
    if (!canSaveSelection()) {
      throw new Error('The selection changed before Tenaoshi could save. Try again.');
    }
    const created = new Map<string, NewRule>();
    const changes = await Promise.all(
      entries.map(async ({ layer, ref }) => {
        const expectedDigest = digests.get(ref.file);
        if (!expectedDigest)
          throw new Error('The selected source changed before saving. Try again.');
        const source = { ...ref, expectedDigest };
        // Keep fixed anchors in the revision checks without requiring writable styles.
        if (offsets && !offsets.has(layer.instanceId)) return { layer, ref: source };
        const inlineStyle = snapshot.selectedStyles[layer.instanceId]?.inlineStyle;
        try {
          const [context, inline] = await Promise.all([
            readAutoStyleContext(source, layer.instanceId, frame?.clientWidth ?? 0),
            inspectInline(source, inlineStyle),
          ]);
          return { layer, ref: source, context, inline };
        } catch (error) {
          throw new Error(
            `Cannot edit ${layer.name}. ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }),
    );
    const edits: StagedEdit[] = [];
    for (const { layer, ref, context, inline } of changes) {
      try {
        const translate = offsets?.get(layer.instanceId);
        if (!context) continue;
        edits.push(
          ...(await destinationEdits(
            ref,
            context,
            translate ? { translate } : styles,
            inline,
            undefined,
            created,
            !!offsets,
          )),
        );
      } catch (error) {
        throw new Error(
          `Cannot edit ${layer.name}. ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (
      !canSaveSelection() ||
      changes.some(({ layer, ref }) => {
        const live = layerPath(snapshot.layers, layer.instanceId)?.at(-1);
        const current = live && sourceRef(liveSource(live.id));
        return (
          !current ||
          current.file !== ref.file ||
          current.line !== ref.line ||
          current.column !== ref.column ||
          current.hash !== ref.hash ||
          digests.get(ref.file) !== ref.expectedDigest
        );
      })
    ) {
      throw new Error('The selection changed before Tenaoshi could save. Try again.');
    }
    requireUnlocked(ids);
    if (offsets && (batchReason(ids) || !canInsert(snapshot) || snapshot.stagedMode))
      throw new Error('The selection changed. Try again.');
    staged.checkGuideRevision(guideRevision);
    await saveStyleEdits(edits, () => {
      const selectedStyles = { ...snapshot.selectedStyles };
      for (const id of ids) selectedStyles[id] = { ...selectedStyles[id], ...styles };
      update({ selectedStyles });
    });
  }

  function batchStyle(instanceId: string, property: StyleProperty) {
    const layer = layerPath(snapshot.layers, instanceId)?.at(-1);
    const ref = layer && sourceRef(liveSource(layer.id));
    return (
      (ref ? staged.inlineValues(ref)[property] : undefined) ??
      snapshot.selectedStyles[instanceId]?.[property]
    );
  }

  function reportActionError(actionError: string | null) {
    update({ actionError });
  }

  function setCanvasStylePreview(
    target: Selection,
    styles?: Partial<Record<StyleProperty, string>>,
    rules?: {
      file: string;
      selector: string;
      media: string | null;
      styles: Record<string, string>;
      targetOnly?: true;
      blockedBy?: { media: string; className?: string }[];
      stylexValues?: Record<string, string | number>;
    }[],
  ) {
    const identity = {
      sourceId: target.previewSource,
      instanceId: target.instanceId,
      channel: 'canvas',
    };
    if (styles && !canEditCanvasSelection(snapshot, target)) return;
    const message = styles
      ? { type: 'tenaoshi:preview-style', ...identity, styles }
      : { type: 'tenaoshi:clear-preview', ...identity };
    sendToPreview(message);
    if (!rules?.length)
      sendToComparisonBoards({ type: 'tenaoshi:clear-preview', channel: 'canvas' }, true);
    else if (target.sharedInstances === 1) sendToComparisonBoards({ ...message, rules });
  }

  async function writeText(
    target: Selection,
    value: string,
    originalText?: string,
    wholeLiteral = false,
  ) {
    const restrictions = snapshot.sourceCapabilities;
    if (!wholeLiteral && restrictions?.mixedText)
      throw new Error(translate('Edit the fixed text in Properties.'));
    const astroLayoutDigest = restrictions?.astroSlot?.layoutDigest;
    const edge = restrictions?.literalEdge;
    if (
      edge &&
      (target.sharedInstances !== 1 ||
        !matchesLiteralEdge(target.text, edge, restrictions.literalText ?? ''))
    )
      throw new Error(translate('The rendered text changed. Select the layer again.'));
    const childDigest = restrictions?.childDigest;
    if (childDigest && (!snapshot.stagedMode || target.text !== restrictions?.literalText))
      throw new Error(translate('Use Staged mode and reselect the slot text.'));
    if ((childDigest || astroLayoutDigest) && target.sharedInstances !== 1)
      throw new Error('Select a layer with its own source to stage edits.');
    const row = restrictions?.row;
    if (
      wholeLiteral &&
      row &&
      snapshot.stagedMode &&
      row.key === target.rowKey &&
      row.text === target.text &&
      !snapshot.hasDraft
    ) {
      staged.stageMany([
        { edit: { ...selectedEdit(target), change: { type: 'text', value, row } } },
      ]);
      return;
    }
    if (restrictions?.blocked.text && (wholeLiteral || restrictions.scope === 'shared'))
      throw new Error(translate(restrictions.blocked.text));
    const mirror =
      !snapshot.stagedMode &&
      canEditCanvasSelection(snapshot, target) &&
      !restrictions?.mixedText &&
      (restrictions?.literalText === undefined || restrictions.literalText === target.text);
    if (mirror)
      sendToComparisonBoards({
        type: 'tenaoshi:optimistic-text',
        channel: 'instant',
        source: target.previewSource,
        value,
      });
    let saved = false;
    try {
      await editProperties(
        target,
        {
          type: 'text',
          value,
          wholeLiteral,
          ...(edge && { renderedText: target.text }),
          ...(childDigest && { childDigest }),
          ...(astroLayoutDigest && { astroLayoutDigest }),
        },
        () => {
          const selection = snapshot.selection;
          if (selection?.instanceId === target.instanceId)
            update({ selection: { ...selection, text: value } });
        },
        originalText,
      );
      saved = true;
    } finally {
      if (mirror)
        sendToComparisonBoards(
          { type: 'tenaoshi:clear-text-preview', channel: 'instant', keep: saved },
          true,
        );
    }
  }

  async function checkInlineText(
    target: Selection,
    request: { requestId: number; documentId: string; epoch: number; text: string },
  ) {
    const current = () =>
      request.epoch === inlineEditEpoch &&
      request.documentId === snapshot.previewDocumentId &&
      snapshot.selection?.instanceId === target.instanceId &&
      snapshot.selection.source === target.source &&
      snapshot.selection.previewDigest === target.previewDigest;
    // The first click requests the tree. The double-click can arrive before its reply.
    if (!snapshot.sourceReady) {
      const ref = sourceRef(target.source);
      if (!ref || !(await layerRevision(ref.file)) || !current() || !snapshot.sourceReady) return;
    }
    const capabilities =
      snapshot.sourceCapabilities ??
      (await readStyleSources(target).catch(() => undefined))?.capabilities;
    if (!current()) return;
    const allowed =
      canEditCanvasSelection(snapshot, target) &&
      !capabilities?.blocked.text &&
      !capabilities?.mixedText &&
      capabilities?.literalText === request.text;
    sendToPreview({
      type: 'tenaoshi:checked-inline-text',
      requestId: request.requestId,
      documentId: request.documentId,
      allowed,
    });
    if (!allowed)
      reportActionError(
        translate(
          capabilities?.mixedText
            ? 'Edit the fixed text in Properties.'
            : 'Select one literal text segment.',
        ),
      );
  }

  async function saveCanvasText(edit: {
    source: string;
    instanceId: string;
    value: string;
    previousValue: string;
  }) {
    const { selection } = snapshot;
    try {
      if (
        !canEditCanvasSelection(snapshot, selection) ||
        selection.instanceId !== edit.instanceId ||
        selection.source !== liveSource(edit.source) ||
        findLayers(snapshot.layers, selection.source, true).length !== 1
      ) {
        throw new Error('Select a text layer with its own editable source.');
      }
      reportActionError(null);
      if (!snapshot.stagedMode) {
        sendToPreview({
          type: 'tenaoshi:optimistic-text',
          source: edit.source,
          instanceId: edit.instanceId,
          value: edit.value,
        });
      }
      await writeText(selection, edit.value, edit.previousValue);
    } catch (error) {
      sendToPreview({
        type: 'tenaoshi:optimistic-text',
        source: edit.source,
        instanceId: edit.instanceId,
        value: edit.previousValue,
      });
      reportActionError(
        (error instanceof Error ? error.message : 'Tenaoshi could not save the text.').replace(
          /^[A-Z_]+: /,
          '',
        ),
      );
    }
  }

  /** Switch the selected element to another HTML tag; the writer checks what it holds and where it sits. */
  async function writeTag(target: Selection, tag: string) {
    if (!canInsert(snapshot) || snapshot.insertTool || restoringStructure()) {
      throw new Error('Finish the current edit before changing the tag.');
    }
    const ref = sourceRef(target.source);
    if (
      !ref ||
      !/\.[jt]sx?$/.test(ref.file) ||
      snapshot.selectedIds.length !== 1 ||
      findLayers(snapshot.layers, target.source, true).length !== 1
    ) {
      throw new Error('Select a JSX element with its own editable source.');
    }
    const anchor = target.source;
    try {
      await mutate(target, { type: 'retag', tag }, (remaps) => {
        selectAfterRender = { source: mapping.remap(anchor, remaps), parent: false };
      });
    } catch (error) {
      throw new Error(
        (error instanceof Error ? error.message : 'Tenaoshi could not change the tag.').replace(
          /^[A-Z_]+: /,
          '',
        ),
      );
    }
  }

  async function addAutoLayout() {
    const { selection, layers, selectedIds } = snapshot;
    if (
      !selection ||
      !snapshot.sourceReady ||
      snapshot.saving ||
      snapshot.interacting ||
      snapshot.hasDraft
    )
      return;
    update({ actionError: null });
    try {
      const paths = selectedIds.map((id) => layerPath(layers, id)).filter((path) => path !== null);
      const layer = paths[0]?.at(-1);
      if (!layer || paths.length !== selectedIds.length)
        throw new Error('Select an authored layer.');
      if (
        selectedIds.length === 1 &&
        layer.children.length &&
        !/^(svg|table|select)$/.test(selection.tag)
      ) {
        if (!selection.styles.display?.includes('flex'))
          await writeAutoStyles(selection, { display: 'flex', flexDirection: 'column' });
        return;
      }
      const parent = paths[0]?.at(-2);
      if (!parent || paths.some((path) => path?.at(-2) !== parent)) {
        throw new Error('Select adjacent layers under the same parent to add auto layout.');
      }
      const sources = paths.map((path) => liveSource(path[path.length - 1].id));
      const file = sourceRef(selection.source)?.file;
      if (sources.some((source) => !file || sourceRef(source)?.file !== file)) {
        throw new Error('Select layers with editable source in the same file.');
      }
      if (sources.some((source) => findLayers(layers, source, true).length !== 1)) {
        throw new Error(
          'Repeated layers share source code. Select their container to add auto layout.',
        );
      }
      const anchor = selection.source;
      const parentRef = sourceRef(liveSource(parent.id));
      const selected = selectedEdit(selection);
      if (!parentRef || parentRef.file !== selected.file)
        throw new Error('Choose an authored parent for auto layout.');
      const styleTarget = await structureStyleTarget(
        { ...parentRef, expectedDigest: selected.expectedDigest },
        parent.instanceId,
      );
      if (
        JSON.stringify(selectedEdit(selection)) !== JSON.stringify(selected) ||
        selectedIds.length !== snapshot.selectedIds.length ||
        selectedIds.some((id, index) => id !== snapshot.selectedIds[index])
      )
        throw new Error('The selection changed before saving. Try again.');
      await mutate(
        selection,
        { type: 'auto-layout', sources, direction: 'column', styleTarget },
        (remaps) => {
          selectAfterRender = { source: mapping.remap(anchor, remaps), parent: true };
        },
      );
    } catch (error) {
      update({
        actionError: (error instanceof Error
          ? error.message
          : 'Tenaoshi could not add auto layout.'
        ).replace(/^[A-Z_]+: /, ''),
      });
    }
  }

  async function removeAutoLayout() {
    const { selection, layers, removableAutoLayout } = snapshot;
    if (
      !selection ||
      !removableAutoLayout ||
      !snapshot.sourceReady ||
      snapshot.saving ||
      snapshot.interacting ||
      snapshot.hasDraft
    )
      return;
    const path = layerPath(layers, selection.instanceId);
    const file = sourceRef(selection.source)?.file;
    const candidates = [...(path?.at(-1)?.children ?? []), path?.at(-2)];
    const replacement = candidates.find((layer) => layer && sourceRef(layer.id)?.file === file);
    const replacementSource = replacement && liveSource(replacement.id);
    update({ actionError: null });
    try {
      await mutate(selection, { type: 'remove-auto-layout' }, (remaps) => {
        if (replacementSource) {
          selectAfterRender = { source: mapping.remap(replacementSource, remaps), parent: false };
        }
        update({
          selection: null,
          selectedIds: [],
          sourceReady: false,
          removableAutoLayout: false,
        });
        sendToPreview({ type: 'tenaoshi:clear-selection' });
      });
    } catch (error) {
      update({
        actionError: (error instanceof Error
          ? error.message
          : 'Tenaoshi could not remove auto layout.'
        ).replace(/^[A-Z_]+: /, ''),
      });
    }
  }

  async function changeHistory(action: HistoryAction, index?: number, receipt?: HistoryReceipt) {
    if (receipt) {
      if (
        staged.getSnapshot().guide !== 'saved' ||
        historyCommandBlock({ ...snapshot, firstEditActive: false }, action)
      )
        return false;
    } else if (!canRunShortcut(action)) return false;
    if (snapshot.insertTool) setInsertTool(null);
    layerSelection = undefined;
    update({ actionError: null });
    try {
      await submit(
        receipt
          ? { type: 'undo', revision: receipt.revision, expectedEntryId: receipt.entryId }
          : index === undefined
            ? { type: action }
            : { type: 'JUMP_TO_HISTORY', index, revision: snapshot.history?.revision },
        (_remaps, files) => {
          if (!files.length) return;
          for (const file of files) {
            // Stylesheets and Tailwind configs have no mounted JSX stamps to restore.
            if (
              /\.s?css$/i.test(file.path) ||
              /(?:^|[\\/])tailwind\.config\.[jt]s$/i.test(file.path)
            )
              continue;
            restoredFiles.add(canonical(file.path));
            // Hot reload may keep the page's stamps when the restore moved no element; the tree reply checks that.
            requested.delete(canonical(file.path));
            requestSource(canonical(file.path));
          }
          // The restored snapshots do not have selection remaps. Discard old source positions.
          remapsWaitingForRender = [];
          selectAfterRender = undefined;
          restoreStructure = undefined;
          cancelSelectionRecovery();
          update({
            selection: null,
            selectedIds: [],
            hovered: null,
            sourceReady: false,
            removableAutoLayout: false,
          });
          sendToPreview({ type: 'tenaoshi:clear-selection' });
        },
        true,
        Boolean(receipt),
      );
      return true;
    } catch (error) {
      send({ type: 'GET_HISTORY' });
      update({ actionError: historyErrorMessage(action, error) });
      return false;
    }
  }

  function prepareLayerMove(id: string): LayerMove | null {
    if (snapshot.protection.blocked.has(id) || snapshot.protection.invisible.has(id)) return null;
    if (
      snapshot.connection !== 'ready' ||
      snapshot.saving ||
      snapshot.firstEditActive ||
      snapshot.interacting ||
      snapshot.hasDraft
    )
      return null;
    const layer = layerPath(snapshot.layers, id)?.at(-1);
    if (!layer) return null;
    const source = liveSource(layer.id);
    const ref = sourceRef(source);
    if (!ref || restoredFiles.has(ref.file)) return null;
    return { id, source, layers: snapshot.layers, revision: layerRevision(ref.file) };
  }

  async function reorderLayer(
    move: LayerMove,
    targetId: string,
    position: LayerDropPosition,
    flow?: { position: boolean; translate: boolean },
  ) {
    if (move.id === targetId) return;
    const guideRevision = staged.guideRevision();
    update({ actionError: null });
    try {
      const expectedDigest = await move.revision;
      staged.checkGuideRevision(guideRevision);
      const ref = sourceRef(move.source);
      if (
        !ref ||
        !expectedDigest ||
        expectedDigest !== digests.get(ref.file) ||
        snapshot.layers !== move.layers ||
        restoredFiles.has(ref.file) ||
        snapshot.interacting ||
        snapshot.firstEditActive ||
        snapshot.hasDraft
      ) {
        throw new Error('The preview or source changed. Try dragging the layer again.');
      }
      const from = layerPath(move.layers, move.id);
      const to = layerPath(move.layers, targetId);
      const sourceLayer = from?.at(-1);
      const anchor = to?.at(-1);
      if (
        !from ||
        !sourceLayer ||
        !to ||
        !anchor ||
        to.some((layer) => layer.instanceId === move.id)
      ) {
        throw new Error('Choose a destination outside the moving layer.');
      }
      const inside = position === 'inside';
      const parent = to.at(inside ? -1 : -2);
      const peers = from.at(-2)?.children ?? move.layers;
      const sibling = inside ? undefined : liveSource(anchor.id);
      const reorder = !inside && from.at(-2) === parent;
      const authoredParent = parent && liveSource(parent.id);
      const sources = [move.source];
      if (sibling) sources.push(sibling);
      if (!reorder && authoredParent) sources.push(authoredParent);
      if (
        sources.some(
          (source) =>
            sourceRef(source)?.file !== ref.file ||
            findLayers(move.layers, source, true).length !== 1,
        )
      ) {
        throw new Error('These layers need distinct source elements in the same file.');
      }
      const selected = snapshot.selection;
      if (selected?.instanceId === move.id && snapshot.sourceCapabilities?.blocked.move)
        throw new Error(translate(snapshot.sourceCapabilities.blocked.move));
      const restoreFlowEdits = async (): Promise<StagedEdit[]> => {
        if (!selected || selected.instanceId !== move.id || (!flow?.position && !flow?.translate))
          return [];
        const ref = selectedEdit(selected);
        const inline =
          selected.inlineStyle !== undefined ? await inspectInline(ref, selected.inlineStyle) : [];
        const offsets: Styles = {
          ...(flow.position && { position: 'static' }),
          ...(flow.translate && { translate: 'none' }),
        };
        const removed = inline.filter((item) => Object.hasOwn(offsets, item.property));
        const auto = await readAutoStyleContext(
          ref,
          selected.instanceId,
          frame?.clientWidth ?? 0,
          readStyleSources(selected),
        );
        const context = { ...auto, tailwindScope: 'element' };
        const removalsOnly = removed.filter(({ property }) => {
          const offset = property as 'position' | 'translate';
          return !hasAuthoredFlowOffset(auto, offset, offsets[offset]!);
        });
        for (const item of removalsOnly) delete offsets[item.property as StyleProperty];
        const edits = removalsOnly.length
          ? [
              removeInline(
                ref,
                removalsOnly.map((item) => item.key),
              ),
            ]
          : [];
        edits.push(
          ...(await destinationEdits(ref, context, offsets, inline, selected, undefined, true)),
        );
        if (JSON.stringify(selectedEdit(selected)) !== JSON.stringify(ref))
          throw new Error('The selected source changed before saving. Try again.');
        return edits;
      };
      const restoreFlowHere = async () => {
        const edits = await restoreFlowEdits();
        staged.checkGuideRevision(guideRevision);
        return saveStyleEdits(edits);
      };
      let change;
      if (reorder) {
        const originalIndex = peers.indexOf(sourceLayer);
        const destinationIndex = peers.indexOf(anchor);
        if (destinationIndex - originalIndex === (position === 'before' ? 1 : -1))
          return await restoreFlowHere();
        change = { type: 'reorder-sibling', siblingId: sibling, position };
      } else {
        if (!parent || !authoredParent || !canReparentLayer(sourceLayer.name, parent.name)) {
          throw new Error('Choose an editable container for this layer.');
        }
        if (inside && parent === from.at(-2) && peers.at(-1) === sourceLayer)
          return await restoreFlowHere();
        change = {
          type: 'reparent',
          parentId: authoredParent,
          ...(sibling && { siblingId: sibling, position }),
        };
      }
      const styleEdits = await restoreFlowEdits();
      const structuralEdit = {
        ...ref,
        expectedDigest,
        change: { ...change, ...(styleEdits.length ? {} : { flow }) },
      };
      // A sibling drop can insert into a different parent without targeting it directly.
      if (parent && parent !== from.at(-2)) requireUnlocked([parent.instanceId]);
      requireUnlocked([move.id, targetId]);
      await submit({ type: 'batch-edit', edits: [...styleEdits, structuralEdit] }, (remaps) => {
        selectAfterRender = { source: mapping.remap(move.source, remaps), parent: false };
      });
    } catch (error) {
      update({
        actionError: (error instanceof Error
          ? error.message
          : 'Tenaoshi could not move the layer.'
        ).replace(/^[A-Z_]+: /, ''),
      });
    }
  }

  function openContextMenu(point: Point, layer?: Layer) {
    if (snapshot.interacting || snapshot.insertTool) return;
    if (layer && !snapshot.selectedIds.includes(layer.instanceId)) {
      sendToPreview({
        type: 'tenaoshi:select-element-by-id',
        id: layer.id,
        instanceId: layer.instanceId,
      });
    }
    update({ contextMenu: { ...point, instanceId: layer?.instanceId } });
  }

  /** Select what lies under a preview point first; the menu opens once that selection arrives. */
  function openContextMenuAt(point: Point, previewPoint: Point) {
    if (snapshot.interacting || snapshot.insertTool) return;
    menuAfterSelect = { point, expires: Date.now() + 1500 };
    update({ contextMenu: null });
    sendToPreview({ type: 'tenaoshi:workbench-select-point', ...previewPoint, isShift: false });
  }

  function closeContextMenu() {
    if (snapshot.contextMenu) update({ contextMenu: null });
  }

  function setInsertTool(tool: InsertTool | null) {
    if (tool && !canInsert(snapshot)) return;
    if (tool !== snapshot.insertTool || !tool) insertGesture = undefined;
    drawing = undefined;
    update({ insertTool: tool, contextMenu: null, frameTag: 'div', canvasParent: undefined });
  }

  function structureTargets(action: StructureAction) {
    if (
      snapshot.selectionLocked ||
      snapshot.sourceCapabilities?.scope === 'shared' ||
      (action === 'delete' && snapshot.sourceCapabilities?.blocked.delete)
    )
      return;
    const { selection, selectedIds, layers, contextMenu } = snapshot;
    if (
      !canInsert(snapshot) ||
      !snapshot.sourceReady ||
      !selection ||
      snapshot.insertTool ||
      restoringStructure() ||
      (contextMenu?.instanceId && !selectedIds.includes(contextMenu.instanceId))
    )
      return;
    const multiple = selectedIds.length > 1 && (action === 'duplicate' || action === 'delete');
    if (multiple && batchReason(selectedIds)) return;
    if (action === 'group' ? selectedIds.length < 2 : !multiple && selectedIds.length !== 1) return;
    const paths = selectedIds.map((id) => layerPath(layers, id));
    const path = paths.find((path) => path?.at(-1)?.instanceId === selection.instanceId);
    if (!path) return;
    const layer = path.at(-1)!;
    const parent = path.at(-2);
    const ref = sourceRef(selection.source);
    if (!ref) return;
    if (
      !/\.[jt]sx?$/.test(ref.file) &&
      (action !== 'delete' || !parent || !/\.(vue|svelte|astro|html)$/i.test(ref.file))
    )
      return;
    const sources = paths.flatMap((path) => (path ? [liveSource(path.at(-1)!.id)] : []));
    if (
      sources.length !== selectedIds.length ||
      sources.some(
        (source) =>
          sourceRef(source)?.file !== ref.file || findLayers(layers, source, true).length !== 1,
      )
    )
      return;

    if (multiple) {
      const index = jsxParents.get(ref.file);
      if (!/\.[jt]sx?$/i.test(ref.file) || !index || index.digest !== digests.get(ref.file)) return;
      const owner = index.positions[ref.line + ':' + ref.column];
      if (
        owner == null ||
        sources.some((source) => {
          const node = sourceRef(source);
          return !node || index.positions[node.line + ':' + node.column] !== owner;
        })
      )
        return;
    }
    if (action === 'group') {
      if (!parent || paths.some((path) => path?.at(-2) !== parent)) return;
      const indices = selectedIds.map((id) =>
        parent.children.findIndex((child) => child.instanceId === id),
      );
      if (Math.max(...indices) - Math.min(...indices) + 1 !== indices.length) return;
    }
    if (
      action === 'ungroup' &&
      (layer.name !== 'div' || layer.autoLayout || layer.className || !layer.children.length)
    )
      return;
    if (action === 'paste') {
      // Paste lands inside the selection, so use the same container rule as reparenting in Layers.
      const copied =
        clipboard && sourceRef(clipboard)?.file === ref.file
          ? findLayers(layers, clipboard, true).find((layer) => liveSource(layer.id) === clipboard)
          : undefined;
      if (!copied || !canReparentLayer(copied.name, layer.name)) return;
    }
    return { selection, layer, parent, sources };
  }

  function restoringStructure() {
    return !!restoreStructure && Date.now() <= restoreStructure.expires;
  }

  function selectStructureResult(pick: StructureResult) {
    selectAfterRender = undefined;
    // Applied runs before the held renders of the edited file, so the snapshot is still the old tree.
    restoreStructure = { pick, before: layerShape(snapshot.layers), expires: Date.now() + 5000 };
    layerSelection = undefined;
    update({
      selection: null,
      selectedIds: [],
      sourceReady: false,
      removableAutoLayout: false,
      hovered: null,
    });
    sendToPreview({ type: 'tenaoshi:clear-selection' });
  }

  // The writer remaps every surviving JSX node. A new sibling or child has no surviving coordinate.
  function newStructureLayer(nodes: Layer[], source: string, remaps: SelectionRemap[]) {
    const file = sourceRef(source)?.file;
    const survived = new Set(
      remaps
        .filter((remap) => sourceRef(remap.oldSourceId)?.file === file)
        .map(({ newCoordinates }) => `${newCoordinates.line}:${newCoordinates.column}`),
    );
    return nodes.find((layer) => {
      const ref = sourceRef(layer.id);
      return ref && ref.file === file && !survived.has(`${ref.line}:${ref.column}`);
    });
  }

  async function runStructureAction(action: StructureAction, shortcut = false) {
    const targets = structureTargets(action);
    if (!targets) return;
    const { selection, layer, parent, sources } = targets;
    const source = selection.source;
    const siblings = parent?.children ?? snapshot.layers;
    const index = siblings.indexOf(layer);
    const fallback = (action === 'ungroup' ? layer.children : []).concat(
      siblings.slice(index + 1),
      siblings.slice(0, index).reverse(),
      parent ? [parent] : [],
    );
    const fallbackSources = fallback.map((layer) => liveSource(layer.id));
    if (action === 'copy') {
      clipboard = source;
      // Keyboard copy already has a native copy event in the focused frame.
      // Menu and toolbar clicks need to initiate that same event themselves.
      if (!shortcut && typeof globalThis.document?.execCommand === 'function') {
        markLayerCopy();
        document.execCommand('copy');
      }
    }
    update({ actionError: null, contextMenu: null });
    if (action === 'copy') return;
    const change =
      action === 'group' || sources.length > 1
        ? { type: action, sources }
        : { type: action, source: action === 'paste' ? clipboard : source };
    try {
      await mutate(selection, change, (remaps) => {
        const anchor = mapping.remap(source, remaps);
        selectStructureResult((layers) => {
          const selected = findLayers(layers, anchor)[0];
          if (action === 'paste')
            return newStructureLayer(selected?.children ?? [], anchor, remaps) ?? selected;
          const path = selected && layerPath(layers, selected.instanceId);
          if (action === 'group') return path?.at(-2);
          if (action === 'duplicate') {
            const siblings = path?.at(-2)?.children ?? layers;
            return (
              newStructureLayer(
                siblings.slice(selected ? siblings.indexOf(selected) + 1 : 0),
                anchor,
                remaps,
              ) ?? selected
            );
          }
          for (const fallbackSource of fallbackSources) {
            const layer = findLayers(layers, mapping.remap(fallbackSource, remaps))[0];
            if (layer) return layer;
          }
        });
      });
    } catch (error) {
      structureError(error);
    }
  }

  function structureError(error: unknown) {
    reportActionError(
      (error instanceof Error
        ? error.message
        : 'Tenaoshi could not change the layer structure.'
      ).replace(/^[A-Z_]+: /, ''),
    );
  }

  function containerAt(point: Point) {
    return new Promise<ContainerHit | undefined>((resolve) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => finish(), 3000);
      function finish(hit?: ContainerHit) {
        clearTimeout(timer);
        containerQueries.delete(id);
        resolve(hit);
      }
      containerQueries.set(id, finish);
      sendToPreview({ type: 'tenaoshi:query', id, query: 'container-at', payload: point });
    });
  }

  function previewCanvasParent(start?: Point) {
    if (insertGesture) return;
    if (!start) {
      drawing = undefined;
      update({ canvasParent: undefined });
      return;
    }
    async function resolveParent(point: Point) {
      const deadline = Date.now() + 5000;
      while ((restoringStructure() || restoredFiles.size) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (drawing?.start !== point) return;
      }
      const result = await containerAt(point);
      if (result) return result;
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (drawing?.start === point) return containerAt(point);
    }
    const hit = resolveParent(start);
    drawing = { start, hit };
    update({ canvasParent: 'Finding canvas parent…' });
    void hit.then((result) => {
      if (!drawing || drawing.hit !== hit) return;
      const matches = result && findLayers(snapshot.layers, liveSource(result.parentId), true);
      const parent = matches?.length === 1 ? matches[0] : undefined;
      drawing.source = parent && liveSource(parent.id);
      const path = parent && layerPath(snapshot.layers, parent.instanceId);
      update({
        canvasParent: path
          ? path.map((layer) => layer.className?.split(' ')[0] || layer.name).join(' › ')
          : 'No unique canvas parent',
      });
    });
  }

  function insertIntoSelection() {
    const { selection, insertTool, selectedIds, sourceReady } = snapshot;
    if (
      !selection ||
      !insertTool ||
      !sourceReady ||
      selectedIds.length !== 1 ||
      selection.sharedInstances !== 1 ||
      !canReparentLayer('div', selection.tag)
    )
      return;
    return insertLayer(insertTool, { selection });
  }

  function insertOnCanvas(
    tool: InsertTool,
    start: Point,
    end: Point,
    draw: boolean,
    absolute: boolean,
  ) {
    return insertLayer(tool, { start, end, draw, absolute });
  }

  async function insertLayer(
    tool: InsertTool,
    placement:
      | { selection: Selection }
      | { start: Point; end: Point; draw: boolean; absolute: boolean },
  ) {
    if (!canInsert(snapshot) || snapshot.insertTool !== tool || insertGesture) return;
    const gesture = {};
    insertGesture = gesture;
    const { previewPath, frameTag } = snapshot;
    const selected = 'selection' in placement ? placement.selection : undefined;
    const canvas = 'start' in placement ? placement : undefined;
    const preview = canvas && drawing?.start === canvas.start ? drawing : undefined;
    // Capture this before awaiting the bridge. A late reply was never visible during the drag.
    const confirmParent = preview && !preview.source;
    // The preview may re-render while the bridge answers; the container is looked up again by its source.
    const isCurrent = () =>
      insertGesture === gesture &&
      canInsert(snapshot) &&
      snapshot.previewPath === previewPath &&
      (!selected ||
        (snapshot.selectedIds.length === 1 &&
          snapshot.selection?.instanceId === selected.instanceId &&
          snapshot.selection.source === selected.source &&
          snapshot.sourceReady));
    reportActionError(null);
    try {
      // Drawing right after an insert or an Undo waits for the preview to render it instead of failing.
      const settle = Date.now() + 5000;
      while (isCurrent() && (restoringStructure() || restoredFiles.size) && Date.now() < settle) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (!isCurrent()) return;
      let hit = canvas && (await (preview?.hit ?? containerAt(canvas.start)));
      if (canvas && !preview && !hit && isCurrent()) {
        // The iframe can reload between the gesture and the hit test, while the edit controls stay mounted.
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (isCurrent()) hit = await containerAt(canvas.start);
      }
      if (!isCurrent()) return;
      const source = selected?.source ?? (hit && liveSource(hit.parentId));
      const ref = source && sourceRef(source);
      if (!source || !ref || restoredFiles.has(ref.file)) {
        throw new Error('Choose an authored container to insert a layer.');
      }
      const template = /\.(vue|svelte|astro|html)$/i.test(ref.file);
      if (selected && snapshot.sourceCapabilities?.blocked.insert) {
        const reason = translate(snapshot.sourceCapabilities.blocked.insert);
        update({ historyNotice: 'UNSUPPORTED_OPERATION: ' + reason });
        reportActionError(reason);
        return;
      }
      if (template && (!selected || (tool !== 'frame' && tool !== 'text')))
        throw new Error(
          'Select a static container in Layers and use Insert inside with Frame or Text.',
        );
      if (!template && !/\.[jt]sx?$/.test(ref.file))
        throw new Error('Choose an authored JSX or static template container.');
      const ownSource = () => findLayers(snapshot.layers, source, true).length === 1;
      // During a Vite reload the editor briefly holds an empty tree while the new page already answers.
      const treeSettle = Date.now() + 2000;
      while (isCurrent() && !ownSource() && Date.now() < treeSettle)
        await new Promise((resolve) => setTimeout(resolve, 50));
      if (!isCurrent()) return;
      if (!ownSource()) throw new Error('Choose a container with its own source.');
      const expectedDigest = await layerRevision(ref.file);
      if (!isCurrent()) return;
      if (!expectedDigest || expectedDigest !== digests.get(canonical(ref.file)) || !ownSource()) {
        throw new Error('The source changed. Try drawing again.');
      }
      const display = hit?.display;
      if (canvas && !canvas.absolute && !display)
        throw new Error('Tenaoshi could not read the container layout. Try drawing again.');
      const dx = canvas?.draw ? canvas.end.x - canvas.start.x : 0;
      const dy = canvas?.draw ? canvas.end.y - canvas.start.y : 0;
      const positioned = canvas?.absolute || (display !== 'flex' && display !== 'inline-flex');
      const parent = findLayers(snapshot.layers, source, true)[0];
      if (preview?.source && preview.source !== source)
        throw new Error('The canvas parent changed. Try drawing again.');
      if (confirmParent) {
        const path = layerPath(snapshot.layers, parent.instanceId);
        const destination = path
          ?.map((layer) => layer.className?.split(' ')[0] || layer.name)
          .join(' › ');
        const tag = tool === 'frame' ? frameTag : tool === 'text' ? 'span' : 'div';
        if (
          !(await confirmAction({
            question: translate('Insert <{0}> inside {1}?', tag, destination || parent.name),
            detail: source,
            action: translate('Insert'),
          }))
        )
          return;
      }
      const styleTarget = template
        ? undefined
        : await structureStyleTarget({ ...ref, expectedDigest }, parent.instanceId);
      if (!isCurrent()) return;
      if (expectedDigest !== digests.get(ref.file) || !ownSource())
        throw new Error('The source changed. Try drawing again.');
      const change = {
        type: 'insert',
        elementType: tool,
        ...(tool === 'frame' && { tag: frameTag }),
        styleTarget,
        ...(canvas?.draw && {
          width: Math.max(1, Math.round(Math.abs(dx))),
          height: Math.max(1, Math.round(Math.abs(dy))),
        }),
        ...(hit &&
          positioned && {
            x: Math.round(hit.x + Math.min(0, dx)),
            y: Math.round(hit.y + Math.min(0, dy)),
          }),
        // The same point inside the container, used when the writer can make it the containing block.
        ...(hit &&
          positioned &&
          hit.own &&
          Number.isFinite(hit.own.x) &&
          Number.isFinite(hit.own.y) && {
            parentX: Math.round(hit.own.x + Math.min(0, dx)),
            parentY: Math.round(hit.own.y + Math.min(0, dy)),
          }),
      };
      requireUnlocked([parent.instanceId]);
      await submit({ type: 'edit', ...ref, expectedDigest, change }, (remaps) => {
        const anchor = mapping.remap(source, remaps);
        selectStructureResult((layers) => {
          const container = findLayers(layers, anchor)[0];
          return newStructureLayer(container?.children ?? [], anchor, remaps) ?? container;
        });
      });
    } catch (error) {
      if (insertGesture === gesture) structureError(error);
    } finally {
      if (insertGesture === gesture) setInsertTool(null);
    }
  }

  function canRunShortcut(action: string): action is EditorShortcut {
    if (action === 'watch-source')
      return snapshot.previewReady && !snapshot.interacting && !snapshot.insertTool;
    if (action === 'cancel-tool') return !!snapshot.insertTool || !!snapshot.contextMenu;
    if (action === 'undo' || action === 'redo') return !historyCommandBlock(snapshot, action);
    if (!canInsert(snapshot)) return false;
    if (insertTools.includes(action as InsertTool)) return true;
    if (structureActions.includes(action as StructureAction))
      return !!structureTargets(action as StructureAction);
    if (action === 'auto-layout') return snapshot.sourceReady;
    return false;
  }

  function runShortcut(action: EditorShortcut) {
    if (action === 'watch-source') watchSourceListeners.forEach((open) => open());
    else if (action === 'auto-layout') void addAutoLayout();
    else if (action === 'undo' || action === 'redo') void changeHistory(action);
    else if (action === 'cancel-tool') setInsertTool(null);
    else if (insertTools.includes(action as InsertTool)) setInsertTool(action as InsertTool);
    else void runStructureAction(action as StructureAction, true);
  }

  function pasteAsset(data: ReturnType<typeof assetPaste>) {
    if (!data || snapshot.interacting || document.querySelector('dialog:modal')) return;
    if (data.layer && canRunShortcut('paste')) runShortcut('paste');
    else if (typeof data.text === 'string')
      imageDrop?.(data.file instanceof File ? data.file : null, data.text);
  }
  function onPaste(event: ClipboardEvent) {
    if (!snapshot.interacting && !document.querySelector('dialog:modal'))
      pasteAsset(assetPaste(event));
  }
  function onKeyDown(event: KeyboardEvent) {
    // A modal (annotation or staged review) owns the keyboard: Backspace must not delete the layer behind it.
    if (document.querySelector('dialog:modal')) return;
    const canvas = event.target instanceof Element && !!event.target.closest('.canvas-stage');
    const action = editorShortcut(event, canvas);
    if (!action || action === 'paste' || !canRunShortcut(action)) return;
    if (action === 'copy') markLayerCopy();
    else event.preventDefault();
    runShortcut(action);
  }

  let refreshToken = false;
  let refreshingToken: AbortController | undefined;
  let probeNumber = 0;

  function clearConnectionProbe() {
    clearTimeout(connectionProbe?.deadline);
    connectionProbe = undefined;
  }

  function checkConnections() {
    if (snapshot.connection !== 'ready' || document.hidden) return;
    if (!connectionProbe) {
      const id = ++probeNumber;
      const current = socket;
      connectionProbe = {
        id,
        deadline: setTimeout(() => {
          clearConnectionProbe();
          if (!document.hidden && socket === current) current?.close();
        }, probeDeadline),
      };
      send({ type: 'preview-connection-check', requestId: id });
    }
    if (upstreamListening && (snapshot.previewDocumentId || previewAttempts < retryDelays.length))
      verifyFrame();
  }

  function stopRequests() {
    sourceReads.forEach((complete) => complete());
    sourcePreviews.forEach((request) => request.finish());
    landingQueries.forEach((complete) => complete());
    inspectorReads.forEach((request) => request.finish());
    containerQueries.forEach((complete) => complete());
  }

  function retrySocket() {
    const delay = retryDelays[socketAttempts];
    update({ connection: 'disconnected', reconnecting: delay !== undefined });
    if (delay === undefined) return;
    socketRetry = setTimeout(() => {
      socketAttempts++;
      void connectSocket();
    }, delay);
  }

  async function connectSocket() {
    if (!running || socket || refreshingToken) return;
    update({ connection: 'connecting', reconnecting: socketAttempts > 0 });
    if (refreshToken && config.workspaceId) {
      // The same origin already provides the editor bootstrap. Use a new token
      // only if the project and preview configuration match this open editor.
      const controller = new AbortController();
      refreshingToken = controller;
      const timeout = setTimeout(() => controller.abort(), probeDeadline);
      try {
        const response = await fetch(config.hosted ? '/__tenaoshi/' : '/', {
          cache: 'no-store',
          credentials: 'same-origin',
          redirect: 'error',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Editor bootstrap is unavailable.');
        const html = await response.text();
        const bootstrap =
          /<script id="editor-config" type="application\/json">([^<]*)<\/script>/.exec(html);
        const next = JSON.parse(bootstrap?.[1] ?? 'null') as EditorConfig | null;
        if (!running || refreshingToken !== controller) return;
        if (
          !next ||
          next.workspaceId !== config.workspaceId ||
          next.hosted !== config.hosted ||
          next.previewUrl !== config.previewUrl ||
          typeof next.token !== 'string' ||
          !next.token
        ) {
          socketAttempts = retryDelays.length;
          retrySocket();
          return;
        }
        config.token = next.token;
        refreshToken = false;
      } catch {
        if (running && refreshingToken === controller) retrySocket();
        return;
      } finally {
        clearTimeout(timeout);
        if (refreshingToken === controller) refreshingToken = undefined;
      }
    }
    let current: WebSocket;
    try {
      current = new WebSocket(socketUrl);
    } catch {
      retrySocket();
      return;
    }
    socket = current;
    socketDeadline = setTimeout(() => current.close(), probeDeadline);
    current.onopen = () => {
      if (socket === current) send({ type: 'hello', token: config.token });
    };
    current.onmessage = (event) => {
      if (socket === current) receiveServer(event);
    };
    current.onclose = (event) => {
      if (socket !== current) return;
      socket = null;
      clearTimeout(socketDeadline);
      clearConnectionProbe();
      stopPreviewRetry();
      transport.disconnected();
      leaveDocument();
      stopRequests();
      requested.clear();
      digests.clear();
      jsxParents.clear();
      held = [];
      restoreStructure = undefined;
      selectAfterRender = undefined;
      refreshToken = event.code === 1008;
      update({ direct: null, sourceReady: false, previewRetrying: false });
      finish('Check the current source before retrying this change.');
      retrySocket();
    };
  }

  return {
    onWatchSave(advance: (remaps: SavedRemap[], files: ChangedFile[]) => void) {
      watchSaveListeners.add(advance);
      return () => {
        watchSaveListeners.delete(advance);
      };
    },
    onWatchSource(open: (target?: WatchTarget, dependencies?: boolean) => void) {
      watchSourceListeners.add(open);
      return () => {
        watchSourceListeners.delete(open);
      };
    },
    watchCss(target: Extract<WatchTarget, { kind: 'css' }>) {
      watchSourceListeners.forEach((open) => open(target));
    },
    watchDependencies(target: WatchTarget) {
      watchSourceListeners.forEach((open) => open(target, true));
    },
    watchJsx(source: string) {
      const reference = sourceRef(source);
      if (reference && /\.[jt]sx?$/i.test(reference.file))
        return { kind: 'jsx' as const, ...reference };
    },
    async renderedWatchCount(source: WatchSource, anchor: WatchAnchor, signal: AbortSignal) {
      if (!snapshot.previewReady || snapshot.reconcilingPreview || snapshot.saving) return;
      const stamps = [source.absolute, source.file].map(
        (file) => normalize(file) + ':' + anchor.line + ':' + anchor.column,
      );
      const { renderedInstances } = await readInspector(
        'preview',
        { type: 'tenaoshi:watch-rendered', stamps, hash: anchor.hash, digest: anchor.digest },
        signal,
      );
      if (
        renderedInstances !== undefined &&
        Number.isSafeInteger(renderedInstances) &&
        renderedInstances >= 0 &&
        renderedInstances <= 10000
      )
        return renderedInstances;
    },
    async readWatch(
      target: WatchTarget,
      anchor: WatchAnchor | undefined,
      batch: string | undefined,
      signal: AbortSignal,
    ) {
      const result = await requestDiff(
        { type: 'watch-source', target, anchor, batch, ...staged.draftForReview() },
        signal,
      );
      if (!result.success) throw new Error(result.error);
      if (!result.watch) throw new Error('Watch AST is unavailable.');
      return result.watch;
    },
    async readDependencies(query: DependencyQuery, signal: AbortSignal) {
      const result = await requestDiff({ type: 'watch-dependencies', query }, signal);
      if (!result.success) throw new Error(result.error);
      if (!result.dependencies) throw new Error('Dependencies are unavailable.');
      return result.dependencies;
    },
    onCommandPalette(open: () => void) {
      commandPaletteListeners.add(open);
      return () => {
        commandPaletteListeners.delete(open);
      };
    },
    onPreviewPointerDown(listener: () => void) {
      previewPointerListeners.add(listener);
      return () => {
        previewPointerListeners.delete(listener);
      };
    },
    restoreCommandPaletteFocus(element: HTMLElement) {
      if (element === frame) sendToPreview({ type: 'tenaoshi:restore-command-palette-focus' });
    },
    allowToken: (target?: string) => send({ type: 'direct-token', target }),
    previewUrl: preview.href,
    livePreviewBase: config.livePreviewOrigin ? config.livePreviewOrigin + '/' : preview.href,
    jsxSelection: (source?: string) => {
      selectAfterRender = source ? { source, parent: false } : undefined;
    },
    previewHistory: (index: number, revision: string) =>
      requestDiff({ type: 'preview-history', index, revision }),
    jsxTarget: selectedEdit,
    writeTag,
    motionOptions,
    previewMotion,
    saveMotion,
    beginSvg(target: Selection) {
      const before = selectedEdit(target);
      return async (svg: import('@tenaoshi/core').SvgDraft) => {
        if (
          !canInsert(snapshot) ||
          snapshot.insertTool ||
          snapshot.stagedMode ||
          restoringStructure() ||
          snapshot.selectedIds.length !== 1 ||
          snapshot.selection?.source !== target.source ||
          findLayers(snapshot.layers, target.source, true).length !== 1 ||
          !/\.[jt]sx?$/.test(before.file) ||
          selectedEdit(target).expectedDigest !== before.expectedDigest
        )
          throw Error('Select one unchanged JSX layer outside staged mode.');
        await mutate(
          target,
          {
            type: 'svg-shape',
            svg,
            needsPaint: snapshot.selection.svg?.needsPaint,
            resetFillOpacity: snapshot.selection.svg?.resetFillOpacity,
            transparentColor: snapshot.selection.svg?.transparentColor,
          },
          (remaps) => {
            const source = mapping.remap(target.source, remaps);
            selectAfterRender = { source, parent: false };
          },
        );
      };
    },
    onImageDrop(handle: (file: File | null, pasted?: string) => void) {
      imageDrop = handle;
      return () => {
        if (imageDrop === handle) imageDrop = undefined;
      };
    },
    async writeImage(target: Selection, src: string, alt?: string, embed = false, markup?: string) {
      const anchor = target.source;
      if (alt === undefined) {
        const before = selectedEdit(target);
        const check = await readInspector('preview', {
          type: 'tenaoshi:check-image',
          instanceId: target.instanceId,
        });
        if (
          check.plainImage !== true ||
          selectedEdit(target).expectedDigest !== before.expectedDigest
        )
          throw new Error('Select a current image outside picture with no srcSet.');
      }
      const ref = sourceRef(anchor);
      if (
        !canInsert(snapshot) ||
        snapshot.insertTool ||
        restoringStructure() ||
        !ref ||
        !/\.[jt]sx?$/.test(ref.file) ||
        snapshot.selectedIds.length !== 1 ||
        snapshot.selection?.source !== anchor ||
        snapshot.selection.tag !== target.tag ||
        findLayers(snapshot.layers, anchor, true).length !== 1
      )
        throw new Error('Select one editable JSX layer and finish any pending edits.');
      await mutate(
        target,
        markup ? { type: 'clipboard-markup', markup } : { type: 'image', src, alt, embed },
        (remaps) => {
          const source = mapping.remap(anchor, remaps);
          if (alt === undefined) selectAfterRender = { source, parent: false };
          else
            selectStructureResult((layers) => {
              const parent = findLayers(layers, source)[0];
              return newStructureLayer(parent?.children ?? [], source, remaps) ?? parent;
            });
        },
      );
    },
    async annotationPoint(point?: { x: number; y: number }, instanceId?: string) {
      return (
        await readInspector('preview', { type: 'tenaoshi:annotation-point', point, instanceId })
      ).point;
    },
    scrollToAnnotationPoint(point: { x: number; y: number }) {
      sendToPreview({ type: 'tenaoshi:annotation-scroll', x: point.x, y: point.y });
    },
    findAnnotationLayer(source: string) {
      const ref = sourceRef(source);
      if (!ref) return undefined;
      const { file, line, column, hash } = ref;
      const candidates: Layer[] = [];
      function visit(nodes: Layer[]) {
        for (const node of nodes) {
          const target = sourceRef(liveSource(node.id));
          if (
            target &&
            (target.file === file || target.file.endsWith('/' + file)) &&
            target.line === line &&
            target.column === column &&
            (!hash || target.hash === hash)
          )
            candidates.push(node);
          visit(node.children);
        }
      }
      visit(snapshot.layers);
      return candidates.length === 1 ? candidates[0] : undefined;
    },
    openAnnotationPath(pathname: string) {
      if (!frame || !/^\/(?!\/)/.test(pathname)) return;
      const target = new URL(pathname, preview.origin);
      if (target.origin !== preview.origin) return;
      if (preview.pathname.startsWith('/__tenaoshi_proxy__/'))
        target.pathname = '/__tenaoshi_proxy__' + target.pathname;
      update({ previewReady: false });
      frame.src = target.href;
      return true;
    },
    staged,
    undoGuidedEdit: (receipt: HistoryReceipt) => changeHistory('undo', undefined, receipt),
    reloadStagedPreview() {
      if (frame) {
        const ready = snapshot.previewReady;
        update({ previewReady: false });
        // Reassigning a URL with a fragment can cause a same-document navigation.
        if (ready) sendToPreview({ type: 'tenaoshi:reload-preview' });
        else frame.src = comparisonUrl(preview.href, snapshot.previewPath, snapshot.previewSuffix);
      }
      void staged.review();
    },
    async readSourceExcerpt(file: string, line: number, signal?: AbortSignal) {
      const { excerpt } = await readInspector(
        'server',
        { type: 'inspect-source-excerpt', file, line },
        signal,
      );
      if (!excerpt) throw new Error('The source excerpt is unavailable.');
      return excerpt;
    },
    recheckSelectedSource() {
      const source = snapshot.selection && sourceRef(snapshot.selection.source);
      if (!source || snapshot.connection !== 'ready') return;
      digests.delete(source.file);
      requested.delete(source.file);
      update({
        styleRulesRevision: snapshot.styleRulesRevision + 1,
        error: null,
        actionError: null,
      });
      refreshMapping();
    },
    async readProjectHealth(signal: AbortSignal) {
      const selection = snapshot.selection;
      const file = selection && sourceRef(selection.source)?.file;
      const [bridge, server, css] = await Promise.all([
        snapshot.previewReady && snapshot.previewDocumentId
          ? readInspector('preview', { type: 'tenaoshi:health-check' }, signal).catch(
              () => undefined,
            )
          : undefined,
        readInspector('server', { type: 'inspect-project-health', ...(file && { file }) }, signal),
        selection &&
        snapshot.sourceReady &&
        snapshot.previewReady &&
        snapshot.selectedIds.length === 1
          ? Promise.all([
              readStyleSources(selection, signal),
              styleRules(selection.instanceId, signal),
            ])
              .then(async ([sources, preview]) => {
                const rules = await readAuthoredCssRules(
                  preview.rules,
                  sources,
                  frame?.clientWidth ?? 0,
                  signal,
                );
                return {
                  authored: rules.filter((item) => item.destination).length,
                  alternative:
                    sources.tailwind.available ||
                    sources.stylex.some((item) => item.editable) ||
                    sources.stylesheets.some((item) => !item.reason),
                  incomplete: preview.cascadeIncomplete,
                };
              })
              .catch(() => undefined)
          : undefined,
      ]);
      if (!server.health) throw new Error('Project Health did not receive a diagnostic report.');
      return { server: server.health, bridge, css };
    },
    hasPreviewSourceIds() {
      const hasSource = (layers: Layer[]): boolean =>
        layers.some((layer) => !!sourceRef(layer.id) || hasSource(layer.children));
      return hasSource(snapshot.layers);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    sharing,
    toggleLayer,
    setInteractionMode,
    addAutoLayout,
    chooseComponentScope(instanceId: string, value: string) {
      if (snapshot.selection?.instanceId === instanceId && snapshot.selectedIds.length === 1)
        update({ componentScopeChoice: { instanceId, previewPath: snapshot.previewPath, value } });
    },
    openContextMenu,
    openContextMenuAt,
    closeContextMenu,
    setInsertTool,
    setFrameTag(tag: string) {
      if (snapshot.insertTool === 'frame' && !insertGesture && sectioningTags.includes(tag))
        update({ frameTag: tag });
    },
    previewCanvasParent,
    insertIntoSelection,
    insertOnCanvas,
    canRunStructureAction: (action: StructureAction) => !!structureTargets(action),
    runStructureAction,
    removeAutoLayout,
    changeHistory,
    reportActionError,
    setCanvasStylePreview,
    setCanvasDragTarget(instanceId: string | null, scale: number) {
      sendToPreview({ type: 'tenaoshi:workbench-drag-target', instanceId, scale });
    },
    canvasPoint(clientX: number, clientY: number, scale: number) {
      const rect = frame?.getBoundingClientRect();
      return rect && { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
    },
    selectCanvasPoint(point: { x: number; y: number }, isShift: boolean) {
      sendToPreview({ type: 'tenaoshi:workbench-select-point', ...point, isShift });
    },
    async measureCanvasSnapSiblings(instanceId: string, signal: AbortSignal) {
      const path = layerPath(snapshot.layers, instanceId);
      if (!path) return [];
      const siblings = (path.at(-2)?.children ?? snapshot.layers).filter(
        (layer) =>
          layer.instanceId !== instanceId && !snapshot.protection.invisible.has(layer.instanceId),
      );
      if (siblings.length < 2) return [];
      const ids = [instanceId, ...siblings.map((layer) => layer.instanceId)];
      const { boxes } = await readInspector(
        'preview',
        { type: 'tenaoshi:measure-layers', ids, visibleOnly: true },
        signal,
      );
      return boxes?.[0]?.id === instanceId ? boxes.slice(1) : [];
    },
    canvasPlacement(instanceId: string, point: { x: number; y: number }, measureAbsolute = false) {
      return new Promise<CanvasPlacement | undefined>((resolve) => {
        const requestId = crypto.randomUUID();
        const timer = setTimeout(() => complete(), 1200);
        function complete(placement?: CanvasPlacement) {
          clearTimeout(timer);
          landingQueries.delete(requestId);
          resolve(placement);
        }
        landingQueries.set(requestId, complete);
        sendToPreview({
          type: 'tenaoshi:workbench-landings',
          instanceId,
          requestId,
          measureAbsolute,
          ...point,
        });
      });
    },
    cancelCanvasDrag(pointerId: number) {
      sendToPreview({ type: 'tenaoshi:workbench-drag-cancel', pointerId });
    },
    subscribeCanvasDrag(listener: (event: WorkbenchDrag) => void) {
      canvasDragListeners.add(listener);
      return () => {
        canvasDragListeners.delete(listener);
      };
    },
    writeAutoStyles,
    writeText,
    clearTokenHighlights() {
      sendToPreview({ type: 'tenaoshi:highlight-token' });
    },
    async previewComponent(sources: string[], styles: Record<string, string>, signal: AbortSignal) {
      const { highlight } = await readInspector(
        'preview',
        {
          type: 'tenaoshi:highlight-token',
          kind: 'component',
          value: 'component',
          sources,
          styles,
        },
        signal,
      );
      if (!highlight || !Number.isInteger(highlight.count)) throw Error('Preview unavailable');
      return highlight;
    },
    clearThemePreview() {
      sendToPreview({ type: 'tenaoshi:clear-theme' });
    },
    async previewTheme(variables: { name: string; value: string }[], signal: AbortSignal) {
      if (
        !snapshot.previewReady ||
        !snapshot.previewDocumentId ||
        !variables.length ||
        variables.length > 600
      )
        throw Error('Preview unavailable');
      const { themeCount } = await readInspector(
        'preview',
        { type: 'tenaoshi:preview-theme', variables },
        signal,
      );
      if (themeCount !== variables.length) throw Error('Preview unavailable');
      return themeCount;
    },
    async auditPreview(signal: AbortSignal) {
      const { renderedAudit } = await readInspector(
        'preview',
        { type: 'tenaoshi:rendered-audit' },
        signal,
      );
      return readRenderedAudit(renderedAudit);
    },
    async highlightToken(kind: 'color' | 'spacing', value: string, signal: AbortSignal) {
      const { highlight } = await readInspector(
        'preview',
        { type: 'tenaoshi:highlight-token', kind, value },
        signal,
      );
      if (!highlight || !Number.isInteger(highlight.count)) throw new Error('Preview unavailable');
      return highlight;
    },
    async impactPages(signal: AbortSignal) {
      const { paths } = await readInspector('preview', { type: 'tenaoshi:impact-pages' }, signal);
      return Array.isArray(paths) ? paths.slice(0, 30) : [];
    },
    async classImpact(
      name: string,
      media: string | null,
      signal: AbortSignal,
      component?: { file: string; index: number },
    ) {
      type Scan = { sites: { file: string; line: number }[]; skipped: number; limited: boolean };
      const [live, scan] = await Promise.all([
        readInspector('preview', { type: 'tenaoshi:class-impact', name, media, component }, signal)
          .then((data) => data.impact)
          .catch(() => undefined),
        !component && config.annotationsUrl
          ? fetch(config.annotationsUrl, {
              method: 'POST',
              signal,
              headers: {
                Authorization: 'Bearer ' + config.token,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ action: 'scan-class', name }),
            })
              .then(async (response): Promise<Scan | undefined> =>
                response.ok ? await response.json() : undefined,
              )
              .catch(() => undefined)
          : undefined,
      ]);
      return { live, scan };
    },
    styleRules,
    watchStates(enabled: boolean) {
      sendToPreview({ type: 'tenaoshi:watch-states', enabled });
    },
    selectCompared(instanceId: string) {
      if (
        snapshot.selectedIds.includes(instanceId) &&
        !snapshot.protection.invisible.has(instanceId)
      )
        sendToPreview({ type: 'tenaoshi:select-compared', instanceId });
    },
    compareElements,
    async declarationTrace(
      instanceId: string,
      traceNames: string[],
      traceState: string | undefined,
      signal: AbortSignal,
    ) {
      return (
        await readInspector(
          'preview',
          { type: 'tenaoshi:inspector-rules', instanceId, traceNames, traceState },
          signal,
        )
      ).trace;
    },
    readStyleSources,
    readAuthoredCssRules,
    writeDestinationStyles,
    removeResponsiveOverride,
    sharedOverrideWidths,
    stagedStylexValues,
    stagedTailwindValues,
    readInlineStyles,
    inlineValues,
    readCssRule,
    cssValues,
    cssHas,
    newRuleValues,
    resetInlineStyle,
    previewInlineMigration,
    applyInlineMigration,
    writeSelectedStyles,
    batchReason,
    arrangeSelected,
    batchStyle,
    drafts,
    checkRecoveredStage(saved: SavedStaged) {
      return previewBatch(saved.entries.map(({ edit }) => edit));
    },
    replayRecoveredStage() {
      draftNeedsReview = true;
      replayStaged = true;
      const documentId = snapshot.previewDocumentId;
      if (documentId) replayStagedDraft(documentId);
      void staged.review();
    },
    recoverySelection(selection: Selection): DraftSelection | undefined {
      const ref = sourceRef(selection.source);
      const digest = ref && digests.get(ref.file);
      if (ref && digest && snapshot.sourceReady)
        return {
          file: ref.file,
          source: selection.source,
          digest,
          instanceId: selection.instanceId,
          path: snapshot.previewPath,
          shared: selection.sharedInstances > 1 ? true : undefined,
        };
    },
    matchDraftTarget,
    draftLayerCandidates(target: DraftSelection) {
      if (!snapshot.previewReady || snapshot.previewPath !== target.path) return [];
      return findLayers(snapshot.layers, target.source).filter(
        (layer) => !snapshot.protection.invisible.has(layer.instanceId),
      );
    },
    async verifyManualDraftDestination(field: DraftProperty) {
      const { target, scope, property } = field;
      const before = snapshot;
      const width = frame?.clientWidth;
      const ref = sourceRef(target.source);
      if (!width || !ref || ref.file !== target.file || property === 'text') return false;
      try {
        const saved = JSON.parse(scope) as unknown;
        if (
          !Array.isArray(saved) ||
          saved[0] !== JSON.stringify(['auto', null, null, width]) ||
          saved[1] !== 'css'
        )
          return false;
        const context = await readAutoStyleContext(
          { ...ref, expectedDigest: target.digest },
          target.instanceId,
          width,
        );
        let mixedRoutes: Awaited<ReturnType<typeof mixedStyleRoutes>> | undefined;
        if (context.sources.cssModules.length) {
          const { instanceId } = target;
          const { measurement } = await readInspector('preview', {
            type: 'tenaoshi:inspector-rules',
            instanceId,
            measureNames: ['direction', 'writing-mode'],
          });
          if (!measurement) return false;
          mixedRoutes = await mixedStyleRoutes(
            context,
            {
              direction: measurement.values.direction,
              writingMode: measurement.values['writing-mode'],
            },
            async (traceNames) =>
              (
                await readInspector('preview', {
                  type: 'tenaoshi:inspector-rules',
                  instanceId,
                  traceNames,
                })
              ).trace,
            [property],
          );
        }
        if (
          context.cascadeIncomplete ||
          context.sources.tailwind.available ||
          context.sources.editScopes ||
          context.sources.stylex.length ||
          before.previewDocumentId !== snapshot.previewDocumentId ||
          before.styleRulesRevision !== snapshot.styleRulesRevision ||
          before.previewStylesRevision !== snapshot.previewStylesRevision ||
          frame?.clientWidth !== width ||
          !matchDraftTarget(target).layer
        )
          return false;
        const destination = resolveStyleDestination({ ...context, mixedRoutes }, property);
        return (
          destination?.kind === 'css' &&
          !!destination.destination.rule.cascade &&
          ruleKey(destination.destination.rule) === saved[2] &&
          !destinationReadOnly(destination, property) &&
          field.revisions.some(
            ({ file, digest }) =>
              file === destination.destination.source.file &&
              digest === destination.destination.source.digest,
          )
        );
      } catch {
        return false;
      }
    },
    recoveryFile(source?: string) {
      return source ? sourceRef(source)?.file : undefined;
    },
    async recoveryRevisions(files: string[]) {
      const result = new Map<string, string | null>();
      for (let offset = 0; offset < files.length; offset += MAX_STAGED_OPERATIONS) {
        const batch = files.slice(offset, offset + MAX_STAGED_OPERATIONS);
        const { revisions } = await readInspector('server', {
          type: 'draft-revisions',
          files: batch,
        });
        if (revisions?.length !== batch.length) throw Error('Could not check draft sources.');
        batch.forEach((file, index) => result.set(file, revisions[index]));
      }
      return result;
    },
    sourceDigest(file: string) {
      return digests.get(canonical(file));
    },
    prepareLayerMove,
    reorderLayer,
    verifyPreview() {
      // The browser may report load before the bridge's ready signal.
      // While the new document is unknown, block events from the previous one.
      verifyingLoad = !!snapshot.previewDocumentId;
      verifyFrame(true);
    },
    resetBoard() {
      leaveDocument();
      stopPreviewRetry();
      previewAttempts = 0;
      failedPreviewUrl = undefined;
      selectionToRestore = undefined;
      layerSelection = menuAfterSelect = restoreStructure = selectAfterRender = undefined;
      setInsertTool(null);
      update({
        previewReady: false,
        previewPath: '/',
        previewSuffix: undefined,
        previewReload: undefined,
        previewIssue: undefined,
        previewRetrying: false,
        reconcilingPreview: false,
        previewScroll: { x: 0, y: 0 },
        layers: [],
        protection: layerProtection([]),
        selectedIds: [],
        selectedStyles: {},
        selection: null,
        sourceReady: false,
        hovered: null,
        contextMenu: null,
        removableAutoLayout: false,
      });
    },
    attachFrame(element: HTMLIFrameElement | null) {
      if (frame && frame !== element && snapshot.previewDocumentId) leaveDocument();
      frame = element;
    },
    attachComparisonFrames(getFrames: () => Iterable<HTMLIFrameElement>) {
      comparisonFrames = getFrames;
      return () => {
        clearComparisonPreviews();
        comparisonFrames = undefined;
      };
    },
    retryPreview() {
      if (snapshot.connection !== 'ready') {
        if (socket) return;
        clearTimeout(socketRetry);
        socketAttempts = 1;
        void connectSocket();
        return;
      }
      previewAttempts = 0;
      reloadPreview();
    },
    start() {
      running = true;
      window.addEventListener('message', receivePreview);
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('paste', onPaste);
      void connectSocket();
      verifyFrame();
      const heartbeat = setInterval(checkConnections, probeInterval);
      return () => {
        running = false;
        clearInterval(heartbeat);
        clearTimeout(socketRetry);
        clearTimeout(socketDeadline);
        clearConnectionProbe();
        stopPreviewRetry();
        clearDocumentProbe();
        clearTimeout(selectionDeadline);
        window.removeEventListener('message', receivePreview);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('paste', onPaste);
        const current = socket;
        socket = null;
        current?.close();
        refreshingToken?.abort();
        refreshingToken = undefined;
        stopRequests();
        held = [];
        transport.disconnected();
        finish('The editor closed before the save was confirmed.');
      };
    },
    select(layer: Layer, isShift = false) {
      if (!snapshot.previewReady || snapshot.protection.invisible.has(layer.instanceId)) return;
      selectAfterRender = undefined;
      restoreStructure = undefined;
      if (snapshot.reconcilingPreview && layerPath(snapshot.layers, layer.instanceId))
        cancelSelectionRecovery();
      if (snapshot.interacting) setInteractionMode(false);
      const source = liveSource(layer.id);
      layerSelection =
        !isShift && sourceRef(source) && findLayers(snapshot.layers, source, true, 2).length === 1
          ? { source, instanceId: layer.instanceId, expires: Date.now() + 2000 }
          : undefined;
      sendToPreview({
        type: 'tenaoshi:select-element-by-id',
        id: layer.id,
        instanceId: layer.instanceId,
        isShift,
        scrollIntoView: true,
      });
    },
    hover(layer?: Layer) {
      if (snapshot.interacting) return;
      if (layer)
        sendToPreview({
          type: 'tenaoshi:hover-element-by-id',
          id: layer.id,
          instanceId: layer.instanceId,
        });
      else sendToPreview({ type: 'tenaoshi:hover-element-exit' });
    },
    write(target: Selection, property: StyleProperty, value: string) {
      return writeAutoStyles(target, { [property]: value });
    },
  };
}

export type EditorSession = ReturnType<typeof createEditorSession>;
