import { indexSourceLines, type InspectorRule } from '@tenaoshi/core';
import { componentStyleBlocks } from './component-style-blocks.js';
import {
  inspectCssRule,
  parseStylesheet,
  transformCssRules,
  type CssRuleTarget,
} from './css-rule-mutations.js';
import { sourceWriterFor } from './source-writer.js';

export const componentFile = /\.(?:vue|svelte|astro)$/i;
export type ComponentRule = CssRuleTarget & Pick<InspectorRule, 'componentStyle'>;

function locate(file: string, code: string, digest: string, target: ComponentRule) {
  const ref = target?.componentStyle;
  if (
    !componentFile.test(file) ||
    !ref ||
    ref.file !== file ||
    ref.expectedDigest !== digest ||
    !Number.isInteger(ref.index) ||
    !Number.isInteger(ref.line) ||
    !Number.isInteger(ref.column) ||
    target.media !== null ||
    typeof target.selector !== 'string' ||
    !/^(?:[a-z][\w-]*|\.[A-Za-z_][\w-]*)$/.test(target.selector)
  )
    throw new Error('INVALID_TARGET: Choose an existing component rule on the current element.');
  const blocks = componentStyleBlocks(file, code);
  const block = blocks.find((item) => item.index === ref.index);
  if (!block) throw new Error('UNSUPPORTED_OPERATION: Choose a plain scoped CSS block.');
  // The menu identifies a rule by file, selector and media. Two scoped
  // blocks with the same selector would produce the same menu entry.
  for (const other of blocks) {
    if (other.index === block.index) continue;
    const root = parseStylesheet(code.slice(other.start, other.end), 'style.css');
    if (root.nodes.some((node) => node.type === 'rule' && node.selectors.includes(target.selector)))
      throw new Error('AMBIGUOUS_TARGET: The selector occurs in multiple component style blocks.');
  }
  const writer = sourceWriterFor(file);
  const info = writer.inspectClasses(code, ref.line, ref.column);
  if (
    info.styleRestriction ||
    info.repeated ||
    !/^[a-z][\w-]*$/.test(info.tag) ||
    (target.selector !== info.tag &&
      !info.staticClasses.some((name) => target.selector === '.' + name))
  )
    throw new Error('INVALID_TARGET: The component selector does not match this static element.');
  // Validate the element against the adapter, not just the text at the offset.
  writer.inspectInlineStyles(code, ref.line, ref.column);
  const css = code.slice(block.start, block.end);
  const rule = inspectCssRule(css, target);
  if (rule.ruleOffset === undefined || !Object.keys(rule.declarations).length)
    throw new Error('AMBIGUOUS_TARGET: No unique CSS declaration in this component rule.');
  const ruleOffset = block.start + rule.ruleOffset;
  const ruleLine = indexSourceLines(code).positionAt(ruleOffset).line;
  return { block, css, source: { ...rule, ruleOffset, ruleLine, componentStyle: ref } };
}

export function inspectComponentRule(
  file: string,
  code: string,
  digest: string,
  target: ComponentRule,
) {
  return locate(file, code, digest, target).source;
}

export function transformComponentRules(
  file: string,
  code: string,
  digest: string,
  changes: (ComponentRule & { property: string; value: string })[],
  markup = code,
) {
  const grouped = new Map<number, typeof changes>();
  const seen = new Set<string>();
  for (const change of changes) {
    const { block, source } = locate(file, code, digest, change);
    const key = [block.index, source.ruleOffset, change.property].join(':');
    if (
      seen.has(key) ||
      !Object.hasOwn(source.declarations, change.property) ||
      typeof change.value !== 'string' ||
      change.value.includes('<') ||
      Object.keys(change).some(
        (key) => !['componentStyle', 'selector', 'media', 'property', 'value'].includes(key),
      )
    )
      throw new Error('UNSUPPORTED_OPERATION: Choose distinct existing component declarations.');
    seen.add(key);
    const group = grouped.get(block.index) ?? [];
    group.push(change);
    grouped.set(block.index, group);
  }
  // Resolve every edit against the original. Text may have moved a block,
  // so use its parser index and verify its content before replacing it.
  const original = componentStyleBlocks(file, code);
  const blocks = componentStyleBlocks(file, markup);
  if (!changes.length || blocks.length !== original.length)
    throw new Error('INVALID_OUTPUT: The component style boundaries changed.');
  let result = markup;
  for (const block of blocks.sort((a, b) => b.start - a.start)) {
    const old = original.find((item) => item.index === block.index);
    const css = markup.slice(block.start, block.end);
    if (!old || css !== code.slice(old.start, old.end))
      throw new Error('INVALID_OUTPUT: Markup overlaps a component style.');
    const edits = grouped.get(block.index);
    if (!edits) continue;
    const next = transformCssRules(css, edits);
    result = result.slice(0, block.start) + next + result.slice(block.end);
    const checked = componentStyleBlocks(file, result).find((item) => item.index === block.index);
    if (!checked || checked.start !== block.start || checked.end !== block.start + next.length)
      throw new Error('INVALID_OUTPUT: The component style boundaries changed.');
    grouped.delete(block.index);
  }
  if (grouped.size) throw new Error('INVALID_OUTPUT: A component style is missing.');
  return result;
}
