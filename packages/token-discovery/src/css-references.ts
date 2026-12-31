const boundary = /(?<![#@\w\u0080-\uffff-])url\(|[()]/gi;
const reference = /(?<![#@\w\u0080-\uffff-])var\([ \t\r\n\f]*(--[\w-]+)(?=[ \t\r\n\f]*[,)])/gi;

// Keep source offsets in UTF-16. A comment separates tokens, a string does not
// count as whitespace, and even a var-looking fragment inside a URL is data.
function mask(value: string) {
  const text = value.replace(
    /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g,
    (part) => (part.startsWith('/') ? ' ' : '#').repeat(part.length),
  );
  if (text.includes('\\') || /['"]|\/\*/.test(text)) return null;
  let start = 0,
    depth = 0,
    cursor = 0,
    result = '';
  for (const match of text.matchAll(boundary)) {
    if (!depth) {
      if (match[0].length === 1) continue;
      start = match.index;
      depth = 1;
    } else if (match[0] !== ')') depth++;
    else if (!--depth) {
      result += text.slice(cursor, start) + '#'.repeat(match.index + 1 - start);
      cursor = match.index + 1;
    }
  }
  return depth ? null : result + text.slice(cursor);
}

export function cssReferences(value: string) {
  return (mask(value) ?? '').matchAll(reference);
}
