// Serialized into the preview bridge. Keep all runtime dependencies inside this function.
export function measureSelectionVisuals(
  element: Element,
  audit?: { pixel: CanvasRenderingContext2D | null },
) {
  const styles = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  const visible = rect.width > 0 && rect.height > 0 && styles.visibility === 'visible';

  function contrast() {
    if (
      !visible ||
      (!audit &&
        !Array.from(element.childNodes).some(
          (node) => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim(),
        ))
    )
      return null;
    let context = audit?.pixel;
    if (!audit) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      context = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!context) return null;
    const pixel = context;
    function luminance(value: string) {
      pixel.fillStyle = 'transparent';
      pixel.fillStyle = value;
      const color = String(pixel.fillStyle);
      // Canvas serializes opaque legacy colors as hex and modern colors in CSS syntax.
      if (color.startsWith('rgba(') || color.includes('/')) return null;
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillRect(0, 0, 1, 1);
      const [red, green, blue, alpha] = pixel.getImageData(0, 0, 1, 1).data;
      if (alpha !== 255) return null;
      const [r, g, b] = [red, green, blue].map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const foreground = luminance(styles.color);
    if (foreground === null) return null;
    let background: number | null = null;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const css = getComputedStyle(node);
      if (
        css.opacity !== '1' ||
        css.filter !== 'none' ||
        css.mixBlendMode !== 'normal' ||
        css.backdropFilter !== 'none' ||
        css.backgroundClip === 'text'
      )
        return null;
      if (background !== null) continue;
      if (css.backgroundImage !== 'none') return null;
      background = luminance(css.backgroundColor);
      if (background === null && css.backgroundColor !== 'rgba(0, 0, 0, 0)') return null;
    }
    if (background === null || element.getRootNode() !== document) return null;
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  }

  function inFlow(css: CSSStyleDeclaration) {
    return (
      css.position === 'static' &&
      css.transform === 'none' &&
      css.translate === 'none' &&
      css.rotate === 'none' &&
      css.scale === 'none' &&
      css.float === 'none' &&
      css.display !== 'contents'
    );
  }

  function overlap() {
    const parent = element.parentElement;
    if (
      !visible ||
      !parent ||
      parent.children.length > 100 ||
      !inFlow(styles) ||
      styles.opacity !== '1'
    )
      return null;
    const parentStyle = getComputedStyle(parent);
    if (!['flex', 'inline-flex', 'block', 'flow-root'].includes(parentStyle.display)) return null;
    let area = 0;
    for (const sibling of parent.children) {
      if (sibling === element) continue;
      const css = getComputedStyle(sibling);
      if (css.visibility !== 'visible' || css.display === 'none' || css.opacity === '0') continue;
      if (!inFlow(css)) return null;
      const bounds = sibling.getBoundingClientRect();
      const width = Math.max(
        0,
        Math.min(rect.right, bounds.right) - Math.max(rect.left, bounds.left),
      );
      const height = Math.max(
        0,
        Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top),
      );
      area = Math.max(area, width * height);
    }
    return area;
  }

  function visibleScrollOverflow(clientSize: number, scrollSize: number, overflow: string) {
    if (!visible || clientSize <= 0) return null;
    return overflow === 'visible' ? Math.max(0, scrollSize - clientSize) : 0;
  }

  return {
    contrastRatio: contrast(),
    overflowX: audit
      ? null
      : visibleScrollOverflow(element.clientWidth, element.scrollWidth, styles.overflowX),
    overflowY: audit
      ? null
      : visibleScrollOverflow(element.clientHeight, element.scrollHeight, styles.overflowY),
    siblingOverlapArea: audit ? null : overlap(),
  };
}

export type SelectionVisualSamples = ReturnType<typeof measureSelectionVisuals>;
