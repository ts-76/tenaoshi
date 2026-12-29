// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
/**
 * Shared utility functions used across packages.
 */

import * as crypto from 'crypto';

export function computeNodeHash(sourceCodeSlice: string): string {
  return crypto.createHash('sha1').update(sourceCodeSlice.trim()).digest('hex').substring(0, 8);
}

/**
 * The whitespace before and after a text node to keep when its text is replaced: a run that holds a
 * line break (formatting) or that separates the text from a sibling. A same-line space at the
 * element's own edge is part of the old text, so the new text replaces it.
 */
export function formattingWhitespace(
  raw: string,
  siblings: { before?: boolean; after?: boolean } = {},
): [string, string] {
  const lead = raw.match(/^\s*/)![0],
    trail = raw.match(/\s*$/)![0];
  return [
    siblings.before || lead.includes('\n') ? lead : '',
    siblings.after || trail.includes('\n') ? trail : '',
  ];
}

/** Whether a tag's text has the attribute itself, or a Vue binding of it, not a longer name such as `data-source-id`. */
export function hasTagAttribute(tag: string, name: string): boolean {
  return tagAttributePattern(name).test(tag);
}

function tagAttributePattern(name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`[\\s:]${escaped}(?=[\\s=/>]|$)`);
}

/** A stamp ends in `:line:column`. An app can use the same attribute for its own values. */
export function sourceStamp(value: unknown): string | undefined {
  return typeof value === 'string' && /:\d+:\d+(?::[a-f0-9]+)?$/i.test(value) ? value : undefined;
}

// Exclude document scaffolding so children added by scripts never inherit a body stamp.
const unstampedTags = new Set([
  'template',
  'script',
  'style',
  'html',
  'head',
  'body',
  'title',
  'meta',
  'link',
  'base',
]);

export function stampHTMLTemplate(
  code: string,
  filepath: string,
  sourceAttribute: string = 'data-source',
  withRevision = false,
): string {
  const revision = withRevision
    ? crypto.createHash('sha256').update(code).digest('hex')
    : undefined;
  const cleanCode = code
    .replace(/^\s*---[\s\S]*?\n---/m, (match) => ' '.repeat(match.length))
    .replace(/<!--[\s\S]*?-->/g, (match) => ' '.repeat(match.length))
    .replace(/<script[\s\S]*?<\/script>/gi, (match) => ' '.repeat(match.length))
    .replace(/<style[\s\S]*?<\/style>/gi, (match) => ' '.repeat(match.length))
    // Document metadata is not on the canvas, and the Svelte compiler rejects attributes on <title>.
    .replace(/<svelte:head[\s\S]*?<\/svelte:head>/gi, (match) => ' '.repeat(match.length));

  const vue = /\.vue$/i.test(filepath);
  const tagRegex = /<([a-zA-Z][a-zA-Z0-9.-]*)/g;
  let match: RegExpExecArray | null;
  const stamp = tagAttributePattern(sourceAttribute);
  const revisionStamp = revision && tagAttributePattern(sourceAttribute + '-revision');
  const parts: string[] = [];
  let copied = 0;
  let line = 1;
  let lineStart = 0;
  let newline = code.indexOf('\n');

  while ((match = tagRegex.exec(cleanCode)) !== null) {
    const tagName = match[1];
    if (unstampedTags.has(tagName.toLowerCase())) continue;

    // A component tag (`<PlanCard>`, `<Card.Header>`) is not an element. In Vue the attribute would
    // fall through to the component's root element and replace that element's own stamp.
    if (/^[A-Z]/.test(tagName) || tagName.includes('.')) continue;

    // Vue Router registers these components globally. Stamps on router-view
    // reach the matched page as fallthrough attributes, even for a fragment.
    if (vue && /^(?:router-view|routerView|router-link|routerLink)$/.test(tagName)) continue;

    const index = match.index;
    // `<svelte:head>` and other namespaced tags: an attribute placed after "svelte" would break the tag.
    if (cleanCode[index + 1 + tagName.length] === ':') continue;
    const restOfTag = cleanCode.substring(index, index + 500);
    const tagEnd = restOfTag.indexOf('>');
    const tagContent = tagEnd !== -1 ? restOfTag.substring(0, tagEnd) : restOfTag;
    if (stamp.test(tagContent)) {
      continue;
    }

    // Masked blocks preserve offsets but replace newlines. Track positions
    // in the original source independently of the inserted attributes.
    while (newline !== -1 && newline < index) {
      line++;
      lineStart = newline + 1;
      newline = code.indexOf('\n', lineStart);
    }
    const col = index - lineStart + 1;

    const sourceAttrVal =
      ` ${sourceAttribute}="${filepath}:${line}:${col}"` +
      (revisionStamp && !revisionStamp.test(tagContent)
        ? ` ${sourceAttribute}-revision="${revision}"`
        : '');
    const insertPos = index + 1 + tagName.length;
    parts.push(code.slice(copied, insertPos), sourceAttrVal);
    copied = insertPos;
  }

  if (!copied) return code;
  parts.push(code.slice(copied));
  return parts.join('');
}
