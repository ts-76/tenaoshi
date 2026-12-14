import type { Selection } from './editor-model.js';
import { explicitTrackCount, gridSource, type GridField } from './grid-tracks.js';
import { ruleKey, type DestinationContext } from './style-destinations.js';

export type GridHandle = {
  axis: 'x' | 'y';
  field: GridField;
  label: string;
  position: number;
  index: number;
  value: string;
  identity: string;
};

export function gridIdentity(target: NonNullable<ReturnType<typeof gridSource>>) {
  return JSON.stringify([ruleKey(target.rule), target.digest, target.value]);
}

export function gridDelta(handle: GridHandle, distance: number, scale: number) {
  const parts = handle.value.split(/\s+/);
  const before = parseFloat(parts[handle.index]);
  const size = Math.max(0, Number((before + Math.round(distance / scale)).toFixed(3)));
  // A one-value gap controls both axes. Expand it only when the drag
  // produces a change, preserving the untouched axis and the authored unit.
  if (handle.field === 'gap' && parts.length === 1 && size !== before) {
    parts.push(parts[0]);
    parts[handle.axis === 'x' ? 1 : 0] = size + 'px';
  } else parts[handle.index] = size + 'px';
  return { size, value: parts.join(' '), delta: size - before };
}

const pixels = /^\d+(?:\.\d+)?px$/;
export function gridHandles(context: DestinationContext, styles: Selection['styles']) {
  const handles: GridHandle[] = [];
  if (
    styles.direction === 'rtl' ||
    styles.writingMode !== 'horizontal-tb' ||
    styles.gridTransformed === 'yes' ||
    styles.transform !== 'none'
  )
    return handles;
  const borders = styles.borderWidth?.split(/\s+/) ?? [];
  for (const axis of ['x', 'y'] as const) {
    const x = axis === 'x';
    const alignment = x ? styles.justifyContent : styles.alignContent;
    if (!['normal', 'start', 'flex-start', 'stretch'].includes(alignment ?? '')) continue;
    const field = x ? 'gridTemplateColumns' : 'gridTemplateRows';
    const gap = x ? 'columnGap' : 'rowGap';
    const rendered = styles[field]?.split(/\s+/);
    if (!rendered || rendered.length > 24 || !rendered.every((part) => pixels.test(part))) continue;
    if (styles[gap] !== 'normal' && !pixels.test(styles[gap] ?? '')) continue;
    const spacing = styles[gap] === 'normal' ? 0 : parseFloat(styles[gap] ?? '');
    if (!Number.isFinite(spacing)) continue;
    const tracks = gridSource(context, field);
    const tokens = tracks?.value.trim().split(/\s+/);
    const gapField = gridSource(context, gap) ? gap : 'gap';
    const gapSource = gridSource(context, gapField);
    const sizes = gapSource?.value.trim().split(/\s+/);
    const gapIndex = x && sizes?.length === 2 ? 1 : 0;
    const border = x ? (borders[3] ?? borders[1] ?? borders[0]) : borders[0];
    let position =
      parseFloat(border ?? '0') + parseFloat((x ? styles.paddingLeft : styles.paddingTop) ?? '0');
    position -= Number((x ? styles.gridScrollLeft : styles.gridScrollTop) ?? 0);
    if (!Number.isFinite(position)) continue;
    // Computed tracks include implicit tracks, which can precede the first
    // explicit line even when both happen to have the same pixel size.
    if (!tracks || !tokens || explicitTrackCount(tracks.value) !== rendered.length) continue;
    // The first gap needs only the leading track's size. A repeated track
    // can anchor a gap without exposing its shared size as an editable token.
    const first =
      tracks.value.trim().match(/^repeat\(\s*\d+\s*,\s*([^\s)]+)\s*\)/i)?.[1] ?? tokens[0];
    if (
      rendered.length > 1 &&
      pixels.test(first) &&
      Math.abs(parseFloat(first) - parseFloat(rendered[0])) < 0.02 &&
      gapSource &&
      sizes &&
      sizes.every((size) => pixels.test(size)) &&
      Math.abs(parseFloat(sizes[gapIndex]) - spacing) < 0.02
    ) {
      handles.push({
        axis,
        field: gapField,
        position: position + parseFloat(rendered[0]) + spacing,
        index: gapIndex,
        label: x ? 'Column gap' : 'Row gap',
        value: gapSource.value.trim(),
        identity: gridIdentity(gapSource),
      });
    }
    if (tokens.length !== rendered.length) continue;
    // Only a fixed prefix has predictable boundaries. A flexible track
    // before the grip can absorb some or all of the pointer movement.
    for (const [index, part] of rendered.entries()) {
      if (
        !pixels.test(tokens[index]) ||
        Math.abs(parseFloat(tokens[index]) - parseFloat(part)) >= 0.02
      )
        break;
      position += parseFloat(part);
      handles.push({
        axis,
        field,
        position,
        index,
        label: (x ? 'Column ' : 'Row ') + (index + 1),
        value: tracks.value.trim(),
        identity: gridIdentity(tracks),
      });
      position += spacing;
    }
  }
  return handles.filter((h) => {
    const inset = Number((h.axis === 'x' ? styles.gridClipLeft : styles.gridClipTop) ?? 0);
    const extent = h.axis === 'x' ? styles.gridClientWidth : styles.gridClientHeight;
    const start = parseFloat(
      (h.axis === 'x' ? (borders[3] ?? borders[1]) : borders[0]) ?? borders[0] ?? '0',
    );
    // clientWidth and clientHeight are rounded to the nearest CSS pixel.
    return (
      extent === undefined ||
      (h.position >= start + inset && h.position <= start + Number(extent) + 0.5)
    );
  });
}
