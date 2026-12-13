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
