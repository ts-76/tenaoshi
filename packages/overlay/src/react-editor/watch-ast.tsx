import { watchRows } from './review-rows.js';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { CodeXml } from 'lucide-react';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import type {
  Annotation,
  WatchAnchor,
  WatchNode,
  WatchSource,
  WatchTarget,
  WatchVersion,
} from '@tenaoshi/core';
import type { EditorSnapshot } from './editor-model.js';
import { detailError, useMessages } from './language.js';
import type { EditorSession } from './session.js';
import { SourceDiff } from './staged-controls.js';
import { WatchDependencies } from './watch-dependencies.js';
import { useClassImpact } from './shared-impact.js';
import { PageImpact, type ImpactContext } from './page-impact.js';
import './watch-ast.css';

const views = ['Changes', 'Source', 'AST', 'Dependencies'] as const;
type View = (typeof views)[number];
type Version = 'Saved' | 'Staged' | 'AI proposal';

function nodeLabel(node: WatchNode) {
  return node.label ? node.type + ' · ' + node.label : node.type;
}

function AstNodes({ node }: { node: WatchNode }) {
  return (
    <li>
      <code>{nodeLabel(node)}</code>
      <small>
        {node.location.line}:{node.location.column}
      </small>
      {!!node.children?.length && (
        <ul>
          {watchRows(node.children).map(({ node: child, key }) => (
            <AstNodes key={key} node={child} />
          ))}
        </ul>
      )}
    </li>
  );
}

function WatchContent({ view, version }: { view: View; version: WatchVersion }) {
  const t = useMessages();
  return (
    <>
      {version.changeError && <p role="status">{detailError(version.changeError)}</p>}
      {view === 'Changes' && (
        <>
          {!!version.changes?.length && <SourceDiff files={version.changes} />}
          {!version.changes?.length && !version.changeError && !version.error && (
            <p>{t('No changes to this target in this version.')}</p>
          )}
        </>
      )}
      {view === 'Source' && version.node && (
        <pre className="watch-source-lines" tabIndex={0} aria-label={t('Source')}>
          {version.lines?.map(({ number, text }) => (
            <span
              key={number}
              data-target={
                number >= version.node!.location.line && number <= version.node!.location.endLine
              }
            >
              <span aria-hidden="true">{number}</span>
              <code>{text || '\u00a0'}</code>
            </span>
          ))}
          {version.truncated && <span>{t('Source excerpt truncated.')}</span>}
        </pre>
      )}
      {view === 'AST' && version.node && (
        <ul className="watch-ast-tree" aria-label="AST">
          {version.context ? (
            <li>
              <code>{nodeLabel(version.context)}</code>
              <small>
                {version.context.location.line}:{version.context.location.column}
              </small>
              <ul>
                <AstNodes node={version.node} />
              </ul>
            </li>
          ) : (
            <AstNodes node={version.node} />
          )}
        </ul>
      )}
    </>
  );
}

type WatchRequest = {
  target: WatchTarget;
  pinned: boolean;
  batch?: string;
  draftId?: string;
  revision: string;
};
type WatchResult = { source?: WatchSource; error?: string };

function rememberAnchor(anchors: Map<string, WatchAnchor>, anchor: WatchAnchor) {
  anchors.delete(anchor.digest);
  anchors.set(anchor.digest, anchor);
  if (anchors.size > 100) {
    const oldest = anchors.keys().next().value;
    if (oldest !== undefined) anchors.delete(oldest);
  }
}

function useWatchSource(editor: EditorSession, input: WatchRequest, ready: boolean) {
  const [reply, setReply] = useState<{ input: WatchRequest; result: WatchResult }>();
  const cache = useRef<{
    saved?: WatchVersion;
    staged?: WatchVersion;
    source?: WatchSource;
    target?: WatchTarget;
    draftId?: string;
  }>({});
  const anchors = useRef(new Map<string, WatchAnchor>());
  useEffect(
    () =>
      editor.onWatchSave((remaps, files) => {
        const { source } = cache.current;
        const anchor = source?.anchor;
        if (!source || !anchor) return;
        const absolute = source.absolute.replaceAll('\\', '/');
        const written = files.find((file) => file.path.replaceAll('\\', '/') === absolute);
        if (!written) return;
        const id = absolute + ':' + anchor.line + ':' + anchor.column;
        const move = remaps.find(
          (entry) =>
            entry.oldSourceId === id &&
            entry.oldHash === anchor.hash &&
            entry.newDigest === written.newDigest,
        );
        // History restores have no writer remap. Reuse an anchor only for the exact restored bytes.
        const next = move
          ? { ...move.newCoordinates, hash: move.newHash, digest: move.newDigest }
          : anchors.current.get(written.newDigest);
        if (!next) return;
        rememberAnchor(anchors.current, next);
        cache.current.source = { ...source, anchor: next };
      }),
    [editor],
  );
  useEffect(() => {
    if (!ready) return;
    const { target, pinned, batch, draftId } = input;
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      const { signal } = controller;
      const previous = cache.current;
      const savedAnchor = previous.source?.anchor;
      const anchor: WatchAnchor | undefined =
        pinned || previous.target === target ? savedAnchor : undefined;
      try {
        const source = await editor.readWatch(target, anchor, batch, signal);
        if (signal.aborted || cache.current.source?.anchor !== savedAnchor) return;
        if (previous.source?.absolute !== source.absolute) anchors.current.clear();
        if (source.anchor) rememberAnchor(anchors.current, source.anchor);
        cache.current = {
          target,
          draftId,
          source: source.anchor ? source : { ...source, anchor },
          saved: source.saved.node ? source.saved : previous.saved,
          staged: source.staged?.node
            ? source.staged
            : draftId === previous.draftId
              ? previous.staged
              : undefined,
        };
        setReply({ input, result: { source } });
      } catch (error) {
        if (!signal.aborted)
          setReply({
            input,
            result: { error: error instanceof Error ? error.message : String(error) },
          });
      }
    }, 100);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [editor, input, ready]);
  const result = ready && reply?.input === input ? reply.result : undefined;
  const previous = cache.current;
  return {
    result,
    previous: previous.source,
    saved: previous.saved,
    staged: previous.draftId === input.draftId ? previous.staged : undefined,
    updating: ready && !result,
  };
}

function vscodeLocation(file: string, line: number, column: number) {
  const pathname = file.replaceAll('\\', '/').split('/').map(encodeURIComponent).join('/');
  return (
    'vscode://file/' +
    pathname.replace(/^\//, '').replace(/^([A-Za-z])%3A\//, '$1:/') +
    ':' +
    line +
    ':' +
    column
  );
}

function useRenderedCount(
  editor: EditorSession,
  source: WatchSource | undefined,
  snapshot: EditorSnapshot,
  width: number,
) {
  const {
    layers,
    previewPath,
    previewSuffix,
    previewDocumentId,
    previewReady,
    previewStylesRevision,
  } = snapshot;
  const request = useMemo(
    () => (source?.anchor && previewReady ? { source, anchor: source.anchor } : undefined),
    [
      source,
      previewReady,
      layers,
      previewPath,
      previewSuffix,
      previewDocumentId,
      previewStylesRevision,
      width,
    ],
  );
  const [result, setResult] = useState<{ request: typeof request; count?: number }>();
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const { signal } = controller;
    void editor
      .renderedWatchCount(request.source, request.anchor, signal)
      .catch(() => undefined)
      .then((count) => {
        if (!signal.aborted) setResult({ request, count });
      });
    return () => controller.abort();
  }, [editor, request]);
  return result?.request === request ? result?.count : undefined;
}

function watchDisplay(
  analysis: ReturnType<typeof useWatchSource>,
  mode: Version,
  proposalId: string | undefined,
  target: WatchTarget,
  disconnected: boolean,
  t: ReturnType<typeof useMessages>,
) {
  const source = analysis.result?.source;
  const active =
    mode === 'Saved'
      ? source?.saved
      : mode === 'Staged'
        ? source?.staged
        : (source?.proposals.find(({ id }) => id === proposalId) ?? source?.proposals[0]);
  const previous =
    mode === 'Saved' ? analysis.saved : mode === 'Staged' ? analysis.staged : undefined;
  const error =
    active?.error || analysis.result?.error || (disconnected ? t('Disconnected') : undefined);
  const fallback = (!active || !!active.error) && !!previous && (analysis.updating || !!error);
  const displayed = fallback ? previous : active;
  const location = displayed?.node?.location;
  const shownFile = source?.file ?? analysis.previous?.file ?? target.file;
  const position = location ? shownFile + ':' + location.line + ':' + location.column : shownFile;
  return { source, active, error, fallback, displayed, location, position };
}

function WatchLocationBar({
  target,
  pinned,
  onPin,
  verified,
  mode,
  source,
  location,
  position,
}: {
  target: WatchTarget;
  pinned: boolean;
  onPin(value: boolean): void;
  verified: boolean;
  mode: Version;
  source?: WatchSource;
  location?: WatchNode['location'];
  position: string;
}) {
  const t = useMessages();
  const [copied, setCopied] = useState('');
  async function copyPosition() {
    try {
      await navigator.clipboard.writeText(position);
      setCopied(position);
    } catch {
      setCopied('error');
    }
  }
  return (
    <>
      <div className="watch-location">
        {target.kind === 'css' && (
          <strong>
            {target.selector} · {target.property}
          </strong>
        )}
        <code title={position}>{position}</code>
        <div className="watch-actions">
          <button
            type="button"
            aria-pressed={pinned}
            disabled={!pinned && !source?.saved.node}
            onClick={() => onPin(!pinned)}
          >
            {t(pinned ? 'Unpin target' : 'Pin target')}
          </button>
          <button type="button" disabled={!verified} onClick={() => void copyPosition()}>
            {t(copied === position ? 'Copied' : 'Copy position')}
          </button>
          {mode === 'Saved' && verified && location && source && (
            <a href={vscodeLocation(source.absolute, location.line, location.column)}>
              {t('Open in VS Code')}
            </a>
          )}
        </div>
      </div>
      {copied === 'error' && <p role="alert">{t('Could not copy the position.')}</p>}
    </>
  );
}

function LiveMeasurement({
  impactContext,
  live,
  rendered,
}: {
  impactContext: ImpactContext;
  live: Awaited<ReturnType<EditorSession['classImpact']>>['live'];
  rendered: number | undefined;
}) {
  const t = useMessages();
  return (
    <p>
      {t('Live preview')} · {impactContext.path} · {impactContext.width}px
      {' · '}
      {live
        ? t(live.count === 1 ? '{0} class match' : '{0} class matches', live.count)
        : rendered === undefined
          ? t('Unverified')
          : t('{0} rendered instances', rendered)}
      {live && !live.active && ' · ' + t('Media inactive')}
    </p>
  );
}

type WatchDetailsProps = {
  editor: EditorSession;
  snapshot: EditorSnapshot;
  target: WatchTarget;
  pinned: boolean;
  open: boolean;
  impactContext: ImpactContext;
  showDependents: boolean;
  view: View;
  mode: Version;
  batch?: string;
  proposalRevision?: string;
  draftId?: string;
  draft: ReturnType<EditorSession['staged']['getSnapshot']>;
  onPin(value: boolean): void;
};

function useWatchAnalysis({
  editor,
  snapshot,
  target,
  pinned,
  mode,
  batch,
  proposalRevision,
  draftId,
  draft,
  open,
}: WatchDetailsProps) {
  const t = useMessages();
  // Draft edits can replace an existing property without changing the edit count.
  const edits = useMemo(
    () => (open && draft.count ? JSON.stringify(editor.staged.draftForReview()?.edits) : ''),
    [editor, open, draft],
  );
  const revision = [
    snapshot.history?.revision,
    snapshot.styleRulesRevision,
    snapshot.externalSourceRevision,
    proposalRevision,
    edits,
  ].join(':');
  const input = useMemo(
    () => ({ target, pinned, batch, draftId, revision }),
    [target, pinned, batch, draftId, revision],
  );
  const analysis = useWatchSource(editor, input, open && snapshot.connection === 'ready');
  const [proposalId, setProposalId] = useState<string>();

  const { source, active, error, fallback, displayed, location, position } = watchDisplay(
    analysis,
    mode,
    proposalId,
    target,
    snapshot.connection !== 'ready',
    t,
  );
  const verified =
    !!active?.node &&
    !!source &&
    !error &&
    !analysis.updating &&
    !draft.applying &&
    !snapshot.saving;
  return {
    source,
    active,
    error,
    fallback,
    displayed,
    location,
    position,
    verified,
    revision,
    updating: analysis.updating,
    setProposalId,
  };
}

function useWatchMeasurements(
  { editor, open, view, target, snapshot, impactContext }: WatchDetailsProps,
  source: WatchSource | undefined,
  revision: string,
) {
  const enabled = open && view === 'Dependencies';
  const rendered = useRenderedCount(
    editor,
    enabled && target.kind === 'jsx' && !snapshot.saving ? source : undefined,
    snapshot,
    impactContext.width,
  );
  const { result: cssImpact } = useClassImpact(
    editor,
    target.kind === 'css' ? target : undefined,
    enabled && !!source?.saved.node,
    revision +
      ':' +
      impactContext.path +
      ':' +
      impactContext.width +
      ':' +
      snapshot.previewStylesRevision,
  );

  return { rendered, cssImpact };
}

function WatchDetails(props: WatchDetailsProps) {
  const t = useMessages();
  const { editor, open, view, target, pinned, onPin, mode, impactContext, showDependents } = props;
  const result = useWatchAnalysis(props);
  const { source, active, location, position, verified, revision } = result;
  const { rendered, cssImpact } = useWatchMeasurements(props, source, revision);
  const [comparing, setComparing] = useState(false);
  return (
    <>
      <WatchLocationBar
        target={target}
        pinned={pinned}
        onPin={onPin}
        verified={verified}
        mode={mode}
        source={source}
        location={location}
        position={position}
      />
      <WatchStatus mode={mode} result={result} />
      {view === 'Dependencies' ? (
        <WatchDependencies
          editor={editor}
          source={open && source?.saved.node ? source : undefined}
          sourceUrl={vscodeLocation}
          initialDirection={showDependents ? 'dependents' : 'dependencies'}
          renderImpact={(paths) => (
            <>
              <LiveMeasurement
                impactContext={impactContext}
                live={cssImpact?.live}
                rendered={rendered}
              />
              {mode === 'Staged' && active?.changeError && (
                <p role="status">{detailError(active.changeError)}</p>
              )}
              {open && mode === 'Staged' && verified && active && (
                <>
                  <button
                    type="button"
                    aria-expanded={comparing}
                    onClick={() => setComparing(!comparing)}
                  >
                    {t(comparing ? 'Hide page impact' : 'Measure page impact')}
                  </button>
                  {comparing && (
                    <PageImpact
                      context={impactContext}
                      files={active.changes ?? []}
                      dependencyPaths={paths}
                    />
                  )}
                </>
              )}
            </>
          )}
        />
      ) : (
        <VersionContent view={view} mode={mode} result={result} />
      )}
    </>
  );
}

type WatchAnalysis = ReturnType<typeof useWatchAnalysis>;

function WatchStatus({ mode, result }: { mode: Version; result: WatchAnalysis }) {
  const t = useMessages();
  const { source, active, setProposalId, updating, error, fallback } = result;
  return (
    <>
      {' '}
      {mode === 'AI proposal' && source && source.proposals.length > 1 && (
        <label className="watch-version">
          {t('Proposal group')}
          <select value={active?.id} onChange={(event) => setProposalId(event.target.value)}>
            {source.proposals.map(({ id, label }, index) => (
              <option key={id} value={id}>
                {label ?? t('Group {0}', index + 1)}
              </option>
            ))}
          </select>
        </label>
      )}
      {updating && (
        <p role="status">{t(fallback ? 'Updating previous result…' : 'Reading source…')}</p>
      )}
      {error && (
        <p role="status">
          {fallback ? t('Stale result. {0}', detailError(error)) : detailError(error)}
        </p>
      )}
    </>
  );
}

function VersionContent({
  view,
  mode,
  result,
}: {
  view: View;
  mode: Version;
  result: WatchAnalysis;
}) {
  const t = useMessages();
  const { displayed, active, updating, error } = result;
  if (displayed)
    return <WatchContent view={view} version={view === 'Changes' && active ? active : displayed} />;
  if (updating || error) return null;
  return (
    <p>
      {t(
        mode === 'Staged'
          ? 'No staged changes for this file.'
          : 'No pending proposals for this file.',
      )}
    </p>
  );
}

function useWatchVersion(editor: EditorSession, annotations: Annotation[], version: Version) {
  const [batchId, setBatchId] = useState<string>();
  const batches = new Map<string, string>();
  for (const note of annotations) {
    if (note.batchId && note.hasProposal && note.status === 'done')
      batches.set(note.batchId, note.text);
  }
  const batch = (batchId && batches.has(batchId) && batchId) || [...batches.keys()].at(-1);
  const draft = useSyncExternalStore(editor.staged.subscribe, editor.staged.getSnapshot);
  const draftId = draft.count ? editor.staged.draftForReview()?.draftId : undefined;
  const mode =
    (version === 'Staged' && !draftId) || (version === 'AI proposal' && !batch) ? 'Saved' : version;
  const proposalRevision =
    mode === 'AI proposal'
      ? JSON.stringify(
          annotations
            .filter((note) => note.batchId === batch)
            .map(({ id, status, hasProposal, cssApproval, message }) => [
              id,
              status,
              hasProposal,
              cssApproval,
              message,
            ]),
        )
      : undefined;
  return { batches, batch, setBatchId, draft, draftId, mode, proposalRevision };
}

function useWatchTarget(editor: EditorSession, snapshot: EditorSnapshot, open: boolean) {
  const [requested, setRequested] = useState<{
    owner?: string;
    uniqueSource?: string;
    path: string;
    target: WatchTarget;
    graph?: number;
  }>();
  const selection = snapshot.selection;
  const [pinned, pin] = useState<{ identity: string; target: WatchTarget }>();
  const request =
    requested?.owner === selection?.instanceId ||
    (requested?.uniqueSource &&
      selection?.sharedInstances === 1 &&
      requested.uniqueSource === selection.source &&
      requested.path === snapshot.previewPath)
      ? requested
      : undefined;
  const selectedSource = snapshot.selectedIds.length === 1 ? selection?.source : undefined;
  const jsxTarget = useMemo(
    () => (selectedSource ? editor.watchJsx(selectedSource) : undefined),
    [editor, selectedSource],
  );
  const live = request?.target ?? jsxTarget;
  const liveIdentity = JSON.stringify([selection?.instanceId, live?.file, request]);
  const path = snapshot.previewPath;
  const [last, setLast] = useState<{ target: WatchTarget; identity: string; path: string }>();
  useEffect(() => {
    if (open && live) setLast({ target: live, identity: liveIdentity, path });
  }, [open, live, liveIdentity, path]);
  // History restores clear canvas selection even when the watched file still exists.
  const retained = snapshot.selectedIds.length === 0 && last?.path === path ? last : undefined;
  const target = pinned?.target ?? live ?? retained?.target;
  const identity = pinned?.identity ?? (live ? liveIdentity : (retained?.identity ?? ''));
  return { request, setRequested, pinned, pin, target, identity };
}

export function WatchAst({
  editor,
  snapshot,
  annotations,
  open,
  setOpen,
  impactContext,
}: {
  editor: EditorSession;
  snapshot: EditorSnapshot;
  annotations: Annotation[];
  impactContext: ImpactContext;
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const t = useMessages();
  const [view, setView] = useState<View>('Source');
  const [version, setVersion] = useState<Version>('Saved');
  const { batches, batch, setBatchId, draft, draftId, mode, proposalRevision } = useWatchVersion(
    editor,
    annotations,
    version,
  );
  const { request, setRequested, pinned, pin, target, identity } = useWatchTarget(
    editor,
    snapshot,
    open,
  );
  const toggle = useRef<HTMLSpanElement>(null);
  useEffect(
    () =>
      editor.onWatchSource((target, dependencies) => {
        if (target) {
          const { selection, previewPath } = editor.getSnapshot();
          setRequested((old) => ({
            owner: selection?.instanceId,
            path: previewPath,
            // A CSS watch refers to an authored rule and can follow this unique layer across HMR.
            uniqueSource:
              target.kind === 'css' && selection?.sharedInstances === 1
                ? selection.source
                : undefined,
            target,
            graph: dependencies ? (old?.graph ?? 0) + 1 : undefined,
          }));
          if (dependencies) {
            pin(undefined);
            setView('Dependencies');
            setVersion('Saved');
          }
          setOpen(true);
        } else {
          setOpen((old) => !old);
        }
      }),
    [editor, setOpen, pin, setRequested],
  );

  function close() {
    setOpen(false);
    toggle.current?.querySelector('button')?.focus();
  }
  return (
    <>
      <span ref={toggle}>
        <IconButton
          label="Watch AST"
          tooltip="Watch AST (D)"
          aria-expanded={open}
          aria-controls={open ? 'watch-ast' : undefined}
          aria-keyshortcuts="D"
          size="sm"
          variant="ghost"
          icon={<Icon icon={CodeXml} size="sm" />}
          onClick={() => setOpen((old) => !old)}
        />
      </span>
      <aside
        hidden={!open}
        className="watch-ast"
        id="watch-ast"
        aria-label="Watch AST"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            close();
          }
        }}
      >
        <header>
          <strong>Watch AST</strong>
          <button type="button" onClick={close}>
            {t('Close')}
          </button>
        </header>
        <div className="watch-navigation">
          <div role="group" className="watch-views" aria-label={t('Watch view')}>
            {views.map((item) => (
              <button
                type="button"
                key={item}
                aria-pressed={item === view}
                onClick={() => setView(item)}
              >
                {t(item)}
              </button>
            ))}
          </div>
          <select
            aria-label={t('Source version')}
            value={mode}
            onChange={(event) => setVersion(event.target.value as Version)}
          >
            {(['Saved', 'Staged', 'AI proposal'] as const).map((item) => (
              <option
                key={item}
                disabled={item === 'Staged' ? !draftId : item === 'AI proposal' && !batch}
                value={item}
              >
                {t(item)}
              </option>
            ))}
          </select>
        </div>
        {mode === 'AI proposal' && batches.size > 1 && (
          <label className="watch-version">
            {t('Proposal batch')}
            <select value={batch} onChange={(event) => setBatchId(event.target.value)}>
              {[...batches].map(([id, label]) => (
                <option value={id} key={id}>
                  {label.slice(0, 80)}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="watch-body">
          {request && !pinned && (
            <button type="button" onClick={() => setRequested(undefined)}>
              {t('Watch selected JSX')}
            </button>
          )}
          {target ? (
            <WatchDetails
              impactContext={impactContext}
              key={identity}
              editor={editor}
              snapshot={snapshot}
              target={target}
              pinned={!!pinned}
              open={open}
              view={view}
              showDependents={!!request?.graph}
              mode={mode}
              batch={mode === 'AI proposal' ? batch : undefined}
              proposalRevision={proposalRevision}
              draftId={draftId}
              draft={draft}
              onPin={(value) => pin(value ? { target, identity } : undefined)}
            />
          ) : (
            <p>{t('Select one JSX element or watch a CSS declaration from Property details.')}</p>
          )}
        </div>
      </aside>
    </>
  );
}
