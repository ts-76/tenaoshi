import postcss from 'postcss';
import type { AnnotationFileChange, AnnotationReviewGroup } from '@tenaoshi/core';

// CSSOM expands shorthands and can lose authored order even when the
// original longhand values all agree. Keep overlapping families diff-only.
function overlaps(property: string, other: string) {
  if (property.startsWith('--')) return property === other;
  const name = other.toLowerCase().replace(/^-(?:webkit|moz)-/, '');
  if (name === property || name === 'all' || name.includes('\\')) return true;
  if (property === 'padding' || property === 'margin') return name.startsWith(property + '-');
  if (property === 'gap') return /^(?:grid-)?(?:(?:row|column)-)?gap$/.test(name);
  if (property.startsWith('border-')) return /^border(?:-|$)/.test(name);
  if (property === 'font-size' || property === 'line-height' || property === 'font-weight')
    return name === 'font';
  if (property === 'background-color') return name === 'background';
  if (property === 'width' || property === 'height')
    return /^(?:(?:inline|block)-size|logical-(?:width|height))$/.test(name);
  return false;
}

// Never inject proposed CSS text. Only recognize a single literal value edit
// in an existing, unambiguous top-level rule.
export function annotationCss(
  before: AnnotationFileChange,
  after: AnnotationFileChange,
): AnnotationReviewGroup['css'] {
  if (before.expectedDigest !== after.expectedDigest) return;
  return literalCssPatch(before.file, before.content, after.content);
}

export function literalCssPatch(
  file: string,
  original: string,
  replacement: string,
): AnnotationReviewGroup['css'] {
  if (!/\.css$/i.test(file) || /\.module\.css$/i.test(file)) return;
  try {
    const root = postcss.parse(original);
    const proposed = postcss.parse(replacement);
    let patch: AnnotationReviewGroup['css'];
    root.each((rule, i) => {
      const next = proposed.nodes[i];
      if (rule.type !== 'rule' || next?.type !== 'rule' || rule.selector !== next.selector) return;
      rule.each((decl, j) => {
        const changed = next.nodes[j];
        if (decl.type !== 'decl' || changed?.type !== 'decl' || decl.value === changed.value)
          return;
        if (
          !/^(?:color|background-color|border-color|opacity|font-size|font-weight|line-height|width|height|padding|margin|gap|border-radius|--[\w-]+)$/.test(
            decl.prop,
          ) ||
          ![decl.value, changed.value].every((value) =>
            /^(?:#[a-f\d]{3,8}|[a-z]+|(?:-?(?:\d*\.)?\d+(?:px|rem|em|%|vh|vw)?)(?: +-?(?:\d*\.)?\d+(?:px|rem|em|%|vh|vw)?){0,3})$/i.test(
              value,
            ),
          ) ||
          rule.nodes.some((n) => n !== decl && n.type === 'decl' && overlaps(decl.prop, n.prop)) ||
          root.nodes.filter((n) => n.type === 'rule' && n.selector === rule.selector).length !== 1
        )
          return;
        if (patch) return;
        patch = {
          file,
          selector: rule.selector,
          property: decl.prop,
          before: decl.value,
          after: changed.value,
          important: !!decl.important,
        };
        decl.value = changed.value;
      });
    });
    if (patch && root.toString() === replacement) return patch;
  } catch {
    // Keep the source diff available for unsupported syntax.
  }
}
