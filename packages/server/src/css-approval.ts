import postcss from 'postcss';
import type { AnnotationFileChange } from '@tenaoshi/core';
import { contentDigest } from './mutation-service.js';

export type CssProgress = {
  key: string;
  original: string;
  ids: string[];
  notes: string[];
  applied: string[];
  rejected: string[];
};
type Part = { id: string; label: string; start: number; end: number; value: string };

// Only split value spans. Reassembling every span must reproduce the exact
// proposed bytes, including comments, priority, selectors and whitespace.
export function cssApproval(
  batch: string,
  key: string,
  original: string,
  change: AnnotationFileChange,
) {
  const unsupported =
    'Only independent static CSS values can be separated. Apply this proposal together.';
  const dependent = 'Overlapping declarations or dependencies require approval together.';
  if (/\.module\.css$/i.test(change.file) || contentDigest(original) !== change.expectedDigest)
    return { reason: unsupported };
  try {
    const root = postcss.parse(original),
      next = postcss.parse(change.content);
    const parts: Part[] = [];
    const families = new Set<string>();
    const family = (prop: string) =>
      prop
        .toLowerCase()
        .replace(/^-(?:webkit|moz)-/, '')
        .replace(/^(margin|padding|background|border|font)-.*$/, '$1')
        .replace(/^(?:grid-)?(?:row-|column-)?gap$/, 'gap')
        .replace(/^line-height$/, 'font')
        .replace(/^(inline|block)-size$/, 'size')
        .replace(/^(width|height)$/, 'size');
    const affected = (prop: string) => {
      const name = family(prop);
      if (name !== 'padding' && name !== 'margin') return [name];
      if (/^(?:padding|margin)-(?:top|right|bottom|left)$/.test(prop.toLowerCase()))
        return [prop.toLowerCase()];
      return ['top', 'right', 'bottom', 'left'].map((side) => name + '-' + side);
    };
    const footprints = new Map<string, string[]>();
    const footprint = (prop: string) => {
      const cached = footprints.get(prop);
      if (cached) return cached;
      const names = affected(prop);
      footprints.set(prop, names);
      return names;
    };
    const bom = Number(original.startsWith('\uFEFF'));
    for (const [i, rule] of root.nodes.entries()) {
      const other = next.nodes[i];
      if (rule.type !== 'rule' || other?.type !== 'rule') continue;
      for (const [j, d] of rule.nodes.entries()) {
        const n = other.nodes[j];
        if (d.type !== 'decl' || n?.type !== 'decl' || d.value === n.value) continue;
        if (
          !d.source?.start ||
          !/^(?:color|background-color|opacity|font-size|font-weight|line-height|width|height|border-radius|(?:padding|margin)(?:-(?:top|right|bottom|left))?|(?:row-|column-)?gap)$/.test(
            d.prop,
          ) ||
          ![d.value, n.value].every(
            (v) =>
              /^(?:#[a-f0-9]{3,8}|[a-z]+|-?(?:\d*\.)?\d+(?:px|%)?(?: +-?(?:\d*\.)?\d+(?:px|%)?){0,3})$/i.test(
                v,
              ) && !/^(?:inherit|unset|revert|initial|currentcolor)$/i.test(v),
          )
        )
          return { reason: unsupported };
        const names = footprint(d.prop);
        const changed = new Set(names);
        // Different selectors can match the same element. Check all changed declarations together.
        if (
          names.some((name) => families.has(name)) ||
          rule.nodes.some(
            (x) =>
              x !== d &&
              x.type === 'decl' &&
              (x.prop === 'all' ||
                x.prop.includes('\\') ||
                footprint(x.prop).some((name) => changed.has(name))),
          ) ||
          root.nodes.some((x) => x !== rule && x.type === 'rule' && x.selector === rule.selector)
        )
          return { reason: dependent };
        for (const name of names) families.add(name);
        const start = bom + d.source.start.offset + d.prop.length + (d.raws.between ?? ':').length;
        if (original.slice(start, start + d.value.length) !== d.value || parts.length >= 32)
          return { reason: unsupported };
        const id =
          'css-' +
          contentDigest(
            JSON.stringify([batch, key, change.file, change.expectedDigest, start, n.value]),
          );
        parts.push({
          id,
          label: rule.selector.slice(0, 120) + ' · ' + d.prop,
          start,
          end: start + d.value.length,
          value: n.value,
        });
      }
    }
    function render(ids: Set<string>) {
      let result = '',
        offset = 0;
      for (const part of parts)
        if (ids.has(part.id)) {
          result += original.slice(offset, part.start) + part.value;
          offset = part.end;
        }
      return result + original.slice(offset);
    }
    if (render(new Set(parts.map((p) => p.id))) !== change.content) return { reason: unsupported };
    if (parts.length < 2) return {};
    return { parts, render };
  } catch {
    return { reason: unsupported };
  }
}
