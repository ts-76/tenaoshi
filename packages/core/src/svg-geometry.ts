export const svgTools = ['rect', 'ellipse', 'circle', 'line', 'path', 'polygon'] as const;
export type SvgTool = (typeof svgTools)[number];
export type SvgPoint = { x: number; y: number };
export type SvgDraft = { tool: SvgTool; points: SvgPoint[] };
export function svgGeometry({ tool, points }: SvgDraft): Record<string, string> {
  if (
    !svgTools.includes(tool) ||
    !Array.isArray(points) ||
    points.length < 2 ||
    points.length > (tool === 'path' || tool === 'polygon' ? 256 : 2) ||
    !points.every((p) => p && [p.x, p.y].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e7))
  )
    throw Error('INVALID_OPERATION: Choose valid SVG points.');
  if (tool === 'polygon') {
    if (new Set(points.map((p) => p.x + ',' + p.y)).size < 3)
      throw Error('Choose at least three vertices.');
    return { points: points.map(({ x, y }) => x + ',' + y).join(' ') };
  }
  const [a, b] = points;
  const dx = Math.abs(b.x - a.x),
    dy = Math.abs(b.y - a.y);
  const attrs = (values: Record<string, number>) =>
    Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]));
  if (tool === 'path')
    return { d: points.map(({ x, y }, i) => (i ? 'L' : 'M') + x + ' ' + y).join(' ') };
  if (tool === 'line') return attrs({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  if (tool === 'circle' && (dx || dy)) return attrs({ cx: a.x, cy: a.y, r: Math.hypot(dx, dy) });
  if (!dx || !dy) throw Error('Choose a non-empty shape.');
  return tool === 'rect'
    ? attrs({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: dx, height: dy })
    : attrs({ cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, rx: dx / 2, ry: dy / 2 });
}

export function starVertices(bounds: readonly number[]): SvgPoint[] {
  const [x, y, w, h] = bounds;
  return Array.from({ length: 10 }, (_, i) => {
    const angle = ((i - 2.5) * Math.PI) / 5;
    const radius = Math.min(w, h) * (i % 2 ? 0.17 : 0.4);
    return {
      x: +(x + w / 2 + radius * Math.cos(angle)).toFixed(5),
      y: +(y + h / 2 + radius * Math.sin(angle)).toFixed(5),
    };
  });
}

export function polygonVertices(value: string): SvgPoint[] | undefined {
  if (value.length > 32768) return;
  const coords = value.trim().split(/\s*,\s*|\s+/);
  if (
    coords.length < 6 ||
    coords.length > 512 ||
    coords.length % 2 ||
    coords.some((n) => !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(n))
  )
    return;
  return Array.from({ length: coords.length / 2 }, (_, i) => ({
    x: Number(coords[i * 2]),
    y: Number(coords[i * 2 + 1]),
  }));
}
