import { converter, parse } from 'culori';

const rgb = converter('rgb');

// Do not clip wide-gamut colors or round fractional alpha to an 8-bit byte.
// Only collapse to hex when all four channels are representable as bytes.
export function normalizeColor(raw: string) {
  const value = raw.trim().toLowerCase();
  if (
    !/^(?:#[\da-f]{3,8}|[a-z]+|(?:rgba?|hsla?|oklch)\([^()]*\))$/.test(value) ||
    /^[\da-f]+$/.test(value) ||
    /\bnone\b/.test(value)
  )
    return;
  const parsed = parse(value);
  if (!parsed) return;
  const { r, g, b, alpha = 1 } = rgb(parsed);
  const channels = [r, g, b, alpha];
  if (!channels.every(Number.isFinite)) return;
  const bytes = channels.map((x) => Math.round(x * 255));
  if (
    channels.every(
      (x, i) => Math.abs(x - bytes[i] / 255) < 1e-6 && bytes[i] >= 0 && bytes[i] <= 255,
    )
  ) {
    return (
      '#' +
      bytes
        .slice(0, bytes[3] === 255 ? 3 : 4)
        .map((x) => x.toString(16).padStart(2, '0'))
        .join('')
    );
  }
  if (parsed.mode === 'oklch')
    return (
      'oklch(' +
      [parsed.l, parsed.c, parsed.h ?? 0].join(' ') +
      (alpha === 1 ? '' : ' / ' + alpha) +
      ')'
    );
  return (
    'rgb(' +
    [r, g, b].map((x) => Number((x * 255).toFixed(8))).join(' ') +
    (alpha === 1 ? '' : ' / ' + alpha) +
    ')'
  );
}
