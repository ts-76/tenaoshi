import { normalizeColor } from './colors.js';
import { contrastRatio } from './generate.js';
import type { Occurrence } from './index.js';

// A known primary value makes the fallback irrelevant. Require a single var()
// expression so a trailing background layer cannot be mistaken for a color.
function reference(raw: string) {
  const match = /^var\(\s*(--[\w-]+)\s*([,)])/i.exec(raw);
  if (!match) return;
  if (match[2] === ')') return match[0] === raw ? match[1] : undefined;
  let depth = 1;
  for (let i = match[0].length; i < raw.length; i++) {
    if (raw[i] === '(') depth++;
    if (raw[i] === ')' && --depth === 0) return i === raw.length - 1 ? match[1] : undefined;
  }
}

export function accessibilityCollector(limit = Infinity) {
  const blocks = new Map<string, Map<string, Occurrence>>();
  const definitions = new Map<string, string | null>();
  const globals = new Set<string>();
  let count = 0;
  function record(site: Occurrence, raw: string, block?: number) {
    const name = site.property;
    if (name.startsWith('--')) {
      if (++count > limit) return false;
      definitions.set(name, definitions.has(name) && definitions.get(name) !== raw ? null : raw);
      return;
    }
    if (
      block === undefined ||
      !/^(color|background|background-color|background-image|font-size|font-weight)$/.test(name)
    )
      return;
    if (++count > limit) return false;
    const id = JSON.stringify([site.file, block, site.selector]);
    const props = blocks.get(id) ?? new Map<string, Occurrence>();
    props.set(name === 'background-color' ? 'background' : name, { ...site, value: raw });
    blocks.set(id, props);
  }
  function report() {
    // Share resolved tails across declarations. Stop cycles without recursive calls.
    const resolved = new Map<string, string>();
    function resolve(site?: Occurrence) {
      let raw = site?.value.trim() ?? '';
      const path = new Set<string>();
      while (true) {
        const ref = reference(raw);
        if (!ref) break;
        if (resolved.has(ref) || path.has(ref)) {
          raw = resolved.get(ref) ?? '';
          break;
        }
        path.add(ref);
        raw = globals.has(ref) ? (definitions.get(ref)?.trim() ?? '') : '';
      }
      for (const name of path) resolved.set(name, raw);
      return raw;
    }

    let checked = 0;
    type UnresolvedReason = 'foreground' | 'background' | 'missing-background' | 'background-image';
    const unresolvedSites: {
      site: Omit<Occurrence, 'value'>;
      reason: UnresolvedReason;
    }[] = [];
    function unresolved(
      { file, line, column, selector, property }: Occurrence,
      reason: UnresolvedReason,
    ) {
      unresolvedSites.push({ site: { file, line, column, selector, property }, reason });
    }
    const findings: {
      site: Occurrence;
      issue: 'contrast' | 'small-text';
      actual: number;
      threshold: number;
    }[] = [];
    for (const props of blocks.values()) {
      const font = props.get('font-size'),
        size = resolve(font);
      const px = /^(?:\d*\.)?\d+px$/.test(size) ? parseFloat(size) : 0;
      if (font && px > 0 && px < 12)
        findings.push({ site: font, issue: 'small-text', actual: px, threshold: 12 });
      const text = props.get('color');
      if (!text) continue;
      const background = props.get('background');
      const image = props.get('background-image');
      const fg = normalizeColor(resolve(text));
      const bg = normalizeColor(resolve(background));
      if (image) {
        unresolved(image, 'background-image');
        continue;
      }
      if (fg?.length !== 7 || !fg.startsWith('#')) {
        unresolved(text, 'foreground');
        continue;
      }
      if (!background || bg?.length !== 7 || !bg.startsWith('#')) {
        if (background) unresolved(background, 'background');
        else unresolved(text, 'missing-background');
        continue;
      }
      checked++;
      const weight = resolve(props.get('font-weight'));
      const threshold =
        px >= 24 || (px >= 56 / 3 && (weight === 'bold' || Number(weight) >= 700)) ? 3 : 4.5;
      const actual = contrastRatio(fg, bg);
      if (actual < threshold) findings.push({ site: text, issue: 'contrast', actual, threshold });
    }
    return { checked, unresolved: unresolvedSites.length, unresolvedSites, findings };
  }
  return {
    record,
    report,
    markGlobal(name: string) {
      globals.add(name);
    },
  };
}
