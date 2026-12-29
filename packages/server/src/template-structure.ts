import type { JSXMutation } from '@tenaoshi/ast-writer';
import { sectioningTags, textTags, forbiddenFrameAncestor, hasTagAttribute } from '@tenaoshi/core';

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
function refuse(): never {
  throw new Error(
    'UNSUPPORTED_OPERATION: Choose explicitly closed static elements in one template. Edit components, bindings and control flow in source.',
  );
}

// Recognize a closed subset of markup, never skip an unfamiliar token. Adapter
// coordinates must agree with every opening tag before and after the splice.
function ranges(code: string, format: string, list: (s: string) => Point[]) {
  const nodes: ElementRange[] = [];
  const stack: ElementRange[] = [];
  const token =
    /<\/([a-z][a-z0-9]*)\s*>|<([a-z][a-z0-9]*)((?:\s+(?:class|style|id|title|href|type|role|aria-[a-z-]+|data-[a-z-]+)\s*=\s*(?:"[^"{}<>]*"|'[^'{}<>]*'))*)\s*>|[^<{}]+/y;
  let offset = 0;
  let limit = code.length;
  if (format === 'Vue') {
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
      for (const ancestor of stack) if (forbiddenFrameAncestor(tag, ancestor.tag)) refuse();
      const node = { tag, start: offset, close: 0, end: 0, parent, line: 0, column: 0 };
      nodes.push(node);
      stack.push(node);
    } else if (match[0].trim() && (!parent || containers.has(parent.tag))) refuse();
    offset = token.lastIndex;
  }
  if (stack.length || !nodes.length) refuse();
  const points = list(
    format === 'HTML' && start
      ? code.slice(0, start).replace(/[^\n]/g, ' ') + code.slice(start, limit)
      : code,
  );
  if (points.length !== nodes.length) refuse();
  const lines = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === '\n') lines.push(i + 1);
  for (const [i, point] of points.entries()) {
    const node = nodes[i];
    if (lines[point.line - 1] + point.column - 1 !== node.start) refuse();
    node.line = point.line;
    node.column = point.column;
  }
  return nodes;
}

export function templateStructureAt(
  source: string,
  format: string,
  list: (s: string) => Point[],
  line: number,
  column: number,
) {
  try {
    const node = ranges(source, format, list).find(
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
) {
  if (edits.length !== 1) refuse();
  const { line, column, change } = edits[0];
  const before = ranges(source, format, list);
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
  const after = ranges(code, format, list);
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
  const removed =
    change.type === 'delete'
      ? before
          .filter((node) => node.start >= target.start && node.start < target.end)
          .map(({ line, column }) => ({ line, column }))
      : [];
  return { code, remaps, removed };
}
