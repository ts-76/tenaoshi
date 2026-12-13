import postcss from 'postcss';
import type { AnnotationFileChange, AnnotationReviewGroup } from '@tenaoshi/core';

// Never inject proposed CSS text. Only recognize a single literal value edit
// in an existing, unambiguous top-level rule.
export function annotationCss(
  before: AnnotationFileChange,
  after: AnnotationFileChange,
): AnnotationReviewGroup['css'] {
  if (
    before.expectedDigest !== after.expectedDigest ||
    !/\.css$/i.test(before.file) ||
    /\.module\.css$/i.test(before.file)
  )
    return;
  try {
    const root = postcss.parse(before.content);
    const proposed = postcss.parse(after.content);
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
          rule.nodes.filter((n) => n.type === 'decl' && n.prop === decl.prop).length !== 1 ||
          root.nodes.filter((n) => n.type === 'rule' && n.selector === rule.selector).length !== 1
        )
          return;
        if (patch) return;
        patch = {
          file: before.file,
          selector: rule.selector,
          property: decl.prop,
          before: decl.value,
          after: changed.value,
          important: !!decl.important,
        };
        decl.value = changed.value;
      });
    });
    if (patch && root.toString() === after.content) return patch;
  } catch {
    // Keep the source diff available for unsupported syntax.
  }
}
