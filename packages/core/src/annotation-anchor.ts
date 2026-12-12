export function getAnnotationPoint(
  win: Window,
  sourceAttr: string,
  point?: { x: number; y: number },
  selected?: Element | null,
) {
  const validPoint = point && Number.isFinite(point.x) && Number.isFinite(point.y);
  const hit = validPoint ? win.document.elementFromPoint(point.x, point.y) : selected;
  const element = hit?.closest('[' + sourceAttr + ']');
  const rect = element?.getBoundingClientRect();
  if (!validPoint && !rect) return undefined;
  const revision = element?.getAttribute(sourceAttr + '-revision');
  return {
    sourceDigest: revision && /^[a-f0-9]{64}$/.test(revision) ? revision : undefined,
    x: (validPoint ? point.x : rect!.left + rect!.width / 2) + win.scrollX,
    y: (validPoint ? point.y : rect!.top + rect!.height / 2) + win.scrollY,
    source: element?.getAttribute(sourceAttr) ?? undefined,
    label:
      element &&
      (element.getAttribute('aria-label') ||
        element.textContent?.trim().slice(0, 80) ||
        element.localName),
  };
}
