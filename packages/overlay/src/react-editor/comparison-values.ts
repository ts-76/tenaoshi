import type { ComparisonSample } from './session.js';
function missingHue(value: string) {
  // Alpha is checked separately.
  return /^oklch\(([^ ]+ [^ ]+) none[ )]/.exec(value)?.[1];
}

// CSSOM serializes fewer digits than the browser uses for a relative color.
// Only accept conversions of float32 neighbors that serialize to the same gray.
function grayConversions(probe: HTMLElement, value: string, channel: number) {
  const results = new Set<string>();
  function measure(input: string) {
    probe.style.color = '';
    probe.style.color = input;
    return probe.style.color && getComputedStyle(probe).color;
  }
  function add(input: string) {
    const pair = missingHue(measure('oklch(from ' + input + ' l c h)'));
    if (pair) results.add(pair);
  }
  add(value);
  if (!value.startsWith('color(srgb ') || !channel || !Number.isFinite(channel)) return results;
  const component = new Float32Array([channel]);
  const bits = new Uint32Array(component.buffer);
  const center = bits[0];
  const serialized = value.replace(/ \/ [^)]+\)$/, ')');
  for (const direction of [-1, 1]) {
    // Bound work even on engines with lower serialization precision.
    for (let step = 1; step <= 128; step++) {
      bits[0] = center + direction * step;
      const v = component[0];
      const candidate = 'color(srgb ' + v + ' ' + v + ' ' + v + ')';
      if (measure(candidate) !== serialized) break;
      add(candidate);
    }
  }
  return results;
}

function sameColor(first: string, second: string, colors: ReturnType<typeof comparisonColors>) {
  if (first === second) return true;
  const a = colors.lab.get(first) ?? first,
    b = colors.lab.get(second) ?? second;
  if (a === b) return true;
  function channels(value: string) {
    const m = /^oklab\(([^ ]+) ([^ ]+) ([^ )]+)(?: \/ ([^ )]+))?\)$/.exec(value);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 1)] : undefined;
  }
  const x = channels(a),
    y = channels(b);
  if (!x || !y) return false;
  // A relative color can carry an 8-bit alpha even after its original
  // rgba() source is excluded or a different reference column is selected.
  if (x[3] !== y[3]) {
    const firstOklch = first.startsWith('oklch(');
    if (firstOklch === second.startsWith('oklch(')) return false;
    const [relative, original] = firstOklch ? [x[3], y[3]] : [y[3], x[3]];
    // Only the OKLCh side may carry a rounded intermediate alpha.
    if (
      relative === 0 ||
      relative === 1 ||
      Math.abs(Math.round(original * 255) / 255 - relative) > 1e-6
    )
      return false;
  }
  const grayFirst = colors.gray.has(first);
  const original = grayFirst ? first : second;
  const gray = colors.gray.get(original);
  const relative = gray && missingHue(grayFirst ? second : first);
  if (gray && relative) {
    if (gray.has(relative)) return true;
    // Legacy rgb()/rgba() rounds channels to bytes before we see them.
    // Preserve the small OKLCh rounding allowance only for that syntax.
    if (!original.startsWith('rgb')) return false;
    const [lightness, chroma] = relative.split(' ').map(Number);
    for (const pair of gray) {
      const [l, c] = pair.split(' ').map(Number);
      if (Math.abs(l - lightness) <= 1e-6 + Number.EPSILON && Math.abs(c - chroma) <= 5e-7)
        return true;
    }
    return false;
  }
  // Compare in Oklab to avoid magnifying rounded OKLCh hue near sRGB zero.
  return x.slice(0, 3).every((v, i) => Math.abs(v - y[i]) <= 5e-6);
}

// Keep the original CSSOM text for display. Convert in the editor document so
// measuring colors cannot affect the app's selectors or mutation observers.
export function comparisonColors(samples: ComparisonSample[]) {
  const lab = new Map<string, string>();
  const gray = new Map<string, Set<string>>();
  const hasMissingHue = samples.some(
    ({ values }) => missingHue(values.color) || missingHue(values['background-color']),
  );
  const probes = new Map<string, HTMLSpanElement>();
  const grays = new Map<string, number>();
  const group = document.createElement('div');
  group.hidden = true;
  for (const sample of samples)
    for (const name of ['color', 'background-color']) {
      const value = sample.values[name];
      if (probes.has(value)) continue;
      const probe = document.createElement('span');
      group.append(probe);
      probes.set(value, probe);
      // Preserve serialized alpha: resolving legacy rgba() directly can round
      // 0.5 to 128/255 before conversion to the common color space.
      const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(value);
      const input = rgb
        ? 'color(srgb ' +
          rgb
            .slice(1, 4)
            .map((v) => Number(v) / 255)
            .join(' ') +
          ' / ' +
          (rgb[4] ?? 1) +
          ')'
        : value;
      probe.style.color = 'oklab(from ' + input + ' l a b / alpha)';
      const srgb = /^color\(srgb ([^ ]+) ([^ ]+) ([^ )]+)(?: \/ [^ )]+)?\)$/.exec(input);
      if (
        hasMissingHue &&
        srgb &&
        Number(srgb[1]) === Number(srgb[2]) &&
        Number(srgb[2]) === Number(srgb[3])
      ) {
        grays.set(value, Number(srgb[1]));
      }
    }
  document.body.append(group);
  try {
    for (const [value, probe] of probes) {
      lab.set(value, probe.style.color ? getComputedStyle(probe).color : value);
    }
    for (const [value, channel] of grays) {
      gray.set(value, grayConversions(probes.get(value)!, value, channel));
    }
  } finally {
    group.remove();
  }
  return { lab, gray };
}

export function differsFrom(
  sample: ComparisonSample,
  reference: ComparisonSample,
  name: string,
  colors: ReturnType<typeof comparisonColors>,
) {
  const a = sample.values[name],
    b = reference.values[name];
  return name === 'color' || name === 'background-color' ? !sameColor(a, b, colors) : a !== b;
}
