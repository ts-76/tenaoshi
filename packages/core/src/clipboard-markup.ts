// Parse a deliberately small, inert subset. Never load clipboard HTML into a DOM.
export interface ClipboardNode {
  tag: string;
  attributes: [string, string][];
  children: (ClipboardNode | string)[];
}
export function clipboardMarkup(input: string): ClipboardNode {
  function reject(): never {
    throw Error(
      'Unsupported markup. Use one static HTML or SVG element without scripts, styles or links.',
    );
  }
  if (
    typeof input !== 'string' ||
    input.length > 32768 ||
    new TextEncoder().encode(input).length > 32768 ||
    input.includes('\0') ||
    /[{}]/.test(input)
  )
    reject();
  const source = input.trim();
  let offset = 0,
    count = 0;
  function take(pattern: RegExp) {
    pattern.lastIndex = offset;
    const match = pattern.exec(source);
    if (match) offset = pattern.lastIndex;
    return match;
  }
  function element(depth: number, svg: boolean, inline: boolean): ClipboardNode {
    if (++count > 256 || depth > 16) reject();
    const tag = take(/<([a-z][a-z0-9]*)/y)?.[1] ?? reject();
    if (depth === 0 && tag === 'svg') svg = true;
    else if (svg) {
      if (!/^(g|path|rect|circle|ellipse|line|polyline|polygon|title)$/.test(tag)) reject();
    } else if (
      !/^(span|strong|em|small|b|i|br)$/.test(tag) &&
      (inline || !/^(div|p|h[1-6])$/.test(tag))
    )
      reject();
    const node: ClipboardNode = { tag, attributes: [], children: [] };
    while (take(/\s+/y)) {
      const attr = take(/([a-zA-Z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y);
      if (!attr) break;
      let name = attr[1];
      const value = attr[2] ?? attr[3];
      if (/[<>&]/.test(value)) reject();
      if (name === 'class') name = 'className';
      else if (!['title', 'aria-label'].includes(name)) {
        if (!svg) reject();
        if (name === 'xmlns' && value === 'http://www.w3.org/2000/svg') continue;
        if (/^(fill|stroke)$/.test(name)) {
          if (!/^(#[\da-f]{3,8}|[a-z]+)$/i.test(value)) reject();
        } else if (name === 'd') {
          if (!/^[MmZzLlHhVvCcSsQqTtAaEe0-9.,+\s-]+$/.test(value)) reject();
        } else if (
          /^(viewBox|width|height|x|y|x1|y1|x2|y2|cx|cy|rx|ry|r|points|opacity|stroke-width)$/.test(
            name,
          )
        ) {
          if (!/^[\d.,+%\s-]+$/.test(value)) reject();
          if (name === 'stroke-width') name = 'strokeWidth';
        } else reject();
      }
      if (node.attributes.some(([key]) => key === name)) reject();
      node.attributes.push([name, value]);
    }
    if (take(/\/>/y)) return node;
    if (!take(/>/y)) reject();
    if (tag === 'br') return node;
    while (!source.startsWith('</', offset)) {
      const text = take(/[^<]+/y)?.[0];
      if (text) {
        if (svg && tag !== 'title' && !text.trim()) continue;
        if ((svg && tag !== 'title') || /&(?!(amp|lt|gt|quot|apos);)/.test(text)) reject();
        node.children.push(
          text
            .replaceAll('&lt;', '<')
            .replaceAll('&gt;', '>')
            .replaceAll('&quot;', '"')
            .replaceAll('&apos;', "'")
            .replaceAll('&amp;', '&'),
        );
      } else {
        if (svg && tag !== 'svg' && tag !== 'g') reject();
        node.children.push(element(depth + 1, svg, tag !== 'div'));
      }
    }
    if (take(/<\/([a-z][a-z0-9]*)\s*>/y)?.[1] !== tag) reject();
    return node;
  }
  const root = element(0, false, false);
  if (offset !== source.length) reject();
  return root;
}
