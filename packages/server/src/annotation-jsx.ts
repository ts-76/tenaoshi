import { parse } from '@babel/parser';
import { traverseFast, type JSXElement } from '@babel/types';
import type { AnnotationFileChange, AnnotationReviewGroup } from '@tenaoshi/core';

type Patch = NonNullable<AnnotationReviewGroup['jsx']>;
type Item = Patch['items'][number];

function elements(content: string) {
  const nodes = new Map<number, JSXElement>();
  traverseFast(parse(content, { sourceType: 'module', plugins: ['typescript', 'jsx'] }), (node) => {
    if (node.type === 'JSXElement') nodes.set(node.start!, node);
  });
  return nodes;
}

function identity(node: JSXElement) {
  const { name, attributes } = node.openingElement;
  if (
    name.type !== 'JSXIdentifier' ||
    !/^(div|main|article|section|header|footer|aside|ul|ol|li|p|span|strong|em|small|h[1-6])$/.test(
      name.name,
    )
  )
    return;
  const [attr] = attributes;
  if (!attr) return { tag: name.name, className: null };
  if (
    attributes.length === 1 &&
    attr.type === 'JSXAttribute' &&
    attr.name.name === 'className' &&
    attr.value?.type === 'StringLiteral'
  )
    return { tag: name.name, className: attr.value.value };
}

function leaf(node: JSXElement) {
  const id = identity(node);
  const [child] = node.children;
  if (
    id &&
    node.children.length === 1 &&
    child?.type === 'JSXText' &&
    !/[\r\n\t]/.test(child.value)
  )
    return { ...id, text: child.value };
}

function children(node: JSXElement) {
  const items = [];
  for (const child of node.children) {
    if (child.type === 'JSXText' && /^\s*$/.test(child.value) && /[\r\n]/.test(child.value))
      continue;
    if (child.type !== 'JSXElement') return;
    const item = leaf(child);
    if (!item) return;
    items.push(item);
  }
  return items;
}

// Both parses must delimit the same replacement. Every byte outside it,
// including imports and surrounding expressions, must remain unchanged.
export function annotationJsx(
  before: AnnotationFileChange,
  after: AnnotationFileChange,
): Patch | undefined {
  if (before.expectedDigest !== after.expectedDigest || !/\.[jt]sx$/i.test(before.file)) return;
  try {
    const next = elements(after.content);
    const delta = after.content.length - before.content.length;
    for (const [start, node] of elements(before.content)) {
      const other = next.get(start);
      if (
        !other ||
        node.end! + delta !== other.end ||
        before.content.slice(0, start) !== after.content.slice(0, start) ||
        before.content.slice(node.end!) !== after.content.slice(other.end!)
      )
        continue;
      const root = identity(node);
      const target = identity(other);
      if (!root || root.tag !== target?.tag || root.className !== target.className) continue;
      const loc = node.loc!.start;
      const source = before.file + ':' + loc.line + ':' + (loc.column + 1);
      const old = leaf(node),
        updated = leaf(other);
      if (old && updated && old.text !== updated.text)
        return {
          ...root,
          source,
          self: true,
          items: [{ ...root, before: old.text, after: updated.text, index: 0 }],
        };
      const from = children(node),
        to = children(other);
      if (!from?.length || from.length !== to?.length || from.length > 100) continue;
      const items: Item[] = [];
      for (const item of to) {
        const matches = from.filter((x) => x.tag === item.tag && x.className === item.className);
        const candidates =
          matches.length === 1 ? matches : matches.filter((x) => x.text === item.text);
        if (candidates.length !== 1) break;
        const index = from.indexOf(candidates[0]);
        if (items.some((x) => x.index === index)) break;
        items.push({
          tag: item.tag,
          className: item.className,
          index,
          before: from[index].text,
          after: item.text,
        });
      }
      if (
        items.length === from.length &&
        items.some((x, i) => x.index !== i || x.before !== x.after)
      )
        return { ...root, source, self: false, items };
    }
  } catch {
    // Unsupported syntax remains available in source review.
  }
}
