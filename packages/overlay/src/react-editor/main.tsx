import { DraftRecovery } from './draft-recovery.js';
import { openDraftStorage } from './draft-storage.js';
import { useMessages, detailError, notice, useLanguage, setLanguage } from './language.js';
import { MotionEditor } from './motion-editor.js';
import { SvgEditor } from './svg-editor.js';
import { GitReview } from './git-review.js';
import { ImageAssets } from './image-assets.js';
import { DesignTokens, type DesignTokensHandle } from './design-tokens.js';
import { AgentHub, type AgentHubHandle } from './agent-hub.js';
import { PreviewAccess } from './preview-access.js';
import {
  DetachedLivePreview,
  LivePreviewControl,
  previewSandbox,
  useLivePreview,
} from './live-preview.js';
import { WatchAst } from './watch-ast.js';
import { BoardMove } from './board-move.js';
import { ViewportSizes } from './viewport-sizes.js';
import { PageBoards } from './page-boards.js';
import {
  minCustomWidth,
  maxCustomWidth,
  type PageLayout,
  type BoardScheme,
  viewportPresets,
  boardGap,
  boardPositions,
  comparisonUrl,
  normalizePagePath,
  responsiveBoards,
} from './responsive-boards.js';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useReducer,
  useSyncExternalStore,
  type CSSProperties,
  type Ref,
  type ReactNode,
} from 'react';
import {
  workspace,
  loadWorkspace,
  remember,
  resetWorkspace,
  observeSizes,
  latestSizes,
  currentArrangement,
} from './workspace.js';
import { layoutWidths, type PreviewSplit, type WorkspaceArrangement } from './workspace-layouts.js';
import { WorkspaceLayoutPicker } from './workspace-layout-picker.js';
import { WhatsNew } from './whats-new.js';
import { MenuGroup, MenuItem, PreviewPresses, ToolbarMenu } from './toolbar-menu.js';
import { useFirstEditGuide } from './first-edit-guide.js';
import { boardCaptureKey, boardExtent, updateBaselines } from './board-regression.js';
import { LocalExport } from './local-export.js';
import { captureBoard } from './preview-sharing.js';
import { ProjectHealth } from './project-health.js';
import { JsxTools } from './jsx-tools.js';
import { ToiHost } from '@praha/toi';
import { createRoot } from 'react-dom/client';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Layout, LayoutContent, LayoutHeader, LayoutPanel } from '@astryxdesign/core/Layout';
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Toolbar } from '@astryxdesign/core/Toolbar';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import {
  AppWindow,
  Braces,
  CircleQuestionMark,
  CodeXml,
  Columns3,
  Crosshair,
  Download,
  Lock,
  Hand,
  LayoutList,
  Maximize,
  Minus,
  MousePointer2,
  PanelLeft,
  PanelRight,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Ruler,
  Scaling,
  Search,
  Settings,
  Sparkles,
  SlidersHorizontal,
  Undo2,
  Wrench,
} from 'lucide-react';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './workbench.css';
import './viewport-controls.css';
import { Inspector, SaveHint, SelectionHeading } from './inspector.js';
import { useStyleScope, type StyleScope } from './inspector-source.js';
import { layerMoveTargets, useLayerReorder } from './layer-reorder.js';
import { LayerRow } from './layer-row.js';
import { CanvasEditing } from './canvas-editing.js';
import { InsertToolButtons } from './insert-tools.js';
import { MAX_CANVAS_ZOOM, MIN_CANVAS_ZOOM, useCanvasNavigation } from './canvas-navigation.js';
import type { MoveMode } from './canvas-move.js';
import { RulerGuides, type Guide } from './ruler-guides.js';
import { SourceDiff, StagedControls, type StagedReviewHandle } from './staged-controls.js';
import { CommandPalette, type CommandPaletteHandle } from './command-palette.js';
import { historyCommandBlock } from './editor-command-availability.js';
import { createEditorSession, type EditorSession } from './session.js';
import { type EditorSnapshot, type Layer } from './editor-model.js';
import {
  AnnotationCanvas,
  AnnotationPanel,
  AnnotationReview,
  InlineStyleReview,
  useAnnotations,
} from './annotations.js';
import { editorShortcut, type Annotation, type AnnotationAnchor } from '@tenaoshi/core';
import type { EditorConfig } from '../editor-html.js';

type Snapshot = EditorSnapshot;
type Panel = 'layers' | 'properties';
type RightTab = 'properties' | 'annotations';
type AnnotationCanvasProps = Pick<
  Parameters<typeof AnnotationCanvas>[0],
  'notes' | 'placing' | 'onPlace' | 'onSelect' | 'center'
>;

const darkMode = window.matchMedia('(prefers-color-scheme: dark)');
function subscribeTheme(fn: () => void) {
  darkMode.addEventListener('change', fn);
  return () => darkMode.removeEventListener('change', fn);
}
const compactLayout = window.matchMedia('(max-width: 840px)');
function subscribeToLayout(onChange: () => void) {
  compactLayout.addEventListener('change', onChange);
  return () => compactLayout.removeEventListener('change', onChange);
}
const isCompactLayout = () => compactLayout.matches;

function matchesLayers(nodes: Layer[], query: string): Layer[] {
  if (!query) return nodes;
  return nodes.flatMap((layer) => {
    const children = matchesLayers(layer.children, query);
    const label = [layer.name, layer.text, layer.className, layer.autoLayout && 'Auto layout']
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!children.length && !label.includes(query)) return [];
    return [layer.children.length ? { ...layer, children } : layer];
  });
}

function findBranch(layers: Layer[], target: string): string[] | null {
  for (const layer of layers) {
    if (layer.instanceId === target) return [];
    const branch = findBranch(layer.children, target);
    if (branch) return [layer.instanceId, ...branch];
  }
  return null;
}

function expandBranch(
  closed: Set<string>,
  branch: string[],
  layerKeys: ReadonlyMap<string, string>,
) {
  let next = closed;
  for (const id of branch) {
    const key = layerKeys.get(id);
    if (key === undefined || !next.has(key)) continue;
    if (next === closed) next = new Set(closed);
    next.delete(key);
  }
  return next;
}

function useLayerReveal(selectedId: string | undefined, query: string, revealed: boolean) {
  const scroll = useRef<HTMLDivElement>(null);
  const pointerSelection = useRef<{
    row: HTMLButtonElement;
    expires: number;
  }>(undefined);
  const pendingFocus = useRef<string>(undefined);
  function primaryRow() {
    return scroll.current?.querySelector<HTMLButtonElement>('.layer-select[data-primary="true"]');
  }
  function focusSelected(id: string) {
    if (!revealed || id !== selectedId) return;
    // No render is needed if the unfiltered row is already mounted.
    const row = !query && primaryRow();
    if (row) row.focus();
    else pendingFocus.current = id;
  }
  useLayoutEffect(() => {
    const id = pendingFocus.current;
    if (!id) return;
    pendingFocus.current = undefined;
    if (!query && revealed && selectedId === id) primaryRow()?.focus();
  });
  useEffect(() => {
    const row = primaryRow();
    const pointer = pointerSelection.current;
    pointerSelection.current = undefined;
    if (!row) return;
    if (
      pointer?.row !== row ||
      pointer.expires < performance.now() ||
      !revealed ||
      typeof IntersectionObserver === 'undefined'
    ) {
      row.scrollIntoView({ block: 'nearest' });
      return;
    }
    let active = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        observer.disconnect();
        if (!active || !row.isConnected || row.dataset.primary !== 'true') return;
        if (
          !entry?.isIntersecting ||
          entry.intersectionRatio < 1 ||
          !entry.boundingClientRect.width ||
          !entry.boundingClientRect.height
        )
          row.scrollIntoView({ block: 'nearest' });
      },
      { threshold: 1 },
    );
    observer.observe(row);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [selectedId, query, revealed]);

  // A filter or panel change invalidates visibility measured for the previous list.
  useLayoutEffect(() => {
    pointerSelection.current = undefined;
  }, [query, revealed]);
  const notePointer = useCallback((row: HTMLButtonElement | undefined) => {
    pointerSelection.current = row ? { row, expires: performance.now() + 250 } : undefined;
  }, []);
  return { scroll, notePointer, focusSelected };
}

function useLayerBranches(layers: Layer[], selectedId: string | undefined) {
  // Runtime instance IDs are random per document. Persist only authored locations
  // plus their occurrence, never the page text, route, or protection state.
  const layerKeys = useMemo(() => {
    const keys = new Map<string, string>();
    const counts = new Map<string, number>();
    function visit(nodes: Layer[]) {
      for (const node of nodes) {
        const occurrence = counts.get(node.id) ?? 0;
        counts.set(node.id, occurrence + 1);
        keys.set(node.instanceId, JSON.stringify([node.id, occurrence]));
        visit(node.children);
      }
    }
    visit(layers);
    return keys;
  }, [layers]);
  const [closed, setClosed] = useState<Set<string>>(() => new Set(workspace.closed));
  useEffect(() => remember({ closed: [...closed] }), [closed]);
  const [lastSelected, setLastSelected] = useState(selectedId);
  if (selectedId !== lastSelected) {
    setLastSelected(selectedId);
    if (selectedId && closed.size) {
      const branch = findBranch(layers, selectedId);
      if (branch) setClosed((previous) => expandBranch(previous, branch, layerKeys));
    }
  }
  const toggle = useCallback((id: string) => {
    setClosed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  function expandSelected(id: string) {
    const branch = findBranch(layers, id);
    if (!branch) return false;
    setClosed((previous) => expandBranch(previous, branch, layerKeys));
    return true;
  }
  return { layerKeys, closed, toggle, expandSelected };
}

function Layers({
  editor,
  snapshot,
  revealed,
}: {
  editor: EditorSession;
  snapshot: Snapshot;
  revealed: boolean;
}) {
  const t = useMessages();
  const language = useLanguage();

  const [search, setSearch] = useState('');
  const [showTools, setShowTools] = useState(false);

  const query = search.trim().toLowerCase();
  const selectedId = snapshot.selection?.instanceId;
  const { scroll, notePointer, focusSelected } = useLayerReveal(selectedId, query, revealed);
  const targets = useMemo(() => layerMoveTargets(snapshot.layers), [snapshot.layers]);
  const canReorder =
    !query &&
    revealed &&
    snapshot.connection === 'ready' &&
    !snapshot.interacting &&
    !snapshot.saving &&
    !snapshot.hasDraft;
  const reorder = useLayerReorder(editor, scroll, canReorder, targets);
  const { layerKeys, closed, toggle, expandSelected } = useLayerBranches(
    snapshot.layers,
    selectedId,
  );
  const results = useMemo(() => matchesLayers(snapshot.layers, query), [snapshot.layers, query]);
  const { protection, previewReady, saving } = snapshot;
  const { actions, dragged, drop } = reorder;
  const rows = useMemo(() => {
    const { locked, hidden, blocked, invisible } = protection;
    function render(nodes: Layer[], depth = 0) {
      return (
        <ul
          className="layer-list"
          role="list"
          data-branch={depth > 0 && depth <= 7}
          style={{ '--layer-depth': Math.min(depth, 7) } as CSSProperties}
        >
          {nodes.map((layer) => {
            const open = query || !closed.has(layerKeys.get(layer.instanceId)!);
            const id = layer.instanceId;
            const movable =
              canReorder && !blocked.has(id) && !invisible.has(id)
                ? targets.get(layer.instanceId)
                : undefined;
            const peers = movable && movable.peers.length > 1 ? movable.peers : undefined;
            return (
              <li key={id}>
                <LayerRow
                  editor={editor}
                  layer={layer}
                  language={language}
                  layerKey={layerKeys.get(id)!}
                  depth={depth}
                  open={!!open}
                  filtering={!!query}
                  locked={locked.has(id)}
                  hidden={hidden.has(id)}
                  blocked={blocked.has(id)}
                  invisible={invisible.has(id)}
                  previewReady={previewReady}
                  saving={saving}
                  movable={!!movable}
                  peers={peers}
                  notePointer={notePointer}
                  toggle={toggle}
                  reorder={actions}
                  dragging={dragged !== null}
                  dragged={dragged === id}
                  drop={drop?.id === id ? drop.position : undefined}
                />
                {open && layer.children.length > 0 && render(layer.children, depth + 1)}
              </li>
            );
          })}
        </ul>
      );
    }

    return results.length ? render(results) : null;
  }, [
    actions,
    canReorder,
    closed,
    dragged,
    drop,
    editor,
    language,
    layerKeys,
    notePointer,
    previewReady,
    protection,
    query,
    results,
    saving,
    targets,
    toggle,
  ]);
  return (
    <>
      <div className="panel-header">
        <h2>{t('Layers')}</h2>
        {snapshot.selection && selectedId && layerKeys.has(selectedId) && (
          <button
            type="button"
            className="layer-current"
            title={t('Find selected layer')}
            aria-label={
              t('Find selected layer') + ' · ' + (snapshot.selection.text || snapshot.selection.tag)
            }
            onClick={() => {
              if (!expandSelected(selectedId)) return;
              setSearch('');
              focusSelected(selectedId);
            }}
          >
            <Icon icon={Crosshair} size="sm" />
          </button>
        )}
        <details className="layer-options">
          <summary aria-label={t('Layer options')} title={t('Layer options')}>
            <Icon icon={SlidersHorizontal} size="sm" />
          </summary>
          <label>
            <input
              type="checkbox"
              checked={showTools}
              onChange={(e) => setShowTools(e.target.checked)}
            />
            {t('Always show lock and visibility controls')}
          </label>
        </details>
      </div>
      <div className="layer-search">
        <TextInput
          label={t('Filter layers')}
          isLabelHidden
          type="search"
          size="sm"
          width="100%"
          startIcon={Search}
          placeholder={t('Filter layers')}
          value={search}
          onChange={setSearch}
          hasClear
        />
      </div>
      <div
        className="layer-scroll"
        data-show-tools={showTools}
        ref={scroll}
        aria-label={t('Canvas layers')}
      >
        {[...snapshot.protection.deepLocks].map(([id, label]) => (
          <button
            type="button"
            key={id}
            className="nested-unlock"
            disabled={snapshot.saving}
            onClick={() => editor.toggleLayer(id, 'locked')}
          >
            <Icon icon={Lock} size="xsm" aria-hidden="true" />
            <span>Unlock nested layer {label}</span>
          </button>
        ))}
        {rows ?? (
          <p className="panel-message">
            {snapshot.previewReady
              ? query
                ? t('No matching layers')
                : t('No layers available')
              : t('Loading preview…')}
          </p>
        )}
      </div>
    </>
  );
}

const moveModes = [
  { value: 'auto', label: 'Auto move' },
  { value: 'absolute', label: 'Absolute move' },
];

type CanvasProps = {
  ref: Ref<{ openPage(path: string): boolean }>;
  editor: EditorSession;
  layout: PageLayout | null;
  setLayout: (next: PageLayout | null) => void;
  viewport: EditorConfig['viewport'];
  snapshot: Snapshot;
  styleScope: StyleScope;
  annotations?: AnnotationCanvasProps;
  sizing: ReturnType<typeof useCanvasViewport>;
  split: PreviewSplit;
  setSplit: (next: PreviewSplit) => void;
  compact: boolean;
  livePreviewControl: ReactNode;
};
function useCanvasViewport(viewport: EditorConfig['viewport'], layout: PageLayout | null) {
  const activePage = layout?.pages[layout.active];
  const [sizes, setSizes] = useState(() => workspace.sizes ?? []);
  const presets = useMemo(() => [...viewportPresets, ...sizes], [sizes]);
  const [preset, setPreset] = useState(
    () => sizes.find((p) => p.value === workspace.selectedSize) ?? viewportPresets[0],
  );
  const [customWidth, setCustomWidth] = useState<number | null>(null);
  const [rotated, rotate] = useState(false);
  function syncSizes() {
    const latest = latestSizes();
    setSizes(latest);
    if (!preset.value.startsWith('saved-')) return;
    const next = latest.find((p) => p.value === preset.value) ?? viewportPresets[0];
    if (
      next.width === preset.width &&
      next.height === preset.height &&
      next.label === preset.label &&
      next.value === preset.value
    )
      return;
    setPreset(next);
    if (next.value !== preset.value) rotate(false);
  }
  const syncObservedSizes = useEffectEvent(syncSizes);
  useEffect(() => observeSizes(() => syncObservedSizes()), []);
  const baseWidth =
    preset.width ?? (preset.value === 'custom' ? (customWidth ?? viewport.width) : viewport.width);
  const baseHeight = preset.height ?? viewport.height;
  const width = activePage?.width ?? (rotated ? baseHeight : baseWidth);
  const height =
    activePage?.height ?? (layout ? viewport.height : rotated ? baseWidth : baseHeight);
  const activeValue = layout ? String(layout.active) : preset.value;
  return {
    sizes,
    setSizes,
    presets,
    preset,
    setPreset,
    customWidth,
    setCustomWidth,
    rotated,
    rotate,
    syncSizes,
    baseWidth,
    width,
    height,
    activePage,
    activeValue,
  };
}

function useBoardExport(
  editor: EditorSession,
  snapshot: Snapshot,
  frame: React.RefObject<HTMLIFrameElement | null>,
  scene: React.RefObject<HTMLDivElement | null>,
  width: number,
  height: number,
  board: string,
  boardName: string,
) {
  const [baselines, dispatchBoard] = useReducer(updateBaselines, []);
  const [exporting, setExporting] = useState(false);
  const exportDialog = useRef<HTMLDialogElement>(null);
  const [image, setImage] = useState<{
    url: string;
    target: string;
    boardKey?: string;
    boardLabel?: string;
  }>();

  const [exportError, setExportError] = useState('');
  async function savePng(selected: boolean) {
    const el = frame.current;
    const rect = selected ? snapshot.selection?.rect : undefined;
    if (!el || (selected && !rect)) return;
    setExporting(true);
    setExportError('');
    setImage(undefined);
    const mask = (active: boolean) =>
      el.contentWindow?.postMessage(
        { type: 'tenaoshi:export-mask', active },
        new URL(editor.previewUrl).origin,
      );
    let reloaded = false;
    const markReload = () => {
      reloaded = true;
    };
    el.addEventListener('load', markReload);
    mask(true);
    try {
      const box = el.getBoundingClientRect(),
        area = scene.current!.getBoundingClientRect();
      if (
        box.left < area.left ||
        box.top < area.top ||
        box.right > area.right ||
        box.bottom > area.bottom
      )
        throw new Error('Fit the board in the canvas first.');
      const url = await captureBoard(el, { width, height, rect: rect ?? undefined });
      const current = editor.getSnapshot();
      const bounds = el.getBoundingClientRect();
      if (
        reloaded ||
        !current.previewReady ||
        current.previewPath !== snapshot.previewPath ||
        current.previewSuffix !== snapshot.previewSuffix ||
        el !== frame.current ||
        boardExtent(bounds.width) !== boardExtent(box.width) ||
        boardExtent(bounds.height) !== boardExtent(box.height) ||
        (selected &&
          (current.selectedIds.length !== 1 ||
            current.selection?.instanceId !== snapshot.selection?.instanceId ||
            JSON.stringify(current.selection?.rect) !== JSON.stringify(rect))) ||
        el.clientWidth !== width ||
        el.clientHeight !== height
      )
        throw new Error('Preview changed. Capture again.');
      setImage({
        url,
        target: selected ? 'Selection' : 'Board',
        boardLabel: selected
          ? undefined
          : [
              boardName,
              current.previewPath + (current.previewSuffix ?? ''),
              width + ' × ' + height,
              Math.round((bounds.width / width) * 100) + '%',
            ].join(' · '),
        boardKey: selected
          ? undefined
          : boardCaptureKey({
              board,
              path: current.previewPath,
              suffix: current.previewSuffix,
              width,
              height,
              displayWidth: bounds.width,
              displayHeight: bounds.height,
            }),
      });
    } catch (e) {
      setExportError(e instanceof Error ? e.message : String(e));
    } finally {
      el.removeEventListener('load', markReload);
      mask(false);
      setExporting(false);
      exportDialog.current?.showModal();
    }
  }
  return {
    baselines,
    dispatchBoard,
    exportDialog,
    image,
    setImage,
    exportError,
    exporting,
    savePng,
  };
}

function useCanvas({
  ref,
  layout,
  setLayout,
  editor,
  viewport,
  snapshot,
  annotations,
  sizing,
  styleScope,
  split,
  setSplit,
  compact,
  livePreviewControl,
}: CanvasProps) {
  const t = useMessages();
  const {
    sizes,
    setSizes,
    presets,
    preset,
    setPreset,
    customWidth,
    setCustomWidth,
    rotate,
    width,
    height,
  } = sizing;
  const [widthDraft, setWidthDraft] = useState<string | null>(null);
  const [widthError, setWidthError] = useState(false);
  const scene = useRef<HTMLDivElement>(null);
  const artboard = useRef<HTMLDivElement>(null);
  const [labelHost, setLabelHost] = useState<HTMLDivElement | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [sceneSize, setSceneSize] = useState<{ width: number; height: number } | null>(null);
  const compareWidths = !compact && split !== 'single';
  const verticalComparison = compareWidths && split === 'vertical' && !layout;
  const [configure, setConfigure] = useState(false);
  const comparing = !!layout || compareWidths;
  const [manageSizes, setManageSizes] = useState(false);
  const [rulers, setRulers] = useState(true);
  const [moveMode, setMoveMode] = useState<MoveMode>('auto');
  const [guides, setGuides] = useState<Guide[]>([]);
  const showRulers = rulers && !snapshot.interacting;
  const { boards, positions, totalWidth, totalHeight, gaps } = canvasGeometry(
    editor.previewUrl,
    snapshot,
    layout,
    viewport,
    sizing,
    compareWidths,
    verticalComparison,
  );
  const [schemeWarnings, setSchemeWarnings] = useState<Record<number, string>>({});
  function checkScheme(el: HTMLIFrameElement, index: number, scheme?: BoardScheme) {
    if (!scheme || scheme === 'system') return;
    let reason = '';
    try {
      if (!el.contentWindow?.matchMedia('(prefers-color-scheme: ' + scheme + ')').matches)
        reason = 'This browser did not apply the requested color preference.';
    } catch {
      reason = 'The preview origin prevents checking the color preference.';
    }
    setSchemeWarnings((previous) => ({ ...previous, [index]: reason }));
  }
  const [boardRevision, setBoardRevision] = useState(0);
  const activeUrl =
    snapshot.previewReload?.url ?? (layout ? boards[layout.active].url : editor.previewUrl);
  function applyLayout(next: PageLayout | null, fit = true) {
    if (busy) return;
    // In-frame navigation can leave the configured src unchanged. Reopen it
    // even if the app did not report its new location to the bridge.
    editor.resetBoard();
    setSchemeWarnings({});
    setBoardRevision((revision) => revision + 1);
    setConfigure(false);
    setLayout(next);
    remember({ pageLayout: next });
    if (fit) navigation.fit();
  }
  const activeGuides = useMemo(
    () => guides.filter((guide) => guide.position <= (guide.axis === 'x' ? width : height)),
    [guides, width, height],
  );
  const fitScale = sceneSize
    ? Math.min(
        1,
        Math.max(
          0.1,
          Math.min(
            (sceneSize.width - 48 - (verticalComparison ? 0 : gaps)) / totalWidth,
            (sceneSize.height - 132 - (verticalComparison ? gaps + 24 * (boards.length - 1) : 0)) /
              totalHeight,
          ),
        ),
      )
    : 1;
  const navigation = useCanvasNavigation({
    drafts: editor.drafts,
    scene,
    artboard,
    frame,
    sceneSize,
    fitScale,
    previewUrl: editor.previewUrl,
    getPreviewDocument: () => editor.getSnapshot().previewDocumentId,
    interacting: snapshot.interacting,
    placing: !!snapshot.insertTool,
    selection: snapshot.selection?.rect,
    multiple: snapshot.selectedIds.length > 1,
    select: () => editor.setInteractionMode(false),
  });
  const { scale } = navigation;
  const attachFrame = useCallback(
    (element: HTMLIFrameElement | null) => {
      frame.current = element;
      editor.attachFrame(element);
    },
    [editor],
  );

  useLayoutEffect(
    () =>
      editor.attachComparisonFrames(() =>
        Array.from(
          scene.current?.querySelectorAll<HTMLIFrameElement>('[data-comparison-preview]') ?? [],
        ),
      ),
    [editor],
  );

  useEffect(() => {
    if (!scene.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSceneSize({ width, height });
    });
    observer.observe(scene.current);
    return () => observer.disconnect();
  }, []);

  function changePreset(value: string) {
    const nextPreset = presets.find((option) => option.value === value);
    if (!nextPreset || nextPreset === preset) return;
    activatePreset(nextPreset, sizes);
  }

  function activatePreset(nextPreset: typeof preset, nextSizes: typeof sizes) {
    setManageSizes(false);
    setSizes(nextSizes);
    // Removing a different size should leave the live canvas untouched.
    if (nextPreset === preset) return;
    remember({
      selectedSize: nextSizes.some((p) => p.value === nextPreset.value) ? nextPreset.value : null,
    });
    if (nextPreset.value === 'custom' && customWidth === null) {
      setCustomWidth(Math.max(minCustomWidth, Math.min(maxCustomWidth, width)));
    }
    if (comparing) navigation.fit();
    rotate(false);
    setPreset(nextPreset);
    setWidthDraft(null);
    setWidthError(false);
  }

  const boardExport = useBoardExport(
    editor,
    snapshot,
    frame,
    scene,
    width,
    height,
    JSON.stringify([
      sizing.activeValue,
      sizing.activePage?.path,
      sizing.activePage?.scheme,
      sizing.rotated,
    ]),
    sizing.activePage
      ? [Number(sizing.activeValue) + 1, sizing.activePage.scheme].filter(Boolean).join(' · ')
      : sizing.activeValue,
  );
  const busy = snapshot.saving || snapshot.hasDraft || boardExport.exporting || !!snapshot.direct;
  useImperativeHandle(ref, () => ({
    openPage(path) {
      if (busy) return false;
      const index = layout?.pages.findIndex((page) => normalizePagePath(page.path) === path) ?? -1;
      if (layout && index >= 0 && index !== layout.active) {
        applyLayout({ ...layout, active: index }, false);
        return true;
      }
      return editor.openAnnotationPath(path) === true;
    },
  }));
  function position(index: number): CSSProperties {
    const point = positions[index];
    if (!point) return {};
    return {
      position: 'absolute',
      left: 'calc(var(--canvas-gutter-x, 0px) + 24px + ' + point.x * scale + 'px)',
      top: 'calc(var(--canvas-gutter-y, 0px) + 24px + ' + point.y * scale + 'px)',
    };
  }
  function place(next: PageLayout, fit = false) {
    if (busy) return;
    if (fit) navigation.fit();
    else navigation.holdScale();
    setLayout(next);
    remember({ pageLayout: next });
  }
  function moveControl(index: number) {
    if (!layout) return null;
    return (
      <BoardMove
        index={index}
        point={positions[index]}
        scale={scale}
        disabled={busy}
        commit={(point) =>
          place({
            ...layout,
            pages: layout.pages.map((page, i) => {
              const { x, y } = i === index ? point : positions[i];
              return { ...page, x, y };
            }),
          })
        }
      />
    );
  }
  function commitWidth() {
    if (widthDraft === null) return;
    const input = widthDraft.trim();
    const pixels = Number(input);
    if (!/^\d+$/.test(input) || pixels < minCustomWidth || pixels > maxCustomWidth) {
      setWidthError(true);
      return;
    }
    setCustomWidth(pixels);
    setWidthDraft(null);
    setWidthError(false);
  }

  return {
    ...sizing,
    ...boardExport,
    t,
    layout,
    editor,
    snapshot,
    annotations,
    styleScope,
    setSplit,
    compact,
    livePreviewControl,
    scene,
    artboard,
    labelHost,
    setLabelHost,
    sceneSize,
    compareWidths,
    verticalComparison,
    configure,
    setConfigure,
    comparing,
    manageSizes,
    setManageSizes,
    setRulers,
    moveMode,
    setMoveMode,
    guides,
    setGuides,
    showRulers,
    boards,
    positions,
    totalWidth,
    totalHeight,
    schemeWarnings,
    checkScheme,
    boardRevision,
    activeUrl,
    applyLayout,
    activeGuides,
    navigation,
    scale,
    attachFrame,
    changePreset,
    activatePreset,
    busy,
    place,
    position,
    moveControl,
    commitWidth,
    widthDraft,
    setWidthDraft,
    widthError,
    setWidthError,
  };
}

type CanvasModel = ReturnType<typeof useCanvas>;

function ViewportFields({ model }: { model: CanvasModel }) {
  const {
    t,
    navigation,
    changePreset,
    commitWidth,
    presets,
    preset,
    widthDraft,
    setWidthDraft,
    widthError,
    setWidthError,
    rotated,
    rotate,
    baseWidth,
    width,
    height,
  } = model;
  return (
    <>
      <Selector
        label={t('Viewport')}
        isLabelHidden
        size="sm"
        width={104}
        options={presets}
        value={preset.value}
        onChange={changePreset}
      />
      {preset.value === 'custom' && (
        <TextInput
          label={rotated ? t('Viewport height') : t('Viewport width')}
          isLabelHidden
          size="sm"
          width={100}
          inputMode="numeric"
          value={widthDraft ?? String(baseWidth)}
          onChange={(value) => {
            setWidthDraft(value);
            setWidthError(false);
          }}
          onEnter={commitWidth}
          onBlur={commitWidth}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setWidthDraft(null);
              setWidthError(false);
            }
          }}
          status={
            widthError
              ? { type: 'error', message: `Enter ${minCustomWidth}–${maxCustomWidth} px.` }
              : undefined
          }
          statusVariant="tooltip"
        />
      )}
      <button
        type="button"
        className="viewport-rotate"
        aria-label={t('Rotate viewport')}
        aria-describedby="viewport-explanation"
        title={t('Rotate viewport')}
        onClick={() => {
          rotate(!rotated);
          navigation.fit();
        }}
      >
        {width} × {height}
        <Icon icon={RotateCcw} size="xsm" />
      </button>
    </>
  );
}

function BoardMenu({ model }: { model: CanvasModel }) {
  const { t, layout, setConfigure, setManageSizes, busy, place, syncSizes } = model;
  return (
    <ToolbarMenu label={t('Board settings')} icon={AppWindow}>
      {!layout && (
        <MenuItem
          icon={Scaling}
          label={t('Viewport sizes')}
          disabled={busy}
          onClick={() => {
            syncSizes();
            setManageSizes(true);
          }}
        />
      )}
      <MenuItem
        icon={AppWindow}
        label={t('Page boards')}
        disabled={busy}
        aria-pressed={!!layout}
        onClick={() => setConfigure(true)}
      />
      {layout && (
        <MenuItem
          icon={RotateCcw}
          label={t('Reset positions')}
          disabled={busy}
          onClick={() =>
            place(
              {
                ...layout,
                pages: layout.pages.map((page) => ({ ...page, x: undefined, y: undefined })),
              },
              true,
            )
          }
        />
      )}
      {!layout && (
        <p id="viewport-explanation" className="toolbar-menu-note">
          {t(
            'Sizes are in CSS pixels. Rotating swaps width and height. This does not emulate hardware, touch, pixel density or the browser user agent. In Custom mode the original width becomes the height after rotation.',
          )}
        </p>
      )}
    </ToolbarMenu>
  );
}

function ExportMenu({ model }: { model: CanvasModel }) {
  const { t, snapshot, exporting, savePng } = model;
  return (
    <ToolbarMenu label={t('Export')} icon={Download}>
      <MenuItem
        icon={AppWindow}
        label={t('Export board')}
        disabled={exporting || !snapshot.previewReady}
        onClick={() => void savePng(false)}
      />
      <MenuItem
        icon={MousePointer2}
        label={t('Export selection')}
        disabled={exporting || snapshot.selectedIds.length !== 1 || !snapshot.selection?.rect}
        onClick={() => void savePng(true)}
      />
    </ToolbarMenu>
  );
}

function CanvasControls({ model }: { model: CanvasModel }) {
  const {
    t,
    layout,
    snapshot,
    setSplit,
    compact,
    livePreviewControl,
    compareWidths,
    configure,
    setConfigure,
    manageSizes,
    setManageSizes,
    setRulers,
    moveMode,
    setMoveMode,
    showRulers,
    schemeWarnings,
    applyLayout,
    navigation,
    activatePreset,
    exportDialog,
    image,
    setImage,
    exportError,
    busy,
    sizes,
    preset,
    width,
    height,
  } = model;
  return (
    <>
      <dialog
        ref={exportDialog}
        className="staged-dialog"
        aria-label={t('Export image')}
        onClose={() => setImage(undefined)}
      >
        {image ? (
          <LocalExport
            {...image}
            baselines={model.baselines}
            dispatchBoard={model.dispatchBoard}
            close={() => exportDialog.current?.close()}
          />
        ) : (
          <header>
            <p role="alert">{detailError(exportError)}</p>
            <button onClick={() => exportDialog.current?.close()}>{t('Close')}</button>
          </header>
        )}
      </dialog>
      {manageSizes && (
        <ViewportSizes
          sizes={sizes}
          current={preset}
          width={width}
          height={height}
          close={() => setManageSizes(false)}
          apply={(next, selected) => activatePreset(selected, next)}
        />
      )}
      {configure && (
        <PageBoards
          layout={layout}
          path={snapshot.previewPath}
          width={width}
          height={height}
          busy={busy}
          apply={applyLayout}
          cancel={() => setConfigure(false)}
        />
      )}
      <div className="viewport-controls" role="group" aria-label={t('Preview viewport')}>
        <div className="viewport-group">
          {!layout && <ViewportFields model={model} />}
          <BoardMenu model={model} />
          <IconButton
            isDisabled={!!layout || compact}
            label={t('Compare viewports')}
            tooltip={t('Compare Desktop, Tablet and Mobile')}
            size="sm"
            variant="ghost"
            aria-pressed={compareWidths}
            icon={<Icon icon={Columns3} size="sm" />}
            onClick={() => {
              navigation.fit();
              setSplit(compareWidths ? 'single' : 'horizontal');
            }}
          />
        </div>
        <div className="viewport-group">
          <Selector
            label={t('Move mode')}
            isLabelHidden
            size="sm"
            width={120}
            options={moveModes.map(({ value, label }) => ({ value, label: t(label) }))}
            value={moveMode}
            onChange={(mode) => setMoveMode(mode === 'absolute' ? 'absolute' : 'auto')}
          />
          <IconButton
            label={t('Rulers and guides')}
            tooltip={t('Toggle rulers and guides')}
            size="sm"
            variant="ghost"
            isDisabled={snapshot.interacting}
            aria-pressed={showRulers}
            icon={<Icon icon={Ruler} size="sm" />}
            onClick={() => setRulers((previous) => !previous)}
          />
          {livePreviewControl}
          <ExportMenu model={model} />
        </div>
        {layout &&
          Object.entries(schemeWarnings).map(
            ([index, reason]) =>
              reason && (
                <span key={index} className="viewport-warning" role="status">
                  Board {Number(index) + 1} · {reason}
                </span>
              ),
          )}
      </div>
    </>
  );
}

function CanvasStage({ model }: { model: CanvasModel }) {
  const {
    t,
    layout,
    editor,
    snapshot,
    annotations,
    styleScope,
    scene,
    artboard,
    labelHost,
    setLabelHost,
    sceneSize,
    verticalComparison,
    comparing,
    moveMode,
    guides,
    setGuides,
    showRulers,
    boards,
    totalWidth,
    totalHeight,
    checkScheme,
    boardRevision,
    activeUrl,
    activeGuides,
    navigation,
    scale,
    attachFrame,
    position,
    width,
    height,
    activePage,
    activeValue,
  } = model;
  return (
    <div className="canvas-view" data-rulers={showRulers}>
      <div
        className="canvas-scroll"
        ref={scene}
        data-pan={navigation.canPan}
        data-panning={navigation.dragging}
        onPointerDownCapture={navigation.startPan}
        onPointerMove={navigation.movePan}
        onPointerUp={navigation.endPan}
        onPointerCancel={navigation.endPan}
        onLostPointerCapture={navigation.endPan}
      >
        <div
          className="canvas-stage"
          data-comparing={comparing}
          data-stacked={verticalComparison}
          data-pages={!!layout}
          style={
            sceneSize
              ? ({
                  gap: comparing ? boardGap : undefined,
                  '--canvas-gutter-x': `${sceneSize.width}px`,
                  '--canvas-gutter-y': `${sceneSize.height}px`,
                } as CSSProperties)
              : undefined
          }
        >
          <div
            className="artboard-group"
            data-editing={comparing}
            style={{
              width: width * scale,
              ...position(layout?.active ?? -1),
              order: boards.find((board) => board.value === activeValue)?.order,
            }}
          >
            <ActiveBoardLabel model={model} />
            <div className="artboard-frame" ref={artboard}>
              <Card
                className="artboard"
                padding={0}
                elevation="med"
                variant="transparent"
                height={height * scale}
                width="100%"
              >
                <iframe
                  ref={attachFrame}
                  onLoad={(e) => {
                    editor.verifyPreview();
                    if (layout) checkScheme(e.currentTarget, layout.active, activePage?.scheme);
                  }}
                  key={boardRevision + ':' + (snapshot.previewReload?.revision ?? 0)}
                  sandbox={previewSandbox(activeUrl)}
                  src={activeUrl}
                  title="App preview"
                  style={{
                    width,
                    height,
                    colorScheme: activePage?.scheme === 'system' ? undefined : activePage?.scheme,
                    transform: `scale(${scale})`,
                  }}
                />
                <CanvasEditing
                  labelHost={labelHost}
                  editor={editor}
                  snapshot={snapshot}
                  scale={scale}
                  viewportWidth={width}
                  viewportHeight={height}
                  moveMode={moveMode}
                  styleScope={styleScope}
                  guides={showRulers ? activeGuides : undefined}
                />
                {annotations && snapshot.previewReady && !snapshot.interacting && (
                  <AnnotationCanvas
                    {...annotations}
                    route={snapshot.previewPath}
                    scroll={snapshot.previewScroll}
                    width={width}
                    height={height}
                    scale={scale}
                  />
                )}
                {!snapshot.previewReady && (
                  <p className="canvas-loading" role="status">
                    {snapshot.previewRetrying ? t('Reconnecting preview…') : t('Loading preview…')}
                  </p>
                )}
              </Card>
              <div ref={setLabelHost} className="canvas-label-host" aria-hidden="true" />
            </div>
          </div>
          <ComparisonBoards model={model} />
          {layout && (
            <div
              aria-hidden="true"
              style={{
                width: totalWidth * scale,
                height: totalHeight * scale + 24,
                flex: 'none',
              }}
            />
          )}
        </div>
      </div>
      {showRulers && (
        <RulerGuides
          scene={scene}
          artboard={artboard}
          width={width}
          height={height}
          scale={scale}
          selection={snapshot.selectedIds.length === 1 ? snapshot.selection?.rect : null}
          guides={guides}
          onChange={setGuides}
        />
      )}
    </div>
  );
}

function CanvasDock({ model }: { model: CanvasModel }) {
  const { t, editor, snapshot, navigation, scale } = model;
  return (
    <Card className="canvas-dock" padding={1} elevation="high">
      <Toolbar
        label={t('Canvas tools')}
        size="sm"
        startContent={
          <div className="canvas-tools">
            <IconButton
              label={t('Select')}
              tooltip={t('Select layers (V)')}
              variant="ghost"
              aria-keyshortcuts="V"
              isDisabled={!snapshot.previewReady}
              aria-pressed={!snapshot.interacting && !navigation.hand && !snapshot.insertTool}
              icon={<Icon icon={MousePointer2} size="sm" />}
              onClick={navigation.selectTool}
            />
            <IconButton
              label={t('Hand tool')}
              tooltip={t('Hand tool (H)')}
              variant="ghost"
              aria-keyshortcuts="H"
              isDisabled={!snapshot.previewReady}
              aria-pressed={!snapshot.interacting && navigation.hand}
              icon={<Icon icon={Hand} size="sm" />}
              onClick={navigation.handTool}
            />
            <span className="tool-divider" aria-hidden="true" />
            <InsertToolButtons editor={editor} snapshot={snapshot} />
            <span className="tool-divider" aria-hidden="true" />
            <IconButton
              label={t('Preview')}
              tooltip={t('Interact with the live page')}
              variant="ghost"
              isDisabled={!snapshot.previewReady}
              aria-pressed={snapshot.interacting}
              icon={<Icon icon={Play} size="sm" />}
              onClick={() => editor.setInteractionMode(true)}
            />
            <IconButton
              label={t('Add auto layout')}
              tooltip={t('Add auto layout (Shift+A)')}
              variant="ghost"
              aria-keyshortcuts="Shift+A"
              isDisabled={
                !snapshot.sourceReady ||
                snapshot.saving ||
                snapshot.interacting ||
                snapshot.hasDraft
              }
              icon={<Icon icon={LayoutList} size="sm" />}
              onClick={() => void editor.addAutoLayout()}
            />
            <span className="tool-divider" aria-hidden="true" />
            <IconButton
              label={t('Zoom out')}
              tooltip={t('Zoom out')}
              variant="ghost"
              isDisabled={scale <= MIN_CANVAS_ZOOM}
              icon={<Icon icon={Minus} size="sm" />}
              onClick={() => navigation.stepZoom(-1)}
            />
            <output aria-label={t('Zoom')}>{Math.round(scale * 100)}%</output>
            <IconButton
              label={t('Zoom in')}
              tooltip={t('Zoom in')}
              variant="ghost"
              isDisabled={scale >= MAX_CANVAS_ZOOM}
              icon={<Icon icon={Plus} size="sm" />}
              onClick={() => navigation.stepZoom(1)}
            />
            <IconButton
              label={t('Fit')}
              tooltip={t('Fit page to canvas')}
              variant="ghost"
              icon={<Icon icon={Maximize} size="sm" />}
              aria-keyshortcuts="Shift+1"
              onClick={navigation.fit}
            />
          </div>
        }
      />
    </Card>
  );
}

function Canvas(props: CanvasProps) {
  const model = useCanvas(props);
  const { t, exporting, snapshot } = model;
  return (
    <LayoutContent
      className={
        exporting ? 'canvas canvas-with-viewport exporting' : 'canvas canvas-with-viewport'
      }
      padding={0}
      isScrollable={false}
      role="main"
      label={t('Canvas')}
    >
      <CanvasControls model={model} />
      <CanvasStage model={model} />
      {snapshot.actionError && (
        <p className="canvas-error" role="alert">
          {notice(snapshot.actionError)}
        </p>
      )}
      <CanvasDock model={model} />
    </LayoutContent>
  );
}

function canRestoreHistory(
  snapshot: Snapshot,
  result?: import('@tenaoshi/core').SourcePreviewResult,
) {
  return (
    !!result &&
    (result.success || result.code === 'PREVIEW_LIMIT') &&
    snapshot.connection === 'ready' &&
    !snapshot.saving &&
    !snapshot.hasDraft &&
    !snapshot.interacting &&
    snapshot.previewReady
  );
}

function HistoryRestore({
  editor,
  snapshot,
  target,
  result,
}: {
  editor: EditorSession;
  snapshot: Snapshot;
  target: string;
  result?: import('@tenaoshi/core').SourcePreviewResult;
}) {
  const t = useMessages();
  const { stack, currentIndex } = snapshot.history ?? { stack: [], currentIndex: -1 };
  const index = target === 'start' ? -1 : stack.findIndex((entry) => entry.id === target);
  if ((target !== 'start' && index < 0) || index === currentIndex) return null;
  const between = stack.slice(Math.min(index, currentIndex) + 1, Math.max(index, currentIndex) + 1);
  if (!between.length) return null;
  return (
    <>
      <p>
        {index < currentIndex ? t('Undo') : t('Redo')} {between.length} steps ·{' '}
        {[...new Set(between.flatMap((e) => e.diffs.map((d) => d.file)))].join(', ')}
      </p>
      {result ? (
        result.success ? (
          <SourceDiff files={result.files} />
        ) : (
          <p role="alert">
            {result.error} Review affected files in your code editor before restoring.
          </p>
        )
      ) : (
        <p role="status">{t('Preparing restore diff…')}</p>
      )}
      <button
        disabled={!canRestoreHistory(snapshot, result)}
        onClick={() => void editor.changeHistory(index < currentIndex ? 'undo' : 'redo', index)}
      >
        {t('Restore selected point')}{' '}
      </button>
    </>
  );
}

function HistoryPanel({ editor, snapshot }: { editor: EditorSession; snapshot: Snapshot }) {
  const t = useMessages();

  const { stack, currentIndex } = snapshot.history ?? { stack: [], currentIndex: -1 };
  const [open, setOpen] = useState(false);
  const draft = useSyncExternalStore(editor.staged.subscribe, editor.staged.getSnapshot);
  useEffect(() => {
    if (
      !open ||
      !draft.count ||
      draft.applying ||
      draft.review.status !== 'idle' ||
      snapshot.connection !== 'ready'
    )
      return;
    const timer = setTimeout(() => void editor.staged.review(), 150);
    return () => clearTimeout(timer);
  }, [open, draft, editor, snapshot.connection]);
  const [point, choose] = useState<{
    target: string;
    revision: string;
    result?: import('@tenaoshi/core').SourcePreviewResult;
  }>();
  const target = point?.revision === snapshot.history?.revision ? point?.target : undefined;
  async function review(target: string, index: number) {
    const revision = snapshot.history?.revision;
    if (!revision) return;
    const request = { target, revision };
    choose(request);
    if (index === currentIndex) return;
    const result = await editor
      .previewHistory(index, revision)
      .catch((error) => ({ success: false as const, error: String(error) }));
    choose((current) => (current === request ? { ...request, result } : current));
  }
  return (
    <details className="session-history" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('History')}</summary>
      <section aria-label={t('Session history')}>
        <button disabled={snapshot.saving || snapshot.hasDraft} onClick={resetWorkspace}>
          {t('Reset workspace and reload')}{' '}
        </button>
        {snapshot.historyNotice && <p role="status">{notice(snapshot.historyNotice)}</p>}
        {draft.count > 0 && (
          <div aria-label={t('Unapplied draft')}>
            <strong>{t('Staged · not saved')}</strong>
            {draft.review.status === 'ready' ? (
              <SourceDiff files={draft.review.files} />
            ) : draft.review.status === 'error' ? (
              <p role="alert">{notice(draft.review.error)}</p>
            ) : (
              <p>{t('Preparing staged diff…')}</p>
            )}
          </div>
        )}
        <strong>{t('Last saved changes')}</strong>
        {snapshot.recent === null ? (
          <p>{t('Last saved diff exceeds the preview limit.')}</p>
        ) : snapshot.recent?.length ? (
          <SourceDiff files={snapshot.recent} />
        ) : null}
        {[undefined, ...stack].map((entry, i) => (
          <button
            key={entry?.id ?? 'start'}
            type="button"
            aria-current={i - 1 === currentIndex ? 'step' : undefined}
            aria-pressed={target === (entry?.id ?? 'start')}
            onClick={() => void review(entry?.id ?? 'start', i - 1)}
          >
            {i - 1 === currentIndex ? '● ' : ''}
            {entry?.description ?? t('Start of available history')}
            <small>{entry?.diffs.map((d) => d.file).join(', ')}</small>
          </button>
        ))}
        {target !== undefined && (
          <HistoryRestore
            editor={editor}
            snapshot={snapshot}
            target={target}
            result={point?.result}
          />
        )}
        {snapshot.actionError && <p role="alert">{notice(snapshot.actionError)}</p>}
      </section>
    </details>
  );
}

function revealAnnotation(editor: EditorSession, note: Annotation, viewportWidth: number) {
  const layer = note.anchor.source && editor.findAnnotationLayer(note.anchor.source);
  if (layer) editor.select(layer);
  else
    editor.scrollToAnnotationPoint({
      x: (note.anchor.x * viewportWidth) / note.anchor.viewportWidth,
      y: note.anchor.y,
    });
}

function useAnnotationPanel(
  editor: EditorSession,
  config: EditorConfig,
  snapshot: Snapshot,
  previewViewport: { width: number; height: number },
  compact: boolean,
  setCompactPanel: React.Dispatch<React.SetStateAction<Panel | null>>,
  setPanels: React.Dispatch<React.SetStateAction<Record<Panel, boolean>>>,
) {
  const [rightTab, setRightTab] = useState<RightTab>('properties');
  const [placing, setPlacing] = useState(false);
  const capturing = useRef(false);
  const pendingAnnotationJump = useRef<string | undefined>(undefined);
  const [watchingSource, setWatchingSource] = useState(false);
  const [agentHubOpen, setAgentHubOpen] = useState(false);
  const annotations = useAnnotations(
    config,
    rightTab === 'annotations' || watchingSource || agentHubOpen,
    editor,
  );
  function showAnnotationPanel() {
    setRightTab('annotations');
    if (compact) setCompactPanel('properties');
    else
      setPanels((previous) => (previous.properties ? previous : { ...previous, properties: true }));
  }

  useEffect(() => {
    if (!placing) return;
    function cancel(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setPlacing(false);
        if (compact) setCompactPanel('properties');
      }
    }
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [placing, compact, setCompactPanel]);

  function selectTab(tab: RightTab) {
    setRightTab(tab);
    if (tab === 'properties') setPlacing(false);
  }

  function togglePlacing() {
    if (placing) {
      setPlacing(false);
      return;
    }
    if (!snapshot.previewReady) return;
    if (snapshot.interacting) editor.setInteractionMode(false);
    setPlacing(true);
    if (compact) setCompactPanel(null);
  }

  async function composeAnnotation(
    point: { x: number; y: number },
    size: { width: number; height: number },
    selection?: Snapshot['selection'],
  ) {
    if (capturing.current) return;
    capturing.current = true;
    setPlacing(false);
    const snapshotAtStart = editor.getSnapshot();
    const { previewPath: url, previewScroll: scroll } = snapshotAtStart;
    try {
      const target = await editor
        .annotationPoint(selection ? undefined : point, selection?.instanceId)
        .catch(() => undefined);
      if (editor.getSnapshot().previewPath !== url) return;
      const anchor: AnnotationAnchor = {
        url,
        x: Math.max(0, target?.x ?? point.x + scroll.x),
        y: Math.max(0, target?.y ?? point.y + scroll.y),
        viewportWidth: size.width,
        viewportHeight: size.height,
        source: target?.source ?? (snapshotAtStart.sourceReady ? selection?.source : undefined),
        label: (target?.label ?? selection?.text ?? selection?.tag)?.trim().slice(0, 160),
      };
      annotations.setComposer({ text: '', anchor, sourceDigest: target?.sourceDigest ?? null });
      showAnnotationPanel();
    } finally {
      capturing.current = false;
    }
  }

  function focusAnnotation(note: Annotation) {
    annotations.setFocus(note.id);
    setPlacing(false);
    showAnnotationPanel();
    if (note.anchor.kind === 'source') {
      pendingAnnotationJump.current = undefined;
      const layer = note.anchor.source && editor.findAnnotationLayer(note.anchor.source);
      if (layer) editor.select(layer);
      return;
    }
    if (note.anchor.url !== snapshot.previewPath) {
      pendingAnnotationJump.current = note.id;
      editor.openAnnotationPath(note.anchor.url);
      return;
    }
    pendingAnnotationJump.current = undefined;
    revealAnnotation(editor, note, previewViewport.width);
  }

  const focused = annotations.annotations.find((note) => note.id === annotations.focus);
  const focusedLayer =
    focused?.anchor.url === snapshot.previewPath && focused.anchor.source
      ? editor.findAnnotationLayer(focused.anchor.source)
      : undefined;
  useEffect(() => {
    if (
      !snapshot.previewReady ||
      !focused ||
      focused.id !== pendingAnnotationJump.current ||
      focused.anchor.url !== snapshot.previewPath
    )
      return;
    pendingAnnotationJump.current = undefined;
    revealAnnotation(editor, focused, previewViewport.width);
  }, [editor, focused, snapshot.previewReady, snapshot.previewPath, previewViewport.width]);
  const selection = snapshot.selection;
  const focusedRect =
    focusedLayer && selection?.instanceId === focusedLayer.instanceId ? selection.rect : null;
  const center = focusedRect
    ? { x: focusedRect.x + focusedRect.width / 2, y: focusedRect.y + focusedRect.height / 2 }
    : undefined;
  const selectableRect =
    snapshot.previewReady &&
    snapshot.selectedIds.length === 1 &&
    (snapshot.sourceReady || selection?.previewDigest)
      ? selection?.rect
      : null;
  const askAgent = selectableRect
    ? () => {
        void composeAnnotation(
          {
            x: selectableRect.x + selectableRect.width / 2,
            y: selectableRect.y + selectableRect.height / 2,
          },
          previewViewport,
          selection,
        );
      }
    : undefined;

  return {
    askAgent,
    setAgentHubOpen,
    rightTab,
    setRightTab,
    placing,
    watchingSource,
    setWatchingSource,
    annotations,
    showAnnotationPanel,
    selectTab,
    togglePlacing,
    composeAnnotation,
    focusAnnotation,
    selection,
    center,
    selectableRect,
  };
}

function useEditorWorkspace({ editor, config }: { editor: EditorSession; config: EditorConfig }) {
  const t = useMessages();

  const language = useLanguage();
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const snapshot = useSyncExternalStore(editor.subscribe, editor.getSnapshot);
  const livePreview = useLivePreview(editor.previewUrl, snapshot);
  const palette = useRef<CommandPaletteHandle>(null);
  const stagedControls = useRef<StagedReviewHandle>(null);
  const agentHub = useRef<AgentHubHandle>(null);
  const designTokens = useRef<DesignTokensHandle>(null);
  const canvas = useRef<{ openPage(path: string): boolean }>(null);
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (editorShortcut(event) === 'command-palette' && !editor.getSnapshot().interacting) {
        palette.current?.open();
        event.preventDefault();
      }
    }
    const stop = editor.onCommandPalette(() => palette.current?.open());
    window.addEventListener('keydown', onKeyDown);
    return () => {
      stop();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [editor]);
  const compact = useSyncExternalStore(subscribeToLayout, isCompactLayout);
  const [initialArrangement] = useState(currentArrangement);
  const [compactPanel, setCompactPanel] = useState<Panel | null>(initialArrangement.compact);
  useEffect(() => {
    if (compact) remember({ compact: compactPanel });
  }, [compact, compactPanel]);
  const [panels, setPanels] = useState({
    layers: initialArrangement.layers.shown,
    properties: initialArrangement.properties.shown,
  });
  const [dock, setDock] = useState({
    layers: initialArrangement.layers.dock,
    properties: initialArrangement.properties.dock,
  });
  const [split, setSplit] = useState(initialArrangement.split);
  useEffect(() => remember({ panels }), [panels]);
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem('tenaoshi.theme');
      if (saved === 'system' || saved === 'dark') return saved;
    } catch {}
    return 'light';
  });
  const dark = useSyncExternalStore(subscribeTheme, () => darkMode.matches);
  const appearance: 'light' | 'dark' =
    theme === 'system' ? (dark ? 'dark' : 'light') : theme === 'dark' ? 'dark' : 'light';
  useEffect(() => {
    try {
      localStorage.setItem('tenaoshi.theme', theme);
    } catch {
      /* Storage is optional. */
    }
  }, [theme]);
  const layers = useResizable({
    ...layoutWidths.layers,
    defaultSize: initialArrangement.layers.width,
  });
  const [sharingPreview, setSharingPreview] = useState(false);
  const [layout, setLayout] = useState<PageLayout | null>(() => workspace.pageLayout ?? null);
  const sizing = useCanvasViewport(config.viewport, layout);
  const previewViewport = { width: sizing.width, height: sizing.height };
  const styleScope = useStyleScope(editor, snapshot, previewViewport.width);
  const annotationPanel = useAnnotationPanel(
    editor,
    config,
    snapshot,
    previewViewport,
    compact,
    setCompactPanel,
    setPanels,
  );
  const { rightTab, setRightTab } = annotationPanel;
  const properties = useResizable({
    ...layoutWidths.properties,
    defaultSize: initialArrangement.properties.width,
  });
  const arrangement = useMemo(
    (): WorkspaceArrangement => ({
      layers: { shown: panels.layers, width: Math.round(layers.size), dock: dock.layers },
      properties: {
        shown: panels.properties,
        width: Math.round(properties.size),
        dock: dock.properties,
      },
      compact: compactPanel,
      split,
    }),
    [panels, layers.size, properties.size, dock, compactPanel, split],
  );
  useEffect(() => remember({ arrangement }), [arrangement]);
  function applyArrangement(next: WorkspaceArrangement) {
    setPanels({ layers: next.layers.shown, properties: next.properties.shown });
    setDock({ layers: next.layers.dock, properties: next.properties.dock });
    setCompactPanel(next.compact);
    setSplit(next.split);
    layers.resize(next.layers.width);
    properties.resize(next.properties.width);
  }
  const showLayers = compact ? compactPanel === 'layers' : panels.layers;
  const showProperties = compact ? compactPanel === 'properties' : panels.properties;
  const { previewProblem, name } = connectionStatus(snapshot, t);
  const firstEdit = useFirstEditGuide({
    editor,
    snapshot,
    config,
    openReview: () => {
      stagedControls.current?.openReview(true);
    },
    openProperties:
      showProperties && rightTab === 'properties'
        ? undefined
        : () => {
            setRightTab('properties');
            if (compact) setCompactPanel('properties');
            else setPanels((previous) => ({ ...previous, properties: true }));
          },
  });
  function togglePanel(panel: Panel) {
    if (compact) setCompactPanel((previous) => (previous === panel ? null : panel));
    else setPanels((previous) => ({ ...previous, [panel]: !previous[panel] }));
  }

  return {
    ...annotationPanel,
    editor,
    config,
    t,
    language,
    snapshot,
    livePreview,
    palette,
    stagedControls,
    agentHub,
    designTokens,
    canvas,
    compact,
    dock,
    split,
    setSplit,
    theme,
    setTheme,
    appearance,
    layers,
    sharingPreview,
    setSharingPreview,
    layout,
    setLayout,
    previewViewport,
    sizing,
    styleScope,
    properties,
    arrangement,
    applyArrangement,
    showLayers,
    showProperties,
    previewProblem,
    firstEdit,
    name,
    togglePanel,
  };
}
type EditorWorkspace = ReturnType<typeof useEditorWorkspace>;
function EditorHeader({ model }: { model: EditorWorkspace }) {
  const {
    editor,
    config,
    t,
    language,
    snapshot,
    palette,
    stagedControls,
    agentHub,
    designTokens,
    canvas,
    theme,
    setTheme,
    layout,
    previewViewport,
    watchingSource,
    setWatchingSource,
    annotations,
    arrangement,
    applyArrangement,
    showLayers,
    showProperties,
    previewProblem,
    firstEdit,
    showAnnotationPanel,
    setAgentHubOpen,
    askAgent,
    selection,
    togglePanel,
  } = model;
  const toolsTrigger = useRef<HTMLButtonElement>(null);
  return (
    <LayoutHeader role="banner" className="header" hasDivider padding={0}>
      <div className="workbench-header">
        <IconButton
          label={t('Layers')}
          tooltip={t('Toggle layers')}
          size="sm"
          variant="ghost"
          aria-expanded={showLayers}
          aria-controls="layers-panel"
          icon={<Icon icon={PanelLeft} size="sm" />}
          onClick={() => togglePanel('layers')}
        />
        <strong className="wordmark">Tenaoshi</strong>
        <CommandPalette
          ref={palette}
          config={config}
          editor={editor}
          snapshot={snapshot}
          layout={layout}
          openPage={(path) => canvas.current?.openPage(path) ?? false}
          openReview={() => stagedControls.current?.openReview() ?? false}
          openAgent={() => agentHub.current?.open()}
          setPreference={(setting) => {
            if (setting === 'layers' || setting === 'properties') togglePanel(setting);
            else if (setting === 'en' || setting === 'ja') setLanguage(setting);
            else setTheme(setting);
          }}
        />
        <span className="document-tab" title={snapshot.title}>
          {snapshot.title}
        </span>
        <ConnectionLabel model={model} />
        {(snapshot.connection === 'disconnected' || previewProblem) && (
          <Button size="sm" label={t('Retry preview')} onClick={editor.retryPreview} />
        )}
        {((snapshot.connection === 'disconnected' && !snapshot.reconnecting) ||
          (previewProblem && !snapshot.previewRetrying)) && (
          <span role="status">{t('Open Tools → Project Health for recovery details.')}</span>
        )}
        <DraftRecovery editor={editor} notes={annotations} showAnnotations={showAnnotationPanel} />
        {snapshot.direct && (
          <button className="revoke-direct" onClick={() => editor.allowToken()}>
            {t(
              'Revoke MCP · {0} · until {1}',
              snapshot.direct.label,
              new Date(snapshot.direct.expires).toLocaleTimeString(),
            )}
          </button>
        )}
        <div className="change-tools" role="group" aria-label={t('History')}>
          <IconButton
            label={t('Undo')}
            tooltip={t('Undo last source change')}
            size="sm"
            variant="ghost"
            aria-keyshortcuts="Meta+Z Control+Z"
            isDisabled={!!historyCommandBlock(snapshot, 'undo')}
            icon={<Icon icon={Undo2} size="sm" />}
            onClick={() => void editor.changeHistory('undo')}
          />
          <IconButton
            label={t('Redo')}
            tooltip={t('Redo last source change')}
            size="sm"
            variant="ghost"
            aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z Control+Y"
            isDisabled={!!historyCommandBlock(snapshot, 'redo')}
            icon={<Icon icon={Redo2} size="sm" />}
            onClick={() => void editor.changeHistory('redo')}
          />
          {!snapshot.firstEditActive && <HistoryPanel editor={editor} snapshot={snapshot} />}
        </div>
        <StagedControls
          ref={stagedControls}
          impactContext={{
            editor,
            layout,
            path: snapshot.previewPath,
            width: previewViewport.width,
          }}
          editor={editor}
          controller={editor.staged}
          disabled={
            snapshot.connection !== 'ready' ||
            !snapshot.previewReady ||
            !!snapshot.reconcilingPreview ||
            snapshot.saving
          }
          guide={firstEdit.review}
        />
        <span className="tool-divider" aria-hidden="true" />
        {config.annotationsUrl && (
          <AgentHub
            ref={agentHub}
            config={config}
            selected={
              askAgent &&
              ((selection?.text ?? '').trim().slice(0, 40) || selection?.tag || undefined)
            }
            ask={() => askAgent?.()}
            openDesign={(page) => designTokens.current?.open(page)}
            designDisabled={designToolsBlocked(snapshot)}
            openAnnotations={showAnnotationPanel}
            onOpenChange={setAgentHubOpen}
            waiting={
              new Set(
                annotations.annotations
                  .filter((note) => note.status === 'done' && note.hasProposal)
                  .map((note) => note.batchId),
              ).size
            }
          />
        )}
        <ToolbarMenu ref={toolsTrigger} className="tools-menu" label={t('Tools')} icon={Wrench}>
          <ProjectTools model={model} />
        </ToolbarMenu>
        <WatchAst
          editor={editor}
          snapshot={snapshot}
          annotations={annotations.annotations}
          open={watchingSource}
          setOpen={setWatchingSource}
          returnFocus={() => toolsTrigger.current?.focus()}
          impactContext={{
            editor,
            layout,
            path: snapshot.previewPath,
            width: previewViewport.width,
          }}
        />
        <ToolbarMenu className="settings-menu" label={t('Settings')} icon={Settings} iconOnly>
          <MenuGroup label={t('Workspace')}>
            <label className="toolbar-menu-field">
              {t('Editor language')}
              <select
                aria-label={t('Editor language')}
                value={language}
                onChange={(e) => setLanguage(e.target.value === 'ja' ? 'ja' : 'en')}
              >
                <option value="en" lang="en">
                  English
                </option>
                <option value="ja" lang="ja">
                  日本語
                </option>
              </select>
            </label>
            <label className="toolbar-menu-field">
              {t('Editor appearance')}
              <select
                aria-label={t('Editor appearance')}
                value={theme}
                onChange={(e) => setTheme(e.target.value)}
              >
                <option value="light">{t('Light')}</option>
                <option value="dark">{t('Dark')}</option>
                <option value="system">{t('System')}</option>
              </select>
            </label>
            <WorkspaceLayoutPicker arrangement={arrangement} apply={applyArrangement} />
          </MenuGroup>
          <MenuGroup label={t('About Tenaoshi')}>
            <WhatsNew
              token={config.token}
              openAnnotations={config.annotationsUrl ? showAnnotationPanel : undefined}
              openHelp={firstEdit.openHelp}
            />
            <MenuItem
              icon={CircleQuestionMark}
              label={t('Help')}
              aria-haspopup="dialog"
              onClick={firstEdit.openHelp}
            />
          </MenuGroup>
        </ToolbarMenu>
        {firstEdit.helpDialog}
        <IconButton
          label={t('Properties')}
          tooltip={t('Toggle properties')}
          size="sm"
          variant="ghost"
          aria-expanded={showProperties}
          aria-controls="properties-panel"
          icon={<Icon icon={PanelRight} size="sm" />}
          onClick={() => togglePanel('properties')}
        />
      </div>
      {firstEdit.panel}
      <ToiHost />
    </LayoutHeader>
  );
}

function EditorProperties({ model }: { model: EditorWorkspace }) {
  const {
    editor,
    config,
    t,
    snapshot,
    compact,
    dock,
    rightTab,
    setSharingPreview,
    placing,
    previewViewport,
    styleScope,
    annotations,
    properties,
    showProperties,
    selectTab,
    togglePlacing,
    focusAnnotation,
    askAgent,
    agentHub,
  } = model;
  return (
    <>
      {showProperties && !compact && (
        <ResizeHandle
          className="properties-dock-handle"
          resizable={properties.props}
          label={t('Resize properties panel')}
          isReversed={dock.properties === 'right'}
          isAlwaysVisible={false}
          pillPlacement="center"
        />
      )}
      <LayoutPanel
        className="properties-panel workbench-panel"
        id="properties-panel"
        hidden={!showProperties}
        padding={0}
        hasDivider
        isScrollable={false}
        role="complementary"
        label={t('Properties panel')}
        resizable={compact ? undefined : properties.props}
      >
        {config.annotationsUrl ? (
          <>
            <div className="annotation-tabs" role="tablist" aria-label={t('Right panel')}>
              {(['properties', 'annotations'] as const).map((tab) => (
                <button
                  type="button"
                  key={tab}
                  id={`right-tab-${tab}`}
                  className="annotation-tab"
                  role="tab"
                  aria-selected={rightTab === tab}
                  aria-controls={`right-content-${tab}`}
                  tabIndex={rightTab === tab ? 0 : -1}
                  onClick={() => selectTab(tab)}
                  onKeyDown={(event) => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const next =
                      event.key === 'Home'
                        ? 'properties'
                        : event.key === 'End'
                          ? 'annotations'
                          : tab === 'properties'
                            ? 'annotations'
                            : 'properties';
                    selectTab(next);
                    document.getElementById(`right-tab-${next}`)?.focus();
                  }}
                >
                  {tab === 'properties' ? t('Properties') : t('Annotations')}
                </button>
              ))}
              {rightTab === 'properties' && <SaveHint snapshot={snapshot} />}
            </div>
            <div
              className="annotation-tabpanel"
              role="tabpanel"
              id="right-content-properties"
              aria-labelledby="right-tab-properties"
              hidden={rightTab !== 'properties'}
            >
              <SelectionHeading snapshot={snapshot} />
              <div className="element-tools" role="group" aria-label={t('Element tools')}>
                {askAgent && (
                  <Button
                    size="sm"
                    variant="secondary"
                    label={t('Ask AI')}
                    icon={<Icon icon={Sparkles} size="sm" />}
                    isDisabled={annotations.pending || !!annotations.composer}
                    onClick={askAgent}
                  />
                )}
                <MotionEditor editor={editor} snapshot={snapshot} />
                <SvgEditor editor={editor} snapshot={snapshot} />
                <ImageAssets config={config} editor={editor} snapshot={snapshot} />
              </div>
              <Inspector
                editor={editor}
                snapshot={snapshot}
                styleScope={styleScope}
                hasHeader={false}
              />
            </div>
            <div
              className="annotation-tabpanel"
              role="tabpanel"
              id="right-content-annotations"
              aria-labelledby="right-tab-annotations"
              hidden={rightTab !== 'annotations'}
            >
              {snapshot.connection === 'ready' && (
                <PreviewAccess onChange={setSharingPreview} sharing={editor.sharing} />
              )}
              <AnnotationPanel
                notes={annotations}
                placing={placing}
                canPlace={snapshot.previewReady}
                onPlace={togglePlacing}
                onFocus={focusAnnotation}
                onAddToSelection={askAgent}
                connect={() => agentHub.current?.open()}
              />
            </div>
            <AnnotationReview
              revision={snapshot.styleRulesRevision}
              previewUrl={editor.previewUrl}
              path={snapshot.previewPath}
              previewSuffix={snapshot.previewSuffix ?? ''}
              notes={annotations}
              isStaged={snapshot.hasDraft}
            />
            {annotations.scanOpen && (
              <InlineStyleReview
                notes={annotations}
                viewport={{
                  url: snapshot.previewPath,
                  viewportWidth: previewViewport.width,
                  viewportHeight: previewViewport.height,
                }}
              />
            )}
          </>
        ) : (
          <Inspector editor={editor} snapshot={snapshot} styleScope={styleScope} />
        )}
      </LayoutPanel>
    </>
  );
}

function Editor({ editor, config }: { editor: EditorSession; config: EditorConfig }) {
  const model = useEditorWorkspace({ editor, config });
  const {
    t,
    snapshot,
    livePreview,
    canvas,
    compact,
    dock,
    split,
    setSplit,
    appearance,
    layers,
    rightTab,
    placing,
    layout,
    setLayout,
    sizing,
    styleScope,
    annotations,
    showLayers,
    composeAnnotation,
    focusAnnotation,
    center,
  } = model;
  return (
    <Theme theme={neutralTheme} mode={appearance}>
      <PreviewPresses value={editor.onPreviewPointerDown}>
        <Layout
          className="workbench"
          data-appearance={appearance}
          data-compact={compact}
          data-layers-dock={dock.layers}
          data-properties-dock={dock.properties}
          padding={0}
          height="fill"
          header={<EditorHeader model={model} />}
          start={
            <>
              <LayoutPanel
                className="layers-panel workbench-panel"
                id="layers-panel"
                hidden={!showLayers}
                padding={0}
                hasDivider
                isScrollable={false}
                role="complementary"
                label={t('Layers panel')}
                resizable={compact ? undefined : layers.props}
              >
                <Layers editor={editor} snapshot={snapshot} revealed={showLayers} />
              </LayoutPanel>
              {showLayers && !compact && (
                <ResizeHandle
                  className="layers-dock-handle"
                  resizable={layers.props}
                  label={t('Resize layers panel')}
                  isReversed={dock.layers === 'right'}
                  isAlwaysVisible={false}
                  pillPlacement="center"
                />
              )}
            </>
          }
          content={
            <div className="live-preview-layout" data-placement={livePreview.placement}>
              <Canvas
                ref={canvas}
                layout={layout}
                setLayout={setLayout}
                editor={editor}
                viewport={config.viewport}
                snapshot={snapshot}
                styleScope={styleScope}
                split={split}
                setSplit={setSplit}
                compact={compact}
                livePreviewControl={
                  <>
                    <LivePreviewControl
                      placement={livePreview.selectedPlacement}
                      ready={snapshot.previewReady}
                      change={livePreview.change}
                      openTab={() =>
                        window.open(
                          comparisonUrl(
                            editor.livePreviewBase,
                            snapshot.previewPath,
                            snapshot.previewSuffix,
                          ),
                          '_blank',
                          'noopener,noreferrer',
                        )
                      }
                    />
                    {livePreview.blockerNotice}
                  </>
                }
                sizing={sizing}
                annotations={
                  config.annotationsUrl && rightTab === 'annotations'
                    ? {
                        notes: annotations,
                        center,
                        placing: placing && !annotations.pending,
                        onPlace: (point, size) => {
                          void composeAnnotation(point, size);
                        },
                        onSelect: focusAnnotation,
                      }
                    : undefined
                }
              />
              {livePreview.pane}
            </div>
          }
          end={<EditorProperties model={model} />}
        />
      </PreviewPresses>
    </Theme>
  );
}

function ComparisonBoards({ model }: { model: CanvasModel }) {
  const {
    boards,
    activeValue,
    boardRevision,
    scale,
    position,
    layout,
    moveControl,
    checkScheme,
    busy,
    applyLayout,
    changePreset,
  } = model;
  return (
    <>
      {boards
        .filter((board) => board.value !== activeValue)
        .map((board) => (
          <div
            key={board.value + ':' + boardRevision}
            className="artboard-group comparison-board"
            style={{
              width: board.width * scale,
              order: board.order,
              ...position(board.order),
            }}
          >
            <div className="artboard-label" aria-hidden={!layout}>
              {moveControl(board.order)}
              <span>{board.label}</span>
              <span className="viewport-size">
                {layout ? board.width + ' × ' + board.height : board.width}
              </span>
            </div>
            <div className="artboard" style={{ height: board.height * scale }}>
              {/* A mounted iframe's src change would add a shared history entry. */}
              <iframe
                key={board.url}
                // The bridge requires scripts and a real origin. This limits forms and popups,
                // but cannot isolate a trusted same-origin preview from the editor.
                // react-doctor-disable-next-line react-doctor/iframe-missing-sandbox
                sandbox="allow-scripts allow-same-origin"
                data-comparison-preview
                inert
                tabIndex={-1}
                aria-hidden="true"
                title={board.label + ' comparison'}
                src={board.url}
                onLoad={(e) => checkScheme(e.currentTarget, board.order, board.scheme)}
                style={{
                  width: board.width,
                  height: board.height,
                  colorScheme: board.scheme === 'system' ? undefined : board.scheme,
                  transform: 'scale(' + scale + ')',
                }}
              />
            </div>
            <button
              type="button"
              className="comparison-select"
              aria-label={'Edit ' + board.label + ' artboard'}
              title={'Edit ' + board.label + ' · ' + board.width + ' px'}
              disabled={!!layout && busy}
              onClick={() =>
                layout
                  ? applyLayout({ ...layout, active: board.order }, false)
                  : changePreset(board.value)
              }
            />
          </div>
        ))}
    </>
  );
}

function designToolsBlocked(snapshot: Snapshot) {
  return (
    snapshot.connection !== 'ready' ||
    snapshot.saving ||
    snapshot.hasDraft ||
    !!snapshot.firstEditActive
  );
}

function ProjectTools({ model }: { model: EditorWorkspace }) {
  const {
    config,
    snapshot,
    editor,
    layout,
    previewViewport,
    sharingPreview,
    watchingSource,
    setWatchingSource,
    t,
  } = model;
  const jsxSelected = !!snapshot.selection && /\.[jt]sx:/i.test(snapshot.selection.source);
  return (
    <>
      <MenuGroup label={t('Project')}>
        {config.gitEnabled && config.annotationsUrl && (
          <GitReview config={config} snapshot={snapshot} />
        )}
        {config.annotationsUrl && (
          <DesignTokens
            impactContext={{
              editor,
              layout,
              path: snapshot.previewPath,
              width: previewViewport.width,
            }}
            allow={editor.allowToken}
            config={config}
            ref={model.designTokens}
            connect={() => model.agentHub.current?.open()}
            disabled={designToolsBlocked(snapshot)}
          />
        )}
        <ProjectHealth editor={editor} snapshot={snapshot} sharing={sharingPreview} />
      </MenuGroup>
      <MenuGroup label={t('Source code')}>
        {config.annotationsUrl &&
          (jsxSelected && !snapshot.firstEditActive ? (
            <JsxTools editor={editor} config={config} />
          ) : (
            <MenuItem
              icon={Braces}
              label={t('JSX tools')}
              detail={t('Select a JSX element')}
              disabled
            />
          ))}
        <MenuItem
          icon={CodeXml}
          label="Watch AST"
          detail="D"
          aria-keyshortcuts="D"
          aria-expanded={watchingSource}
          aria-controls={watchingSource ? 'watch-ast' : undefined}
          onClick={() => setWatchingSource((previous) => !previous)}
        />
      </MenuGroup>
    </>
  );
}

function canvasGeometry(
  previewUrl: string,
  snapshot: Snapshot,
  layout: PageLayout | null,
  viewport: CanvasProps['viewport'],
  sizing: CanvasProps['sizing'],
  compareWidths: boolean,
  verticalComparison: boolean,
) {
  const { preset, width, height, presets } = sizing;
  const comparing = !!layout || compareWidths;
  const mirrorUrl = comparisonUrl(previewUrl, snapshot.previewPath, snapshot.previewSuffix);
  const boards = layout
    ? layout.pages.map((page, order) => ({
        order,
        width: page.width,
        height: page.height ?? viewport.height,
        scheme: page.scheme,
        label: page.path,
        value: String(order),
        url: comparisonUrl(previewUrl, page.path),
      }))
    : comparing
      ? responsiveBoards(viewport.width, preset.value, width, presets).map((board) => ({
          ...board,
          height,
          scheme: undefined,
          url: mirrorUrl,
        }))
      : [];
  const positions = layout ? boardPositions(layout.pages, viewport.height) : [];
  const totalWidth = layout
    ? Math.max(...positions.map((p) => p.x + p.width))
    : verticalComparison
      ? Math.max(...boards.map((board) => board.width))
      : comparing
        ? boards.reduce((sum, board) => sum + board.width, 0)
        : width;
  const totalHeight = layout
    ? Math.max(...positions.map((p) => p.y + p.height))
    : verticalComparison
      ? height * boards.length
      : height;
  const gaps = compareWidths && !layout ? boardGap * (boards.length - 1) : 0;

  return { boards, positions, totalWidth, totalHeight, gaps };
}

function connectionStatus(snapshot: Snapshot, t: ReturnType<typeof useMessages>) {
  const previewProblem = previewFailure(snapshot);
  if (snapshot.saving) return { previewProblem, name: t('Saving…') };
  if (snapshot.connection === 'ready') {
    if (previewProblem) return { previewProblem, name: t(previewProblem) };
    return {
      previewProblem,
      name: snapshot.previewRetrying ? t('Reconnecting preview…') : t('Ready'),
    };
  }
  if (snapshot.reconnecting) return { previewProblem, name: t('Reconnecting editor…') };
  return {
    previewProblem,
    name: snapshot.connection === 'connecting' ? t('Connecting…') : t('Disconnected'),
  };
}

function previewFailure(snapshot: Snapshot) {
  if (snapshot.previewIssue === 'build') return 'Preview build or runtime error';
  if (snapshot.previewIssue === 'timeout') return 'Preview is not responding';
  if (snapshot.previewIssue === 'connection') return 'Preview server disconnected';
}

function ActiveBoardLabel({ model }: { model: CanvasModel }) {
  const { layout, moveControl, activePage, snapshot, comparing, preset, width, height } = model;
  return (
    <div className="artboard-label">
      {layout && moveControl(layout.active)}
      <span>
        {activePage
          ? snapshot.previewReady
            ? snapshot.previewPath
            : activePage.path
          : comparing
            ? preset.label
            : snapshot.title}
      </span>
      <span className="viewport-size">{comparing && !layout ? width : width + ' × ' + height}</span>
    </div>
  );
}

function ConnectionLabel({ model }: { model: EditorWorkspace }) {
  const { snapshot, sharingPreview, previewProblem, t, name } = model;
  return (
    <span
      className="connection-label"
      data-state={snapshot.connection}
      data-sharing={sharingPreview}
      role="status"
    >
      {sharingPreview &&
      snapshot.connection === 'ready' &&
      !previewProblem &&
      !snapshot.previewRetrying
        ? t('MCP sharing')
        : name}
    </span>
  );
}

const livePreviewRoot = document.getElementById('live-preview-root');
if (livePreviewRoot) {
  createRoot(livePreviewRoot).render(<DetachedLivePreview />);
} else {
  const config = JSON.parse(document.getElementById('editor-config')!.textContent!) as EditorConfig;
  loadWorkspace(config.workspaceId);
  void openDraftStorage(config.workspaceId, config.token).then((drafts) => {
    const editor = createEditorSession(config, location, drafts);
    const stop = editor.start();
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) stop();
    });
    createRoot(document.getElementById('editor-root')!).render(
      <Editor editor={editor} config={config} />,
    );
  });
}
