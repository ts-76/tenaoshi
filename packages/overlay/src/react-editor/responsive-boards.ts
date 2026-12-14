export const viewportPresets = [
  { value: 'desktop', label: 'Desktop' },
  { value: 'tablet', label: 'Tablet', width: 768 },
  { value: 'mobile', label: 'Mobile', width: 390 },
  { value: 'custom', label: 'Custom' },
  { value: 'phone', label: 'iPhone 14', width: 390, height: 844 },
  { value: 'pixel', label: 'Pixel 7', width: 412, height: 915 },
  { value: 'ipad', label: 'iPad Air', width: 820, height: 1180 },
  { value: 'laptop', label: 'Laptop', width: 1440, height: 900 },
] satisfies { value: string; label: string; width?: number; height?: number }[];

export const boardGap = 16;

export function responsiveBoards(desktop: number, active: string, width: number) {
  return viewportPresets.flatMap((preset, order) => {
    if ((preset.value === 'custom' || preset.height) && active !== preset.value) return [];
    return [
      { ...preset, order, width: preset.value === active ? width : (preset.width ?? desktop) },
    ];
  });
}

// Preserve the proxy prefix and never resolve a page-supplied path as an origin.
export function comparisonUrl(previewUrl: string, path: string, suffix = '') {
  const base = new URL(previewUrl);
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return previewUrl;
  const url = new URL(previewUrl);
  url.pathname = base.pathname + path.slice(1);
  if (!url.pathname.startsWith(base.pathname)) return previewUrl;
  if (suffix.startsWith('?') || suffix.startsWith('#')) return url.href + suffix;
  return url.href;
}

export const minCustomWidth = 240;
export const maxCustomWidth = 4096;
export const maxPages = 6;
export const maxBoardPosition = 32768;
export const minBoardHeight = 120;
export const maxBoardHeight = 4096;
export type BoardScheme = 'system' | 'light' | 'dark';
export type PageBoard = {
  path: string;
  width: number;
  height?: number;
  scheme?: BoardScheme;
  x?: number;
  y?: number;
};
export type PageLayout = { active: number; pages: PageBoard[] };

export function boardPositions(pages: PageBoard[], defaultHeight: number) {
  let next = 0;
  return pages.map((page) => {
    const x = page.x ?? Math.min(next, maxBoardPosition);
    next = Math.max(next, x + page.width + 32);
    return { x, y: page.y ?? 0, width: page.width, height: page.height ?? defaultHeight };
  });
}

function inRange(value: number | undefined, min: number, max: number) {
  return value === undefined || (Number.isInteger(value) && value >= min && value <= max);
}

// Store only explicit app paths. Never persist a preview's query or fragment.
export function validPagePath(path: string) {
  return (
    typeof path === 'string' &&
    path.length <= 1024 &&
    /^\/(?!\/)/.test(path) &&
    !/[?#\\\s]|%(?:2f|5c|25)|(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path) &&
    safeDecodedPath(path)
  );
}

function safeDecodedPath(path: string) {
  try {
    const decoded = decodeURIComponent(path);
    return (
      !/^\/__tenaoshi(?:_proxy__)?(?:\/|$)/i.test(decoded) &&
      !Array.from(decoded).some((c) => c.charCodeAt(0) < 32)
    );
  } catch {
    return false;
  }
}

export function validPageLayout(value: unknown): value is PageLayout {
  const layout = value as PageLayout | undefined;
  return (
    Array.isArray(layout?.pages) &&
    layout.pages.length >= 2 &&
    layout.pages.length <= maxPages &&
    Number.isInteger(layout.active) &&
    layout.active >= 0 &&
    layout.active < layout.pages.length &&
    layout.pages.every(
      (page) =>
        validPagePath(page?.path) &&
        Number.isInteger(page.width) &&
        page.width >= minCustomWidth &&
        page.width <= maxCustomWidth &&
        inRange(page.height, minBoardHeight, maxBoardHeight) &&
        inRange(page.x, 0, maxBoardPosition) &&
        inRange(page.y, 0, maxBoardPosition) &&
        (page.scheme === undefined || ['system', 'light', 'dark'].includes(page.scheme)),
    )
  );
}
