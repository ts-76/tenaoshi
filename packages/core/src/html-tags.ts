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
export function forbiddenFrameAncestor(tag: string, ancestor: string) {
  if (tag === 'header' || tag === 'footer')
    return ['header', 'footer', 'address'].includes(ancestor);
  if (tag === 'main')
    return ['article', 'aside', 'header', 'footer', 'nav', 'address'].includes(ancestor);
  return ancestor === 'address' && ['section', 'article', 'nav', 'aside'].includes(tag);
}
