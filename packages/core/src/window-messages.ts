// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
/** Shared by the shell and both injected bridges; no runtime imports. */
export function trustedWindowMessage(
  event: { source: unknown; origin: string; data: any },
  source: unknown,
  url: string,
  base?: string,
): boolean {
  if (!source || event.source !== source || !url) return false;
  try {
    const origin = new URL(url, base).origin;
    if (origin === 'null' || event.origin !== origin) return false;
  } catch {
    return false;
  }
  const data = event.data;
  return (
    !!data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    typeof data.type === 'string' &&
    data.type.startsWith('tenaoshi:') &&
    data.type.length <= 80
  );
}

export type EditorShortcut =
  | 'command-palette'
  | 'watch-source'
  | 'auto-layout'
  | 'undo'
  | 'redo'
  | 'delete'
  | 'duplicate'
  | 'group'
  | 'ungroup'
  | 'copy'
  | 'paste'
  | 'frame'
  | 'rectangle'
  | 'text'
  | 'cancel-tool';

/** Serialized into the preview bridge as well as used by the React editor. */
export function editorShortcut(event: KeyboardEvent, canvas = false): EditorShortcut | undefined {
  if (event.defaultPrevented || event.altKey || event.repeat || event.isComposing) return;
  const key = event.key.toLowerCase();
  if (
    key === 'k' &&
    !!event.ctrlKey !== !!event.metaKey &&
    !event.shiftKey &&
    event.keyCode !== 229
  )
    return 'command-palette';
  if (
    event.target instanceof Element &&
    event.target.closest('input, textarea, select, [contenteditable], [role="combobox"]')
  )
    return;
  if (!event.ctrlKey && !event.metaKey) {
    if (event.shiftKey && key === 'a') return 'auto-layout';
    if (event.shiftKey) return;
    if (key === 'delete' || key === 'backspace') return 'delete';
    if (
      canvas &&
      key === 'd' &&
      event.keyCode !== 229 &&
      !(event.target instanceof Element && event.target.closest('[role="textbox"]'))
    )
      return 'watch-source';
    if (key === 'f') return 'frame';
    if (key === 'r') return 'rectangle';
    if (key === 't') return 'text';
    if (key === 'escape') return 'cancel-tool';
  } else {
    if (key === 'g') return event.shiftKey ? 'ungroup' : 'group';
    if (!event.shiftKey) {
      if (key === 'd') return 'duplicate';
      if (key === 'c') return 'copy';
      if (key === 'v') return 'paste';
    }
    if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
    if (key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey) return 'redo';
  }
}

export interface PreviewSizing {
  gridItem?: boolean;
  mainAxis: 'width' | 'height' | null;
  width: string;
  height: string;
  flexGrow: string;
  flexBasis: string;
}

/** Read sizing keywords and percentages before layout resolves them to pixels. */
export function previewSizing(
  element: HTMLElement | SVGElement,
  computed: CSSStyleDeclaration,
): PreviewSizing {
  // A display:contents wrapper contributes no box to the layout tree.
  let ancestor = element.parentElement;
  let parent = ancestor && window.getComputedStyle(ancestor);
  while (ancestor && parent?.display === 'contents') {
    ancestor = ancestor.parentElement;
    parent = ancestor && window.getComputedStyle(ancestor);
  }
  const inFlow =
    !['contents', 'none'].includes(computed.display) &&
    !['absolute', 'fixed'].includes(computed.position);
  const inFlex = inFlow && parent?.display.includes('flex');
  const mainAxis =
    inFlex && parent
      ? parent.flexDirection.startsWith('row') === parent.writingMode.startsWith('horizontal')
        ? 'width'
        : 'height'
      : null;
  const { width = '', height = '', flexGrow = '', flexBasis = '' } = element.style || {};
  const styles = element.computedStyleMap?.();
  return {
    mainAxis,
    gridItem: inFlow && !!parent?.display.includes('grid'),
    width: styles?.get('width')?.toString() || width,
    height: styles?.get('height')?.toString() || height,
    flexGrow: styles?.get('flex-grow')?.toString() || flexGrow,
    flexBasis: styles?.get('flex-basis')?.toString() || flexBasis,
  };
}

/** Recognize new wrappers and the inline-only wrappers emitted before they were marked. */
export function isPreviewAutoLayoutWrapper(
  element: HTMLElement,
  source: string,
  hover: string,
  selected: string,
): boolean {
  if (element.localName !== 'div') return false;
  const marker = 'data-gl-auto-layout';
  const marked = element.getAttribute(marker) === '';
  const allowed = new Set([
    'style',
    marker,
    source,
    source + '-revision',
    hover,
    selected,
    ...(marked ? ['class'] : []),
  ]);
  return (
    element.getAttributeNames().every((name) => allowed.has(name)) &&
    (marked ||
      (element.style.display === 'flex' &&
        ['row', 'column', 'row-reverse', 'column-reverse'].includes(element.style.flexDirection)))
  );
}

// Also serialized into the preview iframe. Read synchronously during paste only.
export function assetPaste(event: ClipboardEvent) {
  const data = event.clipboardData;
  if (
    !data ||
    event.defaultPrevented ||
    (event.target instanceof Element &&
      event.target.closest(
        'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"]',
      ))
  )
    return;
  const files = data.files;
  const plain = data.getData('text/plain').trim();
  let text = files.length ? '' : plain.startsWith('<') ? plain : data.getData('image/svg+xml');
  if (!files.length && !text) {
    const html = data.getData('text/html').trim();
    if (html.length <= 32768) {
      // Chromium wraps ClipboardItem fragments and adds computed styles to
      // selections. Strip only this transport formatting before strict parsing.
      // Vite injects scripts at literal head tags, even inside this serialized function.
      const wrapper =
        /^\x3chtml>\s*\x3chead>\s*\x3c\/head>\s*\x3cbody>([\s\S]*)\x3c\/body>\s*\x3c\/html>$/i.exec(
          html,
        );
      const fragment = (wrapper?.[1] ?? html).trim();
      text = fragment.replace(/<[a-z][a-z0-9]*(?:[^<>"']|"[^"]*"|'[^']*')*>/gi, (tag) =>
        tag.replace(/\s+style\s*=\s*(?:"[^"]*"|'[^']*')|"[^"]*"|'[^']*'/gi, (part) =>
          /^\s/.test(part) ? '' : part,
        ),
      );
    }
  }
  event.preventDefault();
  return {
    type: 'tenaoshi:asset-paste',
    file: files.length === 1 ? files[0] : null,
    text: text.length > 32768 ? '' : text,
    layer: data.getData('application/x-tenaoshi-layer') === 'copy',
  };
}

// A marker distinguishes the in-memory layer from a later external copy.
// Never put source paths, markup or editor credentials on the system clipboard.
export function markLayerCopy() {
  function mark(event: ClipboardEvent) {
    event.preventDefault();
    event.clipboardData?.setData('application/x-tenaoshi-layer', 'copy');
  }
  window.addEventListener('copy', mark, { once: true, capture: true });
  setTimeout(() => window.removeEventListener('copy', mark, true), 0);
}
