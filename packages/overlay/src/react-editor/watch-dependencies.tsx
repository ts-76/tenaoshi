import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  maxDependencyPath,
  type DependencyBranch,
  type DependencyDirection,
  type DependencyKind,
  type DependencyNode,
  type DependencyPathStep,
  type DependencyQuery,
  type WatchSource,
} from '@tenaoshi/core';
import { detailError, useMessages } from './language.js';
import type { EditorSession } from './session.js';

const kinds = {
  import: 'Import',
  're-export': 'Re-export',
  jsx: 'JSX use',
  stylesheet: 'Stylesheet',
  declaration: 'CSS declaration',
  override: 'Possible override',
  token: 'Token',
  route: 'Route candidate',
  dynamic: 'Dynamic reference',
} as const satisfies Record<DependencyKind, string>;

function useBranch(editor: EditorSession, query: DependencyQuery | undefined, refresh: number) {
  const [reply, setReply] = useState<{
    query: DependencyQuery;
    refresh: number;
    branch?: DependencyBranch;
    error?: string;
  }>();
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const { signal } = controller;
    void editor.readDependencies(query, signal).then(
      (branch) => {
        if (!signal.aborted) setReply({ query, refresh, branch });
      },
      (e) => {
        if (!signal.aborted) setReply({ query, refresh, error: detailError(e.message) });
      },
    );
    return () => controller.abort();
  }, [editor, query, refresh]);
  return query && reply?.query === query && reply.refresh === refresh ? reply : undefined;
}

function useDependencyPath(
  editor: EditorSession,
  source: WatchSource | undefined,
  direction: DependencyDirection,
  kind: DependencyKind | '',
  trail: DependencyPathStep[],
  offset: number,
  refresh: number,
) {
  const rootOffset = trail.length ? 0 : offset;
  const rootQuery = useMemo<DependencyQuery | undefined>(() => {
    const position = source?.saved.node?.location;
    if (source && position)
      return {
        direction,
        kind: kind || undefined,
        offset: rootOffset,
        location: { file: source.file, line: position.line, column: position.column },
        digest: source.savedDigest,
      };
  }, [source, direction, kind, rootOffset]);
  const root = useBranch(editor, rootQuery, refresh);
  const revision = root?.branch?.revision;
  const rootId = root?.branch?.node.id;
  const childQuery = useMemo<DependencyQuery | undefined>(() => {
    if (trail.length && rootId && revision !== undefined)
      return { id: rootId, revision, trail, direction, kind: kind || undefined, offset };
  }, [rootId, trail, revision, direction, kind, offset]);
  const child = useBranch(editor, childQuery, refresh);
  const shown = trail.length && root?.branch ? child : root;
  return { rootQuery, rootId, shown };
}

function dependencyRoutes(branch?: DependencyBranch) {
  return branch
    ? [branch.node, ...branch.neighbors.map(({ node }) => node)].flatMap(({ route }) =>
        route && !/[[\]:*]/.test(route) ? [route] : [],
      )
    : [];
}

export function WatchDependencies({
  editor,
  source,
  sourceUrl,
  initialDirection = 'dependencies',
  renderImpact,
}: {
  editor: EditorSession;
  source?: WatchSource;
  sourceUrl: (file: string, line: number, column: number) => string;
  initialDirection?: DependencyDirection;
  renderImpact?: (paths: string[]) => ReactNode;
}) {
  const t = useMessages();
  const [direction, setDirection] = useState(initialDirection);
  const [kind, setKind] = useState<DependencyKind | ''>('');
  const [depth, setDepth] = useState(4);
  const [offset, setOffset] = useState(0);
  const [trail, setTrail] = useState<(DependencyPathStep & { label: string })[]>([]);
  const [origin, setOrigin] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const { rootQuery, rootId, shown } = useDependencyPath(
    editor,
    source,
    direction,
    kind,
    trail,
    offset,
    refresh,
  );
  const branch = shown?.branch;
  const pathLength = branch?.pathLength;
  const ancestors = new Set(trail.slice(Math.max(0, origin - 1)).map(({ id }) => id));
  if (origin === 0 && rootId !== undefined) ancestors.add(rootId);
  const exhausted = trail.length >= maxDependencyPath || trail.length - origin >= depth - 1;
  function navigate(length: number) {
    setTrail(trail.slice(0, length));
    setOrigin(Math.min(origin, length));
    setOffset(0);
  }
  // The server returns the valid prefix after an edge disappears. Reset pagination
  // before committing the shorter path, just as for breadcrumb navigation.
  if (pathLength !== undefined && pathLength < trail.length) navigate(pathLength);

  return (
    <section className="watch-dependencies" aria-label={t('Dependencies')}>
      <p>{t('Static candidates from saved source')}</p>
      <div className="watch-actions">
        <label>
          {t('Direction')}{' '}
          <select
            value={direction}
            onChange={(event) => {
              setDirection(event.target.value as DependencyDirection);
              setOrigin(trail.length);
              setOffset(0);
            }}
          >
            <option value="dependencies">{t('Depends on')}</option>
            <option value="dependents">{t('Used by')}</option>
          </select>
        </label>
        <label>
          {t('Relationship')}{' '}
          <select
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as DependencyKind | '');
              setOffset(0);
            }}
          >
            <option value="">{t('All types')}</option>
            {Object.entries(kinds).map(([value, label]) => (
              <option value={value} key={value}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Depth')}{' '}
          <select
            value={depth}
            onChange={(event) => {
              const limit = Number(event.target.value);
              setDepth(limit);
              navigate(origin + limit - 1);
            }}
          >
            {[1, 2, 3, 4, 5, 6, 7, 8].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <button type="button" disabled={!rootQuery} onClick={() => setRefresh(refresh + 1)}>
          {t('Refresh dependencies')}
        </button>
      </div>
      {!!trail.length && (
        <nav aria-label={t('Dependency path')} className="watch-actions">
          <button type="button" onClick={() => navigate(0)}>
            {t('Start')}
          </button>
          {trail.map((node, index) => (
            <button
              type="button"
              key={index + ':' + node.id}
              disabled={index === trail.length - 1}
              onClick={() => navigate(index + 1)}
            >
              {node.label}
            </button>
          ))}
        </nav>
      )}
      {rootQuery && !shown && <p role="status">{t('Reading dependencies…')}</p>}
      {shown?.error && <p role="status">{shown.error}</p>}
      {branch && (
        <BranchResults
          branch={branch}
          sourceUrl={sourceUrl}
          direction={direction}
          ancestors={ancestors}
          exhausted={exhausted}
          offset={offset}
          setOffset={setOffset}
          onExpand={(node, kind) => {
            setTrail([...trail, { id: node.id, label: node.label, direction, kind }]);
            setOffset(0);
          }}
        />
      )}
      {renderImpact?.(dependencyRoutes(branch))}
    </section>
  );
}

function BranchResults({
  branch,
  sourceUrl,
  direction,
  ancestors,
  exhausted,
  offset,
  setOffset,
  onExpand,
}: {
  branch: DependencyBranch;
  sourceUrl: (file: string, line: number, column: number) => string;
  direction: DependencyDirection;
  ancestors: ReadonlySet<string>;
  exhausted: boolean;
  offset: number;
  setOffset: (offset: number) => void;
  onExpand: (node: DependencyNode, kind: DependencyKind) => void;
}) {
  const t = useMessages();
  function nodeLink(node: DependencyNode) {
    const { file, line, column } = node.location;
    return (
      <a href={sourceUrl(node.absolute, line, column)} title={file + ':' + line + ':' + column}>
        {node.label}
      </a>
    );
  }
  return (
    <>
      <p>
        {nodeLink(branch.node)} · {t('{0} static relationships', branch.total)}
        {' · '}
        {t('{0} direct JSX references', branch.jsxReferences)}
      </p>
      {branch.limited && <p role="status">{t('Some project files could not be indexed.')}</p>}
      {branch.total === 0 && <p>{t('No matching relationships.')}</p>}
      {exhausted && branch.total > 0 && <p>{t('Depth limit reached.')}</p>}
      <ul className="watch-ast-tree">
        {branch.neighbors.map(({ node, edge }, index) => {
          const cycle = ancestors.has(node.id);
          const site = edge.site.file + ':' + edge.site.line + ':' + edge.site.column;
          const sourceNode = direction === 'dependencies' ? branch.node : node;
          return (
            <li key={offset + index}>
              <span>{nodeLink(node)}</span>
              <small>
                {t(kinds[edge.kind])}
                {edge.label && ' · ' + edge.label}
                {edge.status === 'unverified' && ' · ' + t('Unverified')}
                {cycle && ' · ' + t('Cycle')}
              </small>
              <div className="watch-actions">
                <a href={sourceUrl(sourceNode.absolute, edge.site.line, edge.site.column)}>
                  {site}
                </a>
                {!cycle && !exhausted && node.kind !== 'unresolved' && (
                  <button type="button" onClick={() => onExpand(node, edge.kind)}>
                    {t('Expand {0}', node.label)}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="watch-actions">
        {offset > 0 && (
          <button type="button" onClick={() => setOffset(Math.max(0, offset - 32))}>
            {t('Previous relationships')}
          </button>
        )}
        {offset + branch.neighbors.length < branch.total && (
          <button type="button" onClick={() => setOffset(offset + branch.neighbors.length)}>
            {t('More relationships')}
          </button>
        )}
      </div>
    </>
  );
}
