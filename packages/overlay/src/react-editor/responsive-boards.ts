export type ViewportPreset = {
  value: string;
  label: string;
  width?: number;
  height?: number;
  category?: string;
};
export type NamedViewport = ViewportPreset & { width: number; height: number };
export const viewportPresets: ViewportPreset[] = [
  { value: 'desktop', label: 'Desktop' },
  { value: 'tablet', label: 'Tablet', width: 768 },
  { value: 'mobile', label: 'Mobile', width: 390 },
  { value: 'custom', label: 'Custom' },
  { value: 'phone', category: 'Phone', label: 'iPhone 14', width: 390, height: 844 },
  { value: 'pixel', category: 'Large phone', label: 'Pixel 7', width: 412, height: 915 },
  { value: 'ipad', category: 'Tablet', label: 'iPad Air', width: 820, height: 1180 },
  { value: 'laptop', category: 'Laptop', label: 'Laptop', width: 1440, height: 900 },
  { value: 'compact', category: 'Small phone', label: 'Compact 320', width: 320, height: 568 },
  { value: 'se', category: 'Small phone', label: 'iPhone SE', width: 375, height: 667 },
  { value: 'plus', category: 'Large phone', label: 'iPhone 14 Plus', width: 428, height: 926 },
  { value: 'mini', category: 'Tablet', label: 'iPad mini', width: 768, height: 1024 },
  { value: 'pro', category: 'Tablet', label: 'iPad Pro 12.9', width: 1024, height: 1366 },
  { value: 'notebook', category: 'Laptop', label: 'Notebook 1366', width: 1366, height: 768 },
  { value: 'compact-laptop', category: 'Laptop', label: 'Notebook 1280', width: 1280, height: 800 },
];

export function validViewports(items: unknown): items is NamedViewport[] {
  if (!Array.isArray(items)) return false;
  const names = new Set(viewportPresets.map((p) => p.label.toLowerCase()));
  const ids = new Set<string>();
  for (const item of items) {
    if (
      typeof item?.label !== 'string' ||
      !item.label ||
      item.label.trim() !== item.label ||
      item.label.length > 48 ||
      typeof item.value !== 'string' ||
      !/^saved-[a-z0-9-]+$/.test(item.value) ||
      ids.has(item.value) ||
      !Number.isInteger(item.width) ||
      !inRange(item.width, minCustomWidth, maxCustomWidth) ||
      !Number.isInteger(item.height) ||
      !inRange(item.height, minBoardHeight, maxBoardHeight)
    )
      return false;
    const name = item.label.normalize('NFKC').toLowerCase();
    if (names.has(name)) return false;
    names.add(name);
    ids.add(item.value);
  }
  return true;
}

export function matchingWidths(
  desktop: number,
  saved: NamedViewport[],
  matches: (size: number) => boolean,
) {
  const groups = new Map<number, string[]>();
  for (const preset of [...viewportPresets, ...saved]) {
    const size = preset.value === 'desktop' ? desktop : preset.width;
    if (size && matches(size)) groups.set(size, [...(groups.get(size) ?? []), preset.label]);
  }
  return Array.from(groups, ([size, names]) => ({ size, label: names.join(' / ') }));
}

export const boardGap = 16;

export function responsiveBoards(
  desktop: number,
  active: string,
  width: number,
  presets = viewportPresets,
) {
  return presets.flatMap((preset, order) => {
    if ((preset.value === 'custom' || preset.height) && active !== preset.value) return [];
    return [
      { ...preset, order, width: preset.value === active ? width : (preset.width ?? desktop) },
    ];
  });
}

// Preserve the proxy prefix and never resolve a page-supplied path as an origin.
export function initialPreviewPath(search: string) {
  const path = new URLSearchParams(search).get('previewPath');
  return path &&
    /^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(path) &&
    !path.startsWith('/__tenaoshi')
    ? path
    : undefined;
}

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

export function normalizePagePath(path: string) {
  if (!validPagePath(path)) return undefined;
  return new URL(path, 'https://preview.invalid').pathname.replace(/%[\da-f]{2}/gi, (part) =>
    part.toUpperCase(),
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
