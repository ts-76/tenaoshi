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
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`[\\s:]${escaped}(?=[\\s=/>]|$)`).test(tag);
}

/** A stamp ends in `:line:column`. An app can use the same attribute for its own values. */
export function sourceStamp(value: unknown): string | undefined {
  return typeof value === 'string' && /:\d+:\d+(?::[a-f0-9]+)?$/i.test(value) ? value : undefined;
}

export function stampHTMLTemplate(
  code: string,
  filepath: string,
  sourceAttribute: string = 'data-source',
  withRevision = false,
): string {
  const revision = withRevision
    ? crypto.createHash('sha256').update(code).digest('hex')
    : undefined;
  let cleanCode = code
    .replace(/^\s*---[\s\S]*?\n---/m, (match) => ' '.repeat(match.length))
    .replace(/<!--[\s\S]*?-->/g, (match) => ' '.repeat(match.length))
    .replace(/<script[\s\S]*?<\/script>/gi, (match) => ' '.repeat(match.length))
    .replace(/<style[\s\S]*?<\/style>/gi, (match) => ' '.repeat(match.length))
    // Document metadata is not on the canvas, and the Svelte compiler rejects attributes on <title>.
    .replace(/<svelte:head[\s\S]*?<\/svelte:head>/gi, (match) => ' '.repeat(match.length));

  const tagRegex = /<([a-zA-Z][a-zA-Z0-9.-]*)/g;
  let match: RegExpExecArray | null;
  let offset = 0;
  let result = code;

  while ((match = tagRegex.exec(cleanCode)) !== null) {
    const tagName = match[1];
    // Not stamped: non-visual tags, and the document scaffolding. Scripts add elements to <body>;
    // with a stamp there, each such element would look like an authored one.
    if (
      [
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
      ].includes(tagName.toLowerCase())
    ) {
      continue;
    }

    // A component tag (`<PlanCard>`, `<Card.Header>`) is not an element. In Vue the attribute would
    // fall through to the component's root element and replace that element's own stamp.
    if (/^[A-Z]/.test(tagName) || tagName.includes('.')) continue;

    const index = match.index;
    // `<svelte:head>` and other namespaced tags: an attribute placed after "svelte" would break the tag.
    if (cleanCode[index + 1 + tagName.length] === ':') continue;
    const restOfTag = cleanCode.substring(index, index + 500);
    const tagEnd = restOfTag.indexOf('>');
    const tagContent = tagEnd !== -1 ? restOfTag.substring(0, tagEnd) : restOfTag;
    if (hasTagAttribute(tagContent, sourceAttribute)) {
      continue;
    }

    const prefix = code.substring(0, index);
    const lines = prefix.split('\n');
    const line = lines.length;
    const col = lines[lines.length - 1].length + 1;

    const sourceAttrVal =
      ` ${sourceAttribute}="${filepath}:${line}:${col}"` +
      (revision && !hasTagAttribute(tagContent, sourceAttribute + '-revision')
        ? ` ${sourceAttribute}-revision="${revision}"`
        : '');
    const insertPos = index + 1 + tagName.length;
    const adjustedPos = insertPos + offset;

    result = result.substring(0, adjustedPos) + sourceAttrVal + result.substring(adjustedPos);
    offset += sourceAttrVal.length;
  }

  return result;
}
