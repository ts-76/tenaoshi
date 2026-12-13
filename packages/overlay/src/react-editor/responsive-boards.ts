export const viewportPresets = [
  { value: 'desktop', label: 'Desktop' },
  { value: 'tablet', label: 'Tablet', width: 768 },
  { value: 'mobile', label: 'Mobile', width: 390 },
  { value: 'custom', label: 'Custom' },
] satisfies { value: string; label: string; width?: number }[];

export const boardGap = 16;

export function responsiveBoards(desktop: number, active: string, width: number) {
  return viewportPresets.flatMap((preset, order) => {
    if (preset.value === 'custom' && active !== 'custom') return [];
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
