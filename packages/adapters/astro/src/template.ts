// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
/**
 * Position-based Astro template edits. An element is the opening tag that starts
 * exactly at line:column; its attributes are scanned with quotes and `{}`
 * expressions respected. Anything dynamic or ambiguous is refused, not guessed.
 */
import {
  classBindingKeys,
  independentClassTokens,
  formattingWhitespace,
  indexSourceLines,
  mergeInlineStyle,
} from '@tenaoshi/core';

interface Attribute {
  name: string;
  start: number;
  end: number;
  value: string | null;
  dynamic: boolean;
}
interface Tag {
  name: string;
  start: number;
  end: number;
  selfClosing: boolean;
  attributes: Attribute[];
  spread: boolean;
}

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
const invalid = (): never => {
  throw new Error(
    'UNSUPPORTED_OPERATION: This tag has a form Tenaoshi cannot read safely. Edit it in source.',
  );
};

/** Frontmatter, comments, scripts and styles blanked out, with every offset kept. */
function mask(code: string): string {
  const blank = (match: string) => match.replace(/[^\n]/g, ' ');
  return code
    .replace(/^\s*---[\s\S]*?\n---/, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/<script[\s\S]*?<\/script>/gi, blank)
    .replace(/<style[\s\S]*?<\/style>/gi, blank);
}

function tagStarts(code: string): number[] {
  const clean = mask(code),
    starts: number[] = [];
  const pattern = /<([a-zA-Z][a-zA-Z0-9.-]*)/g;
  for (let match; (match = pattern.exec(clean));) {
    if (['template', 'script', 'style'].includes(match[1].toLowerCase())) continue;
    if (clean[match.index + 1 + match[1].length] === ':') continue;
    starts.push(match.index);
  }
  return starts;
}

/** The offset after the `}` that closes the `{` at `open`, with strings and nested braces skipped. */
function closeBrace(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const char = code[i];
    if (char === '"' || char === "'" || char === '`') {
      for (i++; i < code.length && code[i] !== char; i++) if (code[i] === '\\') i++;
    } else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return i + 1;
  }
  return invalid();
}

function readTag(code: string, start: number): Tag {
  const name = /^<([a-zA-Z][a-zA-Z0-9.-]*)/.exec(code.slice(start, start + 80))?.[1] ?? invalid();
  if (!/^[a-z][a-z0-9-]*$/.test(name))
    throw new Error(
      'UNSUPPORTED_OPERATION: Components are edited where they are defined. Select an HTML element.',
    );
  const attributes: Attribute[] = [];
  let spread = false,
    i = start + 1 + name.length;
  for (;;) {
    while (/\s/.test(code[i] ?? '')) i++;
    if (i >= code.length) invalid();
    if (code[i] === '>') return { name, start, end: i + 1, selfClosing: false, attributes, spread };
    if (code.startsWith('/>', i))
      return { name, start, end: i + 2, selfClosing: true, attributes, spread };
    if (code[i] === '{') {
      spread = true;
      i = closeBrace(code, i);
      continue;
    }
    const attributeStart = i;
    while (i < code.length && !/[\s=>]/.test(code[i]) && !code.startsWith('/>', i)) i++;
    const attributeName = code.slice(attributeStart, i);
    if (!attributeName) invalid();
    let value: string | null = null,
      dynamic = false;
    if (code[i] === '=') {
      i++;
      const quote = code[i];
      if (quote === '"' || quote === "'") {
        const close = code.indexOf(quote, i + 1);
        if (close < 0) invalid();
        value = code.slice(i + 1, close);
        i = close + 1;
      } else if (quote === '{') {
        dynamic = true;
        i = closeBrace(code, i);
      } else if (quote === '`') {
        dynamic = true;
        i = code.indexOf('`', i + 1) + 1 || invalid();
      } else {
        const valueStart = i;
        while (i < code.length && !/[\s>]/.test(code[i])) i++;
        value = code.slice(valueStart, i);
      }
    }
    attributes.push({ name: attributeName, start: attributeStart, end: i, value, dynamic });
  }
}

function target(code: string, line: number, column: number): Tag | null {
  const start = indexSourceLines(code).offsetAt(line, column);
  return tagStarts(code).includes(start) ? readTag(code, start) : null;
}

function staticAttribute(
  tag: Tag,
  name: string,
  binding?: { code: string; reserved?: Set<string>; next?: string },
): Attribute | null {
  if (tag.spread)
    throw new Error(`UNSUPPORTED_OPERATION: ${name} may come from a spread attribute.`);
  const matches = tag.attributes.filter((item) => item.name === name);
  const directives = tag.attributes.filter((item) => item.name.startsWith(name + ':'));
  if (directives.length) {
    const directive = directives[0];
    const raw = binding?.code.slice(directive.start, directive.end);
    const keys =
      name === 'class' &&
      directives.length === 1 &&
      raw?.startsWith('class:list={') &&
      raw.endsWith('}') &&
      tag.attributes.every((attr) => attr === directive || !attr.dynamic || attr.name === 'style')
        ? classBindingKeys(raw.slice('class:list={'.length, -1))
        : undefined;
    if (
      !independentClassTokens(matches[0]?.value ?? undefined, keys, binding?.reserved) ||
      (binding?.next !== undefined && !independentClassTokens(binding.next, keys))
    )
      throw new Error(
        `UNSUPPORTED_OPERATION: Preserve the dynamic Astro ${name} directive in source.`,
      );
  }
  if (matches.length > 1)
    throw new Error('UNSUPPORTED_OPERATION: Duplicate attributes are ambiguous.');
  if (matches[0]?.dynamic)
    throw new Error(`UNSUPPORTED_OPERATION: Preserve the dynamic Astro ${name} in source.`);
  return matches[0] ?? null;
}

function checked(before: string, after: string): string {
  if (tagStarts(after).length !== tagStarts(before).length)
    throw new Error('INVALID_OUTPUT: The edit changed the template structure.');
  return after;
}

function setAttribute(
  code: string,
  line: number,
  column: number,
  name: string,
  next: (current: string) => string | null,
  templateClass = false,
): string {
  const tag = target(code, line, column);
  if (!tag) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const current = staticAttribute(tag, name, templateClass ? { code } : undefined);
  const previous = current?.value ?? '';
  const value = next(previous);
  if (value === previous) return code;
  if (templateClass && value !== null) staticAttribute(tag, name, { code, next: value });
  if (value === null)
    return current
      ? checked(code, code.slice(0, current.start).trimEnd() + code.slice(current.end))
      : code;
  const text = `${name}="${value.replace(/"/g, '&quot;')}"`;
  if (current) return checked(code, code.slice(0, current.start) + text + code.slice(current.end));
  const offset = tag.start + 1 + tag.name.length;
  return checked(code, code.slice(0, offset) + ' ' + text + code.slice(offset));
}

/** Every stamped template element in document order, with the one-based position of its opening tag. */
export function listAstroElements(code: string): { line: number; column: number }[] {
  const { positionAt } = indexSourceLines(code);
  return tagStarts(code).map(positionAt);
}

/** The static class of the element at line:column, or null when no such element exists. */
export function readAstroClassAt(
  code: string,
  line: number,
  column: number,
  reserved?: Set<string>,
  html = false,
): string | null {
  const tag = target(code, line, column);
  return tag
    ? (staticAttribute(tag, 'class', html ? undefined : { code, reserved })?.value ?? '')
    : null;
}

export function setAstroClassAt(
  code: string,
  line: number,
  column: number,
  classes: string,
  html = false,
): string {
  return setAttribute(code, line, column, 'class', () => classes, !html);
}

export function astroStyleBinding(code: string, line: number, column: number): string | undefined {
  const tag = target(code, line, column);
  if (!tag || tag.spread) return;
  let binding: string | undefined;
  for (const attr of tag.attributes) {
    if (attr.name === 'class:list') continue;
    if (!attr.dynamic && /^(?:class|id|title|role|(?:data|aria)-[\w-]+)$/.test(attr.name)) continue;
    if (binding !== undefined || attr.name !== 'style' || !attr.dynamic) return;
    const raw = code.slice(attr.start, attr.end);
    if (!raw.startsWith('style={') || !raw.endsWith('}')) return;
    binding = raw.slice(7, -1);
  }
  return binding;
}

export function readAstroStyleAt(code: string, line: number, column: number): string | null {
  const node = target(code, line, column);
  return node ? (staticAttribute(node, 'style')?.value ?? '') : null;
}

export function editAstroStyleAt(
  code: string,
  line: number,
  column: number,
  edit: (style: string) => string | null,
): string {
  return setAttribute(code, line, column, 'style', edit);
}

export function setAstroStyleAt(
  code: string,
  line: number,
  column: number,
  styles: Record<string, string>,
): string {
  return setAttribute(code, line, column, 'style', (current) => mergeInlineStyle(current, styles));
}

// Only a scalar declared in frontmatter and one adjacent literal. The
// expression and comments stay byte-for-byte intact, including whitespace.
function astroLiteral(code: string, tag: Tag) {
  const front =
    /^---\s*const\s+([A-Za-z_]\w*)\s*=\s*(?:\d+|'[^'\r\n\\]+'|"[^"\r\n\\]+")\s*;?\s*---(?:\r?\n|$)/.exec(
      code,
    );
  const close = code.indexOf('</' + tag.name + '>', tag.end);
  if (!front || close < 0 || tag.selfClosing) return;
  const body = code.slice(tag.end, close);
  const tokens = [...body.matchAll(/<!--[\s\S]*?-->|\{\s*([A-Za-z_]\w*)\s*\}|[^<{}]+/g)];
  if (tokens.map((m) => m[0]).join('') !== body) return;
  const parts = tokens.filter((m) => !m[0].startsWith('<!--') && m[0].trim());
  const index = parts.findIndex((m) => m[1] === front[1]);
  if (parts.length !== 2 || index < 0 || parts[1 - index][1]) return;
  const part = parts[1 - index];
  const raw = part[0].trim();
  if (/&(?!amp;|lt;|gt;|quot;|#39;|#123;|#125;)/.test(raw)) return;
  const entities: Record<string, string> = {
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&amp;': '&',
    '&#123;': '{',
    '&#125;': '}',
  };
  const start = tag.end + part.index! + part[0].indexOf(raw);
  return {
    start,
    end: start + raw.length,
    value: raw.replace(/&[^;]+;/g, (m) => entities[m]),
    edge: index === 0 ? ('end' as const) : ('start' as const),
  };
}

export function setAstroTextAt(
  code: string,
  line: number,
  column: number,
  text: string,
  literalBraces = false,
  literal?: (value: string, whole: boolean, edge?: 'start' | 'end') => void,
): string {
  const tag = target(code, line, column);
  if (!tag) throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  if (tag.spread || tag.attributes.some((item) => item.name.startsWith('set:')))
    throw new Error('UNSUPPORTED_OPERATION: Text is controlled by a directive.');
  const mixed = !literalBraces && literal && astroLiteral(code, tag);
  if (mixed) literal?.(mixed.value, false, mixed.edge);
  const close = code.indexOf('<', tag.end);
  const raw = close < 0 ? '' : code.slice(tag.end, close);
  if (
    !mixed &&
    (tag.selfClosing ||
      VOID.has(tag.name) ||
      !code.startsWith(`</${tag.name}`, close) ||
      !raw.trim() ||
      (!literalBraces && /[{}]/.test(raw)))
  ) {
    throw new Error('UNSUPPORTED_OPERATION: Select an element that holds only literal text.');
  }
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/{/g, '&#123;')
    .replace(/}/g, '&#125;');
  if (mixed) return checked(code, code.slice(0, mixed.start) + escaped + code.slice(mixed.end));
  const [lead, trail] = formattingWhitespace(raw);
  return checked(code, code.slice(0, tag.end) + lead + escaped + trail + code.slice(close));
}
