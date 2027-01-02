import type { Occurrence } from './index.js';
export type AddOccurrence = {
  duplicate?: ((site: Occurrence) => void) | undefined;
  (
    site: Occurrence,
    raw: string,
    utility?: string,
    block?: number,
    span?: { start: number; end: number; kind: 'style' | 'utility' },
  ): false | undefined;
};

// Keep named scale keys separate from literal values. A project's theme can
// override defaults, so p-4 cannot safely be treated as 1rem.
function tailwind(token: string) {
  const base = token.slice(0, token.indexOf('[') < 0 ? undefined : token.indexOf('['));
  const utility = token.slice(base.lastIndexOf(':') + 1).replace(/^!|!$/g, '');
  const match =
    /^(p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy]|rounded|bg|text|border|fill|stroke|font|leading)-(.+)$/.exec(
      utility,
    );
  if (!match) return;
  const [, prefix, suffix] = match;
  const arbitrary = /^\[([^\]]+)\]$/.exec(suffix)?.[1]?.replaceAll('_', ' ');
  if (!arbitrary && !/^[\w.-]+$/.test(suffix)) return;
  let property: string;
  let namespace: string;
  if (/^(?:[pm]|gap|space)/.test(prefix)) {
    property = prefix.startsWith('p') ? 'padding' : prefix.startsWith('m') ? 'margin' : 'gap';
    namespace = 'spacing';
  } else if (prefix === 'rounded') {
    property = 'border-radius';
    namespace = 'radius';
  } else if (prefix === 'leading') {
    property = 'line-height';
    namespace = 'leading';
  } else if (prefix === 'font') {
    if (
      !arbitrary &&
      !/^(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/.test(suffix)
    )
      return;
    property = 'font-weight';
    namespace = 'font-weight';
  } else if (
    prefix === 'text' &&
    (arbitrary ? /^(?:\d|\.)/.test(arbitrary) : /^(?:xs|sm|base|lg|\d*xl)$/.test(suffix))
  ) {
    property = 'font-size';
    namespace = 'text';
  } else {
    property =
      prefix === 'bg'
        ? 'background-color'
        : prefix === 'border'
          ? 'border-color'
          : prefix === 'text'
            ? 'color'
            : prefix;
    namespace = 'color';
  }
  return {
    property,
    raw: arbitrary ?? suffix,
    utility: arbitrary ? undefined : '--' + namespace + '-' + suffix,
  };
}

// Unknown project-specific names require an explicit @theme declaration.
export function knownUtility(key: string) {
  return /^--(?:spacing-(?:px|\d+(?:\.\d+)?)|radius-(?:none|full|xs|sm|md|lg|\d*xl)|font-weight-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)|text-(?:xs|sm|base|lg|\d*xl)|leading-(?:none|tight|snug|normal|relaxed|loose|\d+(?:\.\d+)?)|color-(?:black|white|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950)))$/.test(
    key,
  );
}

export function scanUtilities(
  classes: string,
  location: Omit<Occurrence, 'property' | 'value'>,
  add: AddOccurrence,
  start?: number,
) {
  const seen = new Set<string>();
  for (const match of classes.matchAll(/\S+/g)) {
    const token = match[0];
    if (seen.has(token) && !add.duplicate) continue;
    if (token.length > 128) continue;
    const utility = tailwind(token);
    if (!utility) continue;
    const site = { ...location, property: utility.property, value: token };
    // Preserve the position of a repeated utility for before/after matching only.
    if (seen.has(token)) {
      add.duplicate?.(site);
      continue;
    }
    seen.add(token);
    const offset = start === undefined ? undefined : start + match.index;
    if (
      add(
        site,
        utility.raw,
        utility.utility,
        undefined,
        offset === undefined
          ? undefined
          : { start: offset, end: offset + token.length, kind: 'utility' },
      ) === false
    )
      return false;
  }
}
