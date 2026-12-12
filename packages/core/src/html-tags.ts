/** Elements whose tag the editor may switch, by what they may hold. Shared by the writer and the editor. */
export const sectioningTags = [
  'div',
  'section',
  'article',
  'aside',
  'header',
  'footer',
  'nav',
  'figure',
  'blockquote',
];
export const textTags = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'strong', 'em', 'small'];

/** Restrictions that apply through intermediate wrappers, not just direct children. */
export function forbiddenFrameAncestor(tag: string, ancestor: string, namedForm = false) {
  if (tag === 'header' || tag === 'footer')
    return ['header', 'footer', 'address'].includes(ancestor);
  if (tag === 'main') {
    if (ancestor === 'form') return namedForm;
    return !['html', 'body', 'div'].includes(ancestor) && !ancestor.includes('-');
  }
  return (
    ancestor === 'address' &&
    (/^(h[1-6]|hgroup)$/.test(tag) ||
      ['section', 'article', 'nav', 'aside', 'address'].includes(tag))
  );
}
