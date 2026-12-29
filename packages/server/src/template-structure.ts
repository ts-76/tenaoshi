import type { JSXMutation } from '@tenaoshi/ast-writer';
import {
  indexSourceLines,
  staticStructureReason,
  sectioningTags,
  textTags,
  forbiddenFrameAncestor,
  hasTagAttribute,
} from '@tenaoshi/core';

type Bounds = { start: number; end: number; tag: string };
/** Native elements on the direct path from a document root to the target. */
export type StructurePath = (code: string, offset: number) => Bounds[];
type Region = Bounds & { ancestors: string[] };
type Point = { line: number; column: number };
type ElementRange = Point & {
  tag: string;
  start: number;
  close: number;
  end: number;
  parent?: ElementRange;
};
type Edit = Pick<JSXMutation, 'line' | 'column' | 'change'>;
const containers = new Set([...sectioningTags, 'main']);
const leaves = new Set([...textTags, 'button', 'a', 'b', 'i', 'code']);
class UnsupportedStructure extends Error {}
function refuse(): never {
  throw new UnsupportedStructure('UNSUPPORTED_OPERATION: ' + staticStructureReason);
}

// Recognize a closed subset of markup, never skip an unfamiliar token. Adapter
// coordinates must agree with every opening tag before and after the splice.
function ranges(code: string, format: string, list: (s: string) => Point[], region?: Region) {
  const nodes: ElementRange[] = [];
  const stack: ElementRange[] = [];
  const token =
    /<\/([a-z][a-z0-9]*)\s*>|<([a-z][a-z0-9]*)((?:\s+(?:class|style|id|title|href|type|role|aria-[a-z-]+|data-[a-z-]+)\s*=\s*(?:"[^"{}<>]*"|'[^'{}<>]*'))*)\s*>|[^<{}]+/y;
  let offset = 0;
  let limit = code.length;
  if (region) {
    offset = region.start;
    limit = region.end;
  } else if (format === 'Vue') {
    const open = /^\s*<template>/.exec(code);
    const end = /<\/template>\s*$/.exec(code);
    if (!open || !end) refuse();
    offset = open[0].length;
    limit = end.index;
  }
  if (format === 'HTML') {
    // Keep the document shell immutable. Only parse the explicitly delimited body.
    const shell =
      /^\s*(?:<!doctype html>\s*)?<html(?: lang="[a-zA-Z-]+")?>\s*(?:<head>\s*(?:<meta charset="utf-8">\s*)?(?:<title>[^<{}]*<\/title>\s*)?<\/head>\s*)?<body>/i.exec(
        code,
      );
    if (shell) {
      const end = /<\/body>\s*<\/html>\s*$/i.exec(code);
      if (!end) refuse();
      offset = shell[0].length;
      limit = end.index;
    } else offset = /^\s*<!doctype html>/i.exec(code)?.[0].length ?? 0;
  }
  const start = offset;
  while (offset < limit) {
    token.lastIndex = offset;
    const match = token.exec(code);
    if (!match || token.lastIndex > limit) refuse();
    const parent = stack.at(-1);
    const [, closing, tag, attrs] = match;
    if (closing) {
      if (!parent || parent.tag !== closing) refuse();
      parent.close = offset;
      parent.end = token.lastIndex;
      stack.pop();
    } else if (tag) {
      if (!containers.has(tag) && !leaves.has(tag)) refuse();
      if (parent && !containers.has(parent.tag)) refuse();
      if (!parent && nodes.length) refuse();
      if (hasTagAttribute(attrs, 'data-source')) refuse();
      if (region?.ancestors.some((name) => forbiddenFrameAncestor(tag, name))) refuse();
      for (const ancestor of stack) if (forbiddenFrameAncestor(tag, ancestor.tag)) refuse();
      const node = { tag, start: offset, close: 0, end: 0, parent, line: 0, column: 0 };
      nodes.push(node);
      stack.push(node);
    } else if (match[0].trim() && (!parent || containers.has(parent.tag))) refuse();
    offset = token.lastIndex;
  }
  if (stack.length || !nodes.length) refuse();
  const all = list(
    format === 'HTML' && start
      ? code.slice(0, start).replace(/[^\n]/g, ' ') + code.slice(start, limit)
      : code,
  );
  const { offsetAt } = indexSourceLines(code);
  const points = region
    ? all.filter(({ line, column }) => {
        const index = offsetAt(line, column);
        return index >= start && index < limit;
      })
    : all;
  if (points.length !== nodes.length) refuse();
  for (const [i, point] of points.entries()) {
    const node = nodes[i];
    if (offsetAt(point.line, point.column) !== node.start) refuse();
    node.line = point.line;
    node.column = point.column;
  }
  if (region && (nodes[0].start !== start || nodes[0].end !== limit || nodes[0].tag !== region.tag))
    refuse();
  return nodes;
}

// Choose the largest explicitly closed static subtree that contains the target.
// Only the compiler can establish that the path crosses no component or control block.
function editableTree(
  source: string,
  format: string,
  list: (s: string) => Point[],
  line: number,
  column: number,
  path?: StructurePath,
) {
  if (!path) return { nodes: ranges(source, format, list), region: undefined };
  const offset = indexSourceLines(source).offsetAt(line, column);
  const candidates = path(source, offset);
  const ancestors: string[] = [];
  const points = list(source);
  for (const candidate of candidates) {
    const region = { ...candidate, ancestors };
    try {
      const nodes = ranges(source, format, () => points, region);
      if (nodes.some((node) => node.start === offset)) return { nodes, region };
    } catch (error) {
      if (!(error instanceof UnsupportedStructure)) throw error;
    }
    if (!containers.has(candidate.tag)) break;
    ancestors.push(candidate.tag);
  }
  return refuse();
}

export function templateStructureAt(
  source: string,
  format: string,
  list: (s: string) => Point[],
  line: number,
  column: number,
  path?: StructurePath,
) {
  try {
    const node = editableTree(source, format, list, line, column, path).nodes.find(
      (item) => item.line === line && item.column === column,
    );
    return { directChild: !!node?.parent, insertable: !!node && containers.has(node.tag) };
  } catch {
    // Text and class edits can still be safe outside the structural subset.
    return { directChild: false, insertable: false };
  }
}

export function editTemplateStructure(
  source: string,
  edits: Edit[],
  format: string,
  list: (s: string) => Point[],
  path?: StructurePath,
) {
  if (edits.length !== 1) refuse();
  const { line, column, change } = edits[0];
  const original = path && list(source);
  const { nodes: before, region } = editableTree(
    source,
    format,
    original ? () => original : list,
    line,
    column,
    path,
  );
  const at = (line: number, column: number) =>
    before.find((node) => node.line === line && node.column === column) ?? refuse();
  const reference = (id?: string) => {
    const parts = id?.match(/^(?:line:(\d+):col:(\d+)|.+?:(\d+):(\d+))(?::([a-fA-F0-9]+))?$/);
    if (!parts || (parts[5] && parts[5] !== '00000000')) refuse();
    return parts[1] ? at(+parts[1], +parts[2] + 1) : at(+parts[3], +parts[4]);
  };
  const target = at(line, column);
  // Emit untouched spans, tracking the new position of each original opening
  // tag, including descendants of a moved node and identical siblings.
  const origins = new Map<number, ElementRange>();
  let code = '';
  function copy(start: number, end: number) {
    let low = 0,
      high = before.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (before[mid].start < start) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < before.length && before[i].start < end; i++) {
      const node = before[i];
      origins.set(code.length + node.start - start, node);
    }
    code += source.slice(start, end);
  }
  if (change.type === 'insert') {
    if (
      !containers.has(target.tag) ||
      change.detached ||
      change.x != null ||
      change.y != null ||
      change.width != null ||
      change.height != null ||
      change.styleTarget
    )
      refuse();
    const tag = change.tag ?? 'div';
    if (!sectioningTags.includes(tag) || !['frame', 'text'].includes(change.elementType ?? ''))
      refuse();
    copy(0, target.close);
    code += change.elementType === 'text' ? '<span>New text</span>' : '<' + tag + '></' + tag + '>';
    copy(target.close, source.length);
  } else if (change.type === 'delete') {
    if (!target.parent || (change.source && reference(change.source) !== target)) refuse();
    copy(0, target.start);
    copy(target.end, source.length);
  } else {
    if (!['reorder-sibling', 'reparent'].includes(change.type)) refuse();
    if (!target.parent || change.flow?.position || change.flow?.translate) refuse();
    const parent = change.type === 'reparent' ? reference(change.parentId) : target.parent;
    if (!containers.has(parent.tag)) refuse();
    let dest = parent.close;
    if (change.siblingId || change.type === 'reorder-sibling') {
      const sibling = reference(change.siblingId);
      if (
        sibling === target ||
        sibling.parent !== parent ||
        !['before', 'after'].includes(change.position ?? '')
      )
        refuse();
      dest = change.position === 'before' ? sibling.start : sibling.end;
    }
    if (dest > target.start && dest < target.end) refuse();
    if (parent === target.parent) {
      // Keep separators in their original slots even when siblings have different lengths.
      const peers = before.filter((n) => n.parent === parent);
      const order = peers.filter((n) => n !== target);
      order.splice(order.filter((n) => n.start < dest).length, 0, target);
      let cursor = 0;
      for (const [index, slot] of peers.entries()) {
        copy(cursor, slot.start);
        copy(order[index].start, order[index].end);
        cursor = slot.end;
      }
      copy(cursor, source.length);
    } else {
      copy(0, Math.min(dest, target.start));
      if (dest > target.end) copy(target.end, dest);
      copy(target.start, target.end);
      if (dest < target.start) copy(dest, target.start);
      copy(Math.max(dest, target.end), source.length);
    }
  }
  const delta = code.length - source.length;
  const current = region && { ...region, end: region.end + delta };
  if (
    current &&
    !path?.(code, current.start).some(
      (node) =>
        node.start === current.start && node.end === current.end && node.tag === current.tag,
    )
  )
    refuse();
  const updated = current && list(code);
  const after = ranges(code, format, updated ? () => updated : list, current);
  const remaps = after.flatMap(({ start, tag, line, column }) => {
    const old = origins.get(start);
    if (!old) return [];
    if (old.tag !== tag) refuse();
    return [
      {
        oldLine: old.line,
        oldColumn: old.column,
        oldHash: '00000000',
        newHash: '00000000',
        newCoordinates: { line, column },
      },
    ];
  });
  if (
    remaps.length !== origins.size ||
    after.length !== origins.size + Number(change.type === 'insert')
  )
    refuse();
  // Preserve selection remaps for the unchanged prefix and shifted suffix too.
  if (region && current && original && updated) {
    const { offsetAt } = indexSourceLines(source);
    const next = indexSourceLines(code);
    const outside = new Set(
      updated
        .map(({ line, column }) => next.offsetAt(line, column))
        .filter((offset) => offset < current.start || offset >= current.end),
    );
    for (const { line, column } of original) {
      const start = offsetAt(line, column);
      if (start >= region.start && start < region.end) continue;
      const moved = start < region.start ? start : start + delta;
      if (!outside.delete(moved)) refuse();
      remaps.push({
        oldLine: line,
        oldColumn: column,
        oldHash: '00000000',
        newHash: '00000000',
        newCoordinates: next.positionAt(moved),
      });
    }
    if (outside.size) refuse();
  }
  const removed =
    change.type === 'delete'
      ? before
          .filter((node) => node.start >= target.start && node.start < target.end)
          .map(({ line, column }) => ({ line, column }))
      : [];
  return { code, remaps, removed };
}
