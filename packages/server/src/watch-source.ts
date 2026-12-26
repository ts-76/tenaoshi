import * as fs from 'node:fs';
import * as path from 'node:path';
import { isJSXText, VISITOR_KEYS, type Node } from '@babel/types';
import type { Declaration } from 'postcss';
import {
  computeNodeHash,
  errorReply,
  type WatchAnchor,
  type WatchLocation,
  type WatchNode,
  type WatchSource,
  type WatchTarget,
  type WatchVersion,
} from '@tenaoshi/core';
import type { AnnotationStore } from './annotation-store.js';
import {
  editableStylesheet,
  findRule,
  parseStylesheet,
  selectorKey,
} from './css-rule-mutations.js';
import type { HistoryStore } from './history-manager.js';
import { contentDigest, type MutationService } from './mutation-service.js';
import type { ProjectPaths } from './project-paths.js';
import { sourcePreview } from './source-preview.js';
import { jsxElements } from './staged-source.js';

const maxBytes = 256 * 1024;
const maxLines = 60;

function jsxLocation(node: Node): WatchLocation {
  const { start, end } = node.loc!;
  return { line: start.line, column: start.column + 1, endLine: end.line };
}

function jsxTree(element: Node, source: string): WatchNode {
  let remaining = 80;
  function visit(node: Node, depth: number): WatchNode {
    remaining--;
    const fields = (VISITOR_KEYS[node.type] ?? []) as (keyof Node)[];
    const children: WatchNode[] = [];
    for (const field of fields) {
      const value = node[field] as Node | Node[] | undefined;
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child?.loc && remaining > 0 && depth < 6) children.push(visit(child, depth + 1));
      }
    }
    const label = !fields.length
      ? source.slice(node.start!, node.end!).trim().slice(0, 100)
      : undefined;
    return { type: node.type, label, location: jsxLocation(node), children };
  }
  return visit(element, 0);
}

function jsxNode(
  source: string,
  target: Extract<WatchTarget, { kind: 'jsx' }>,
  anchor?: WatchAnchor,
) {
  const digest = contentDigest(source);
  const nodes = jsxElements(source).map((node) => ({
    ...node,
    ...jsxLocation(node.element),
    hash: computeNodeHash(source.slice(node.element.start!, node.element.end!)),
    key: contentDigest(node.identity),
  }));
  const { line, column, hash } = anchor ?? target;
  const exact = nodes.find((node) => node.line === line && node.column === column);
  let match;
  if (anchor?.digest === digest || (!anchor && exact && (!hash || hash === exact.hash))) {
    match = exact;
  } else if (anchor?.identity) {
    const candidates = nodes.filter((node) => node.key === anchor.identity);
    if (
      candidates.length === 1 &&
      (candidates[0].marked ||
        nodes.filter((node) => node.shape === candidates[0].shape).length === 1)
    )
      match = candidates[0];
  } else if (hash) {
    const candidates = nodes.filter((node) => node.hash === hash);
    if (candidates.length === 1) match = candidates[0];
  }
  if (!match || (anchor?.digest === digest && match.hash !== anchor.hash))
    throw new Error('The JSX element could not be matched in this source version.');
  const unique =
    nodes.filter((node) => node.key === match.key).length === 1 &&
    (match.marked || nodes.filter((node) => node.shape === match.shape).length === 1);
  return {
    node: jsxTree(match.element, source),
    anchor: {
      digest,
      line: match.line,
      column: match.column,
      hash: match.hash,
      identity: unique ? match.key : undefined,
    },
  };
}

// A literal edit inside a confirmed text child cannot replace or reorder its JSX element.
function textEditTarget(before: string, after: string, target: WatchTarget, anchor?: WatchAnchor) {
  if (target.kind !== 'jsx' || !anchor || before === after) return;
  const original = jsxElements(before).find(
    ({ element }) =>
      element.loc?.start.line === anchor.line && element.loc.start.column + 1 === anchor.column,
  );
  const child = original?.element.children.find((child) => {
    if (!isJSXText(child) || child.start == null || child.end == null) return false;
    const prefix = before.slice(0, child.start);
    const suffix = before.slice(child.end);
    return (
      after.startsWith(prefix) &&
      after.endsWith(suffix) &&
      after.length >= prefix.length + suffix.length &&
      !/[<>{}]/.test(after.slice(prefix.length, after.length - suffix.length))
    );
  });
  if (child) return { ...target, line: anchor.line, column: anchor.column, hash: null };
}

function cssNode(source: string, file: string, target: Extract<WatchTarget, { kind: 'css' }>) {
  const rule = findRule(parseStylesheet(source, file), target, file);
  const declarations = (rule.nodes ?? []).filter(
    (node): node is Declaration =>
      node.type === 'decl' &&
      (node.prop.startsWith('--') ? node.prop : node.prop.toLowerCase()) === target.property,
  );
  const important = declarations.filter((node) => node.important);
  const candidates = important.length ? important : declarations;
  const declaration = candidates.at(-1);
  if (!declaration) throw new Error('The watched CSS declaration is missing.');
  const location = (node: typeof rule | NonNullable<typeof declaration>) => {
    const { start, end } = node.source!;
    return { line: start!.line, column: start!.column, endLine: end!.line };
  };
  const parent: WatchNode = {
    type: rule.type === 'rule' ? 'Rule' : 'AtRule',
    label:
      rule.type === 'rule'
        ? rule.selector.slice(0, 180)
        : '@' + rule.name + ' ' + rule.params.slice(0, 160),
    location: location(rule),
  };
  const node: WatchNode = {
    type: 'Declaration',
    label: (
      declaration.prop +
      ': ' +
      declaration.value +
      (declaration.important ? ' !important' : '')
    ).slice(0, 180),
    location: location(declaration),
  };
  return { node, context: parent };
}

function inspect(
  source: string,
  file: string,
  target: WatchTarget,
  anchor?: WatchAnchor,
): Omit<WatchVersion, 'id'> & { anchor?: WatchAnchor } {
  try {
    if (Buffer.byteLength(source) > maxBytes) throw new Error('The source is too large to watch.');
    const parsed =
      target.kind === 'jsx'
        ? jsxNode(source, target, anchor)
        : { ...cssNode(source, file, target), anchor: undefined };
    const { line, endLine } = parsed.node.location;
    const start = Math.max(1, line - 2);
    const end = Math.min(endLine + 2, start + maxLines - 1);
    const lines = source
      .split(/\r?\n/)
      .slice(start - 1, end)
      .map((text, index) => ({
        number: start + index,
        text: text.length > 500 ? text.slice(0, 500) + '…' : text,
      }));
    return { ...parsed, lines, truncated: end < endLine };
  } catch (error) {
    return { error: errorReply(error).error };
  }
}

function changes(
  file: string,
  before: string,
  after: string,
  oldLocation?: WatchLocation,
  newLocation?: WatchLocation,
) {
  if (Buffer.byteLength(before) > maxBytes || Buffer.byteLength(after) > maxBytes)
    throw new Error('The source is too large to watch.');
  function contains(location: WatchLocation | undefined, line: number) {
    return !!location && location.line <= line && line <= location.endLine;
  }
  return sourcePreview([{ file, before, after }]).flatMap((diff) => {
    const hunks = diff.hunks.filter((hunk) => {
      let oldLine = hunk.beforeStart;
      let newLine = hunk.afterStart;
      return hunk.lines.some(({ kind }) => {
        const matches =
          (kind === 'remove' && contains(oldLocation, oldLine)) ||
          (kind === 'add' && contains(newLocation, newLine));
        if (kind !== 'add') oldLine++;
        if (kind !== 'remove') newLine++;
        return matches;
      });
    });
    return hunks.length ? [{ ...diff, hunks }] : [];
  });
}

type VersionBuffer = { before: string; after: string };
type StagedInspection = ReturnType<MutationService['reviewStaged']>;
type WatchOptions = {
  history: HistoryStore;
  annotations?: AnnotationStore;
  batch?: string;
  staged?(file: string): StagedInspection;
};

function validTarget(target: WatchTarget) {
  if (!target || typeof target.file !== 'string' || target.file.length > 4096) return false;
  if (target.kind === 'jsx')
    return (
      Number.isSafeInteger(target.line) &&
      target.line > 0 &&
      Number.isSafeInteger(target.column) &&
      target.column > 0 &&
      (target.hash == null || /^[a-f0-9]{8}$/i.test(target.hash))
    );
  return (
    target.kind === 'css' &&
    typeof target.selector === 'string' &&
    (target.media === null || typeof target.media === 'string') &&
    typeof target.property === 'string' &&
    target.property.length <= 256
  );
}

export function readWatchSource(
  paths: ProjectPaths,
  target: WatchTarget,
  anchor: WatchAnchor | undefined,
  options: WatchOptions,
): WatchSource {
  if (!validTarget(target)) throw new Error('Select a JSX element or CSS declaration.');
  const absolute = paths.sourceFile(target.file);
  const file = path.relative(paths.root, absolute).split(path.sep).join('/');
  if (!(target.kind === 'css' ? editableStylesheet : /\.[jt]sx?$/i).test(file))
    throw new Error('Watch AST supports JSX and authored CSS or SCSS.');
  if (fs.statSync(absolute).size > maxBytes) throw new Error('The source is too large to watch.');
  const saved = fs.readFileSync(absolute, 'utf8');
  const { anchor: resolved, ...current } = inspect(saved, file, target, anchor);
  const track = resolved ?? anchor;
  function withChanges(
    version: WatchVersion,
    buffer: VersionBuffer,
    original = inspect(buffer.before, file, target, track),
  ): WatchVersion {
    try {
      return {
        ...version,
        changes: changes(
          file,
          buffer.before,
          buffer.after,
          original.node?.location,
          version.node?.location,
        ),
      };
    } catch (error) {
      return { ...version, changeError: errorReply(error).error };
    }
  }
  function version(
    id: string,
    buffer: VersionBuffer,
    label?: string,
    remaps?: NonNullable<StagedInspection['inspected']>['remaps'],
  ): WatchVersion {
    const original = inspect(buffer.before, file, target, track);
    const start = original.anchor;
    const reference =
      start && absolute.replaceAll('\\', '/') + ':' + start.line + ':' + start.column;
    const remap =
      start &&
      remaps?.find((entry) => entry.oldSourceId === reference && entry.oldHash === start.hash);
    const next = remap && {
      ...remap.newCoordinates,
      digest: remap.newDigest,
      hash: remap.newHash,
    };
    const textTarget = !next && textEditTarget(buffer.before, buffer.after, target, start);
    const { anchor: _, ...result } = textTarget
      ? inspect(buffer.after, file, textTarget)
      : inspect(buffer.after, file, target, next ?? track);
    return withChanges({ id, label, ...result }, buffer, original);
  }
  const write = options.history.recentWrite(absolute);
  const savedVersion = { id: 'saved', ...current };
  const draft = options.staged?.(absolute);
  const stagedError =
    draft &&
    (draft.result.success
      ? draft.result.conflict?.reason &&
        'External changes conflict with this draft. Showing the draft against its original source.'
      : draft.result.error);
  const stagedVersion =
    draft?.inspected && version('staged', draft.inspected, undefined, draft.inspected.remaps);
  const stagedImpact =
    !stagedError && draft?.result.success && draft.result.files.length === 1
      ? draft.result.files.find((change) => change.file === file)?.impact
      : undefined;
  // literalCssPatch only compares existing top-level declarations.
  const impact =
    stagedImpact &&
    target.kind === 'css' &&
    target.media === null &&
    target.property === stagedImpact.property &&
    selectorKey(target.selector) === selectorKey(stagedImpact.selector)
      ? stagedImpact
      : undefined;
  const proposals: WatchVersion[] = [];
  if (options.annotations && options.batch) {
    try {
      for (const change of options.annotations.watchChanges(options.batch, file)) {
        proposals.push(
          contentDigest(saved) === change.expectedDigest
            ? version(change.id, { before: saved, after: change.content }, change.label)
            : {
                id: change.id,
                label: change.label,
                error: 'The source changed after this proposal was prepared.',
              },
        );
      }
    } catch (error) {
      proposals.push({ id: 'proposal-error', error: errorReply(error).error });
    }
  }
  return {
    file,
    absolute,
    savedDigest: resolved?.digest ?? contentDigest(saved),
    anchor: resolved,
    saved: write?.after === saved ? withChanges(savedVersion, write) : savedVersion,
    staged: stagedVersion
      ? {
          ...stagedVersion,
          changes: impact
            ? stagedVersion.changes?.map((change) => ({ ...change, impact }))
            : stagedVersion.changes,
          changeError: stagedError || stagedVersion.changeError,
        }
      : stagedError
        ? { id: 'staged', error: stagedError }
        : undefined,
    proposals,
  };
}
