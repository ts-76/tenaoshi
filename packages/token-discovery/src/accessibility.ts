import { normalizeColor } from './colors.js';
import { contrastRatio } from './generate.js';
import type { Occurrence } from './index.js';

export function accessibilityCollector(limit = Infinity) {
  const blocks = new Map<string, Map<string, Occurrence>>();
  const definitions = new Map<string, string | null>();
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
  function resolve(site?: Occurrence) {
    const raw = site?.value.trim() ?? '';
    const ref = /^var\(\s*(--[\w-]+)\s*(?:,.*)?\)$/.exec(raw);
    return ref ? (definitions.get(ref[1]) ?? '') : raw;
  }
  function report() {
    let checked = 0,
      unresolved = 0;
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
      const fg = normalizeColor(resolve(text)),
        bg = normalizeColor(resolve(props.get('background')));
      if (
        fg?.length !== 7 ||
        bg?.length !== 7 ||
        !fg.startsWith('#') ||
        !bg.startsWith('#') ||
        props.has('background-image')
      ) {
        unresolved++;
        continue;
      }
      checked++;
      const weight = resolve(props.get('font-weight'));
      const threshold =
        px >= 24 || (px >= 56 / 3 && (weight === 'bold' || Number(weight) >= 700)) ? 3 : 4.5;
      const actual = contrastRatio(fg, bg);
      if (actual < threshold) findings.push({ site: text, issue: 'contrast', actual, threshold });
    }
    return { checked, unresolved, findings };
  }
  return { record, report };
}
