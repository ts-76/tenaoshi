export const svgTools = ['rect', 'ellipse', 'circle', 'line', 'path'] as const;
export type SvgTool = (typeof svgTools)[number];
export type SvgPoint = { x: number; y: number };
export type SvgDraft = { tool: SvgTool; points: SvgPoint[] };
export function svgGeometry({ tool, points }: SvgDraft): Record<string, string> {
  if (
    !svgTools.includes(tool) ||
    !Array.isArray(points) ||
    points.length < 2 ||
    points.length > (tool === 'path' ? 256 : 2) ||
    !points.every((p) => p && [p.x, p.y].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e7))
  )
    throw Error('INVALID_OPERATION: Choose valid SVG points.');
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
