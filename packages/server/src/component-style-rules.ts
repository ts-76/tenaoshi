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
) {
  const first = changes[0];
  const { block, css, source } = locate(file, code, digest, first);
  for (const change of changes) {
    const ref = change.componentStyle;
    if (
      !ref ||
      ref.file !== file ||
      ref.index !== block.index ||
      ref.expectedDigest !== digest ||
      ref.line !== source.componentStyle.line ||
      ref.column !== source.componentStyle.column ||
      change.selector !== first.selector ||
      change.media !== null ||
      !Object.hasOwn(source.declarations, change.property) ||
      typeof change.value !== 'string' ||
      change.value.includes('<') ||
      Object.keys(change).some(
        (key) => !['componentStyle', 'selector', 'media', 'property', 'value'].includes(key),
      )
    )
      throw new Error(
        'UNSUPPORTED_OPERATION: Change only existing declarations in one component rule.',
      );
  }
  const next = transformCssRules(css, changes);
  const result = code.slice(0, block.start) + next + code.slice(block.end);
  const checked = componentStyleBlocks(file, result).find((item) => item.index === block.index);
  if (!checked || checked.start !== block.start || checked.end !== block.start + next.length)
    throw new Error('INVALID_OUTPUT: The component style boundaries changed.');
  return result;
}
