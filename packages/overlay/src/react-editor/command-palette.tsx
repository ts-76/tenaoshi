import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Search, X } from 'lucide-react';
import type { EditorConfig } from '../editor-html.js';
import type { EditorSession } from './session.js';
import { layerPath, type EditorSnapshot } from './editor-model.js';
import { detailError, useLanguage, useMessages } from './language.js';
import { normalizePagePath, type PageLayout } from './responsive-boards.js';
import {
  isCatalogEntryId,
  loadProjectCatalog,
  paletteBlock,
  paletteEntries,
  paletteTitle,
  searchPalette,
  type Command,
  type PaletteEntry,
  type ProjectCatalog,
} from './command-palette-entries.js';
import { paletteText } from './command-palette-language.js';
import { readRecentCommands, rememberCommand } from './command-palette-recent.js';
import './command-palette.css';

export interface CommandPaletteHandle {
  open(): boolean;
}

type SourceExcerpt = Awaited<ReturnType<EditorSession['readSourceExcerpt']>>;
type Setting = Extract<
  Command,
  'layers' | 'properties' | 'light' | 'dark' | 'system' | 'en' | 'ja'
>;
type Scan =
  | { status: 'idle' | 'loading' | 'failed' }
  | { status: 'ready'; catalog: ProjectCatalog };

function waitForPreview(
  editor: EditorSession,
  check: (snapshot: EditorSnapshot) => boolean,
  signal: AbortSignal,
) {
  return new Promise<boolean>((resolve) => {
    if (signal.aborted || check(editor.getSnapshot())) {
      resolve(!signal.aborted);
      return;
    }
    const unsubscribe = editor.subscribe(() => {
      if (check(editor.getSnapshot())) finish(true);
    });
    const timer = window.setTimeout(() => finish(false), 5000);
    const abort = () => finish(false);
    signal.addEventListener('abort', abort, { once: true });
    function finish(confirmed: boolean) {
      unsubscribe();
      window.clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      resolve(confirmed);
    }
  });
}

function usePaletteCatalog(config: EditorConfig) {
  const catalogRequest = useRef<AbortController | null>(null);
  const [scan, setScan] = useState<Scan>({ status: 'idle' });
  useEffect(() => () => catalogRequest.current?.abort(), []);
  function cancelCatalog() {
    catalogRequest.current?.abort();
    catalogRequest.current = null;
  }
  function loadCatalog() {
    setScan({ status: config.annotationsUrl ? 'loading' : 'idle' });
    if (config.annotationsUrl) {
      const controller = new AbortController();
      catalogRequest.current = controller;
      void loadProjectCatalog(config, controller.signal).then(
        (catalog) => {
          if (!controller.signal.aborted) setScan({ status: 'ready', catalog });
        },
        () => {
          if (!controller.signal.aborted) setScan({ status: 'failed' });
        },
      );
    }
  }
  return { scan, loadCatalog, cancelCatalog };
}

function usePaletteResults({
  snapshot,
  layout,
  scan,
  open,
  hasSearched,
  recent,
  query,
  activeId,
}: {
  snapshot: EditorSnapshot;
  layout: PageLayout | null;
  scan: Scan;
  open: boolean;
  hasSearched: boolean;
  recent: string[];
  query: string;
  activeId: string | undefined;
}) {
  const paths = useRef(new Map<string, string>());
  const catalog = scan.status === 'ready' ? scan.catalog : undefined;
  const { layers, previewPath, previewReady, title } = snapshot;

  useEffect(() => {
    const path = normalizePagePath(previewPath);
    if (!previewReady || !path) return;
    const seen = paths.current;
    seen.delete(path);
    if (seen.size >= 50) seen.delete(seen.keys().next().value!);
    seen.set(path, title);
  }, [previewPath, previewReady, title]);

  const includeLayers = hasSearched || recent.some((id) => id.startsWith('["layer",'));
  const entries = useMemo(() => {
    if (!open) return [];
    const pages = new Map(paths.current);
    if (previewReady) pages.set(previewPath, title);
    for (const page of layout?.pages ?? []) {
      if (!pages.has(page.path)) pages.set(page.path, '');
    }
    return paletteEntries(includeLayers ? layers : [], previewPath, pages, catalog, recent);
  }, [open, includeLayers, layers, previewPath, previewReady, title, layout, catalog, recent]);
  const results = useMemo(() => searchPalette(entries, query, recent), [entries, query, recent]);
  const selectedIndex = results.findIndex((entry) => entry.id === activeId);
  const waitingForRecent =
    scan.status === 'loading' && !query.trim() && isCatalogEntryId(recent[0]);
  const activeIndex = waitingForRecent ? selectedIndex : Math.max(0, selectedIndex);

  const recentIds = useMemo(() => new Set(recent), [recent]);
  const recentVisible =
    !query.trim() &&
    results.some((entry) => entry.target.kind !== 'command' || recentIds.has(entry.id));

  return { results, activeIndex, recentVisible };
}

function PaletteStatus({
  scan,
  empty,
  feedback,
}: {
  scan: Scan;
  empty: boolean;
  feedback: string;
}) {
  const language = useLanguage();
  const label = (key: string) => paletteText(language, key);
  return (
    <>
      {' '}
      {scan.status === 'loading' && <p role="status">{label('Searching project files…')}</p>}
      {scan.status === 'failed' && <p role="status">{label('Project search is unavailable.')}</p>}
      {scan.status === 'ready' && scan.catalog.partial && (
        <p role="status">{label('Some project results are unavailable.')}</p>
      )}
      {empty && scan.status !== 'loading' && <p role="status">{label('No matching items')}</p>}
      {feedback && <p role="alert">{detailError(label(feedback))}</p>}
    </>
  );
}

function paletteOptionId(listId: string, index: number) {
  return listId + '-' + index;
}

function PaletteResults({
  listId,
  results,
  snapshot,
  recentVisible,
  busy,
  activeIndex,
  onChoose,
}: {
  listId: string;
  results: PaletteEntry[];
  snapshot: EditorSnapshot;
  recentVisible: boolean;
  busy: boolean;
  activeIndex: number;
  onChoose(entry: PaletteEntry): void;
}) {
  const language = useLanguage();
  const label = (key: string) => paletteText(language, key);
  return (
    <>
      {' '}
      {recentVisible && <p className="command-palette-section">{label('Recently used')}</p>}
      <ul
        id={listId}
        role="listbox"
        aria-label={label(recentVisible ? 'Recently used' : 'Search results')}
        aria-busy={busy}
      >
        {results.map((entry, index) => {
          const reason = paletteBlock(entry, snapshot);
          return (
            <li
              key={entry.id}
              id={paletteOptionId(listId, index)}
              role="option"
              aria-selected={index === activeIndex}
              aria-disabled={!!reason}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onChoose(entry)}
            >
              <span className="command-palette-item">
                <strong>{paletteTitle(entry, language)}</strong>
                {entry.detail && <small title={entry.detail}>{entry.detail}</small>}
                {reason && <small className="command-palette-reason">{label(reason)}</small>}
              </span>
              <span className="command-palette-category">{label(entry.category)}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function usePaletteAction() {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);
  function begin() {
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    return request;
  }
  function finish(request: AbortController) {
    // An earlier request may settle after the palette has reopened.
    if (pending.current !== request) return;
    pending.current = null;
    setBusy(false);
  }
  function cancel() {
    const request = pending.current;
    if (!request) return;
    request.abort();
    finish(request);
  }
  return { pending, busy, begin, finish, cancel };
}

function PaletteHeader({
  titleId,
  heading,
  excerpt,
  close,
}: {
  titleId: string;
  heading: Ref<HTMLHeadingElement>;
  excerpt: boolean;
  close(): void;
}) {
  const t = useMessages();
  const language = useLanguage();
  return (
    <header className="command-palette-header">
      <h2 id={titleId} ref={heading} tabIndex={excerpt ? -1 : undefined}>
        {excerpt ? t('Source excerpt') : paletteText(language, 'Command palette')}
      </h2>
      <IconButton
        label={t('Close')}
        size="sm"
        variant="ghost"
        icon={<Icon icon={X} size="sm" />}
        onClick={close}
      />
    </header>
  );
}
function PaletteExcerpt({ excerpt, onBack }: { excerpt: SourceExcerpt; onBack(): void }) {
  const t = useMessages();
  return (
    <section className="command-palette-source">
      <button type="button" onClick={onBack}>
        {t('Back')}
      </button>
      <h3>{excerpt.file + ':' + excerpt.line}</h3>
      <pre tabIndex={0}>
        <code>
          {excerpt.lines.map((line, index) => excerpt.first + index + '  ' + line).join('\n')}
        </code>
      </pre>
    </section>
  );
}

function usePaletteFocus(editor: EditorSession, open: boolean, excerpt: SourceExcerpt | undefined) {
  const trigger = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const excerptHeading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    if (excerpt) excerptHeading.current?.focus();
    else search.current?.focus();
  }, [open, excerpt]);

  function rememberFocus() {
    const current = document.activeElement;
    previousFocus.current = current instanceof HTMLElement ? current : null;
  }
  function restoreFocus() {
    const original = previousFocus.current;
    previousFocus.current = null;
    if (original?.isConnected && original !== document.body && document.activeElement !== original)
      original.focus({ preventScroll: true });
    if (!original || document.activeElement !== original || original === document.body)
      trigger.current?.focus({ preventScroll: true });
    else editor.restoreCommandPaletteFocus(original);
  }
  return { trigger, search, excerptHeading, rememberFocus, restoreFocus };
}

export function CommandPalette({
  ref,
  config,
  editor,
  snapshot,
  layout,
  openPage,
  openReview,
  openAgent,
  setPreference,
}: {
  ref: Ref<CommandPaletteHandle>;
  config: EditorConfig;
  editor: EditorSession;
  snapshot: EditorSnapshot;
  layout: PageLayout | null;
  openPage(path: string): boolean;
  openReview(): boolean;
  openAgent(): void;
  setPreference(setting: Setting): void;
}) {
  const language = useLanguage();
  const label = (key: string) => paletteText(language, key);
  const dialog = useRef<HTMLDialogElement>(null);
  const { pending, busy, begin, finish, cancel } = usePaletteAction();
  const { scan, loadCatalog, cancelCatalog } = usePaletteCatalog(config);
  const composing = useRef(false);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hasSearched, setHasSearched] = useState(false);
  const [recent, setRecent] = useState(() => readRecentCommands(config.workspaceId));

  const [activeId, setActiveId] = useState<string>();

  const [feedback, setFeedback] = useState('');
  const [excerpt, setExcerpt] = useState<SourceExcerpt>();
  const { trigger, search, excerptHeading, rememberFocus, restoreFocus } = usePaletteFocus(
    editor,
    open,
    excerpt,
  );
  const titleId = useId();
  const listId = useId();
  const { previewPath } = snapshot;
  const { results, activeIndex, recentVisible } = usePaletteResults({
    snapshot,
    layout,
    scan,
    open,
    hasSearched,
    recent,
    query,
    activeId,
  });
  const active = results[activeIndex];

  useLayoutEffect(() => {
    if (!excerpt && activeId && active?.id === activeId)
      document
        .getElementById(paletteOptionId(listId, activeIndex))
        ?.scrollIntoView({ block: 'nearest' });
  }, [activeId, active?.id, activeIndex, excerpt, listId]);

  function show() {
    const element = dialog.current;
    if (!element || element.open || document.querySelector('dialog:modal')) return false;
    rememberFocus();
    const saved = readRecentCommands(config.workspaceId);
    setRecent((values) => [...new Set([...saved, ...values])].slice(0, 12));
    loadCatalog();
    setActiveId(undefined);
    setQuery('');
    setHasSearched(false);
    setFeedback('');
    setExcerpt(undefined);
    setOpen(true);
    composing.current = false;
    element.showModal();
    return true;
  }
  useImperativeHandle(ref, () => ({ open: show }));

  function close() {
    cancelCatalog();
    cancel();
    setOpen(false);
    dialog.current?.close();
    restoreFocus();
  }

  function record(entry: PaletteEntry) {
    // Write in the event path. React may run state updaters more than once.
    setRecent(rememberCommand(config.workspaceId, entry.id, recent));
  }

  async function execute(entry: PaletteEntry) {
    if (pending.current || !dialog.current?.open || composing.current) return;
    const current = editor.getSnapshot();
    const { target } = entry;
    const blocked = paletteBlock(entry, current);
    if (blocked) {
      setFeedback(blocked);
      return;
    }
    const request = begin();
    setFeedback('');
    try {
      let confirmed = true;
      switch (target.kind) {
        case 'command': {
          const { command } = target;
          if (command === 'review') {
            close();
            if (openReview()) record(entry);
            return;
          }
          if (command === 'ai') {
            close();
            record(entry);
            openAgent();
            return;
          }
          if (command === 'undo' || command === 'redo') {
            confirmed = await editor.changeHistory(command);
          } else if (command === 'frame' || command === 'rectangle' || command === 'text') {
            editor.setInsertTool(command);
          } else {
            setPreference(command);
          }
          break;
        }
        case 'layer': {
          const layer = layerPath(current.layers, target.layer.instanceId)?.at(-1);
          if (!layer || current.previewPath !== previewPath || layer.id !== target.layer.id) {
            setFeedback('This target is no longer available.');
            return;
          }
          editor.select(layer);
          confirmed = await waitForPreview(
            editor,
            (next) =>
              next.previewPath === previewPath && next.selection?.instanceId === layer.instanceId,
            request.signal,
          );
          break;
        }
        case 'page':
          if (target.path !== normalizePagePath(current.previewPath)) {
            if (!openPage(target.path)) {
              setFeedback('This target is no longer available.');
              return;
            }
            confirmed = await waitForPreview(
              editor,
              (next) => next.previewReady && normalizePagePath(next.previewPath) === target.path,
              request.signal,
            );
          }
          break;
        case 'source': {
          const source = await editor.readSourceExcerpt(target.file, target.line, request.signal);
          if (!request.signal.aborted) {
            record(entry);
            setExcerpt(source);
          }
          return;
        }
      }
      if (request.signal.aborted) return;
      if (confirmed) {
        record(entry);
        close();
      } else {
        setFeedback(editor.getSnapshot().actionError || 'The preview did not confirm this action.');
      }
    } catch (error) {
      if (!request.signal.aborted)
        setFeedback(error instanceof Error ? error.message : String(error));
    } finally {
      finish(request);
    }
  }

  function handleKey(event: KeyboardEvent<HTMLDialogElement>) {
    const { key } = event;
    const isComposing = composing.current || event.nativeEvent.isComposing || event.keyCode === 229;
    if (key === 'Escape') {
      // Keep Escape inside the palette, including while the IME is active.
      event.stopPropagation();
      event.preventDefault();
      if (!isComposing) close();
      return;
    }
    if (
      isComposing ||
      event.target !== search.current ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    if (key === 'Enter') {
      event.preventDefault();
      if (active && !event.repeat) void execute(active);
    } else if (results.length && (key === 'ArrowDown' || key === 'ArrowUp')) {
      event.preventDefault();
      const step = key === 'ArrowDown' ? 1 : -1;
      const index =
        activeIndex < 0
          ? key === 'ArrowDown'
            ? 0
            : results.length - 1
          : (activeIndex + step + results.length) % results.length;
      setActiveId(results[index].id);
      setFeedback('');
    }
  }

  return (
    <>
      <IconButton
        ref={trigger}
        label={label('Command palette')}
        tooltip={label('Command palette') + ' (⌘K / Ctrl+K)'}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        size="sm"
        variant="ghost"
        icon={<Icon icon={Search} size="sm" />}
        onClick={show}
      />
      <dialog
        ref={dialog}
        className="command-palette"
        aria-labelledby={titleId}
        onKeyDown={handleKey}
        onCancel={(event) => {
          event.preventDefault();
          if (!composing.current) close();
        }}
      >
        <PaletteHeader
          titleId={titleId}
          heading={excerptHeading}
          excerpt={!!excerpt}
          close={close}
        />
        {excerpt ? (
          <PaletteExcerpt excerpt={excerpt} onBack={() => setExcerpt(undefined)} />
        ) : (
          <>
            <input
              ref={search}
              type="text"
              role="combobox"
              aria-label={label('Search commands and targets')}
              aria-controls={listId}
              aria-expanded="true"
              aria-autocomplete="list"
              aria-activedescendant={active ? paletteOptionId(listId, activeIndex) : undefined}
              placeholder={label('Search commands and targets')}
              value={query}
              spellCheck={false}
              autoComplete="off"
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              onChange={(event) => {
                const value = event.target.value;
                setQuery(value);
                if (!hasSearched && value.trim()) setHasSearched(true);
                setActiveId(undefined);
                setFeedback('');
                const list = document.getElementById(listId);
                if (list) list.scrollTop = 0;
              }}
            />
            <PaletteResults
              listId={listId}
              results={results}
              snapshot={snapshot}
              recentVisible={recentVisible}
              busy={scan.status === 'loading' || busy}
              activeIndex={activeIndex}
              onChoose={(entry) => {
                setActiveId(entry.id);
                void execute(entry);
              }}
            />
            <PaletteStatus scan={scan} empty={!results.length} feedback={feedback} />
          </>
        )}
      </dialog>
    </>
  );
}
