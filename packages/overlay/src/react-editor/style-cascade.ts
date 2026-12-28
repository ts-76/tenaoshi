import { camelToKebab, type InspectorRule } from '@tenaoshi/core';
import {
  propertyShorthands,
  ruleKey,
  type DestinationContext,
  type StyleDestination,
} from './style-destinations.js';

export function kebabToCamel(property: string) {
  return property.startsWith('--')
    ? property
    : property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

/** Parse the preview's inline style so CSSOM expands authored shorthands. */
export function inlineDeclarations(cssText?: string): CSSStyleDeclaration | undefined {
  if (!cssText) return;
  const style = document.createElement('div').style;
  style.cssText = cssText;
  return style;
}

export function inlineOverrides(
  inline: CSSStyleDeclaration | undefined,
  property: string,
  important: readonly string[] = [],
) {
  if (!inline) return false;
  return [property, 'all'].some(
    (name) =>
      inline.getPropertyValue(name) &&
      (!important.includes(property) || inline.getPropertyPriority(name) === 'important'),
  );
}

function parseDeclaration(property: string, value: string) {
  const style = document.createElement('div').style;
  style.setProperty(property, value);
  return style;
}

export function declarationProperties(property: string, value: string) {
  const style = parseDeclaration(property, value);
  return style.length ? Array.from(style) : [property];
}

const logical: Record<string, string> = {
  top: 'block-start',
  bottom: 'block-end',
  left: 'inline-start',
  right: 'inline-end',
};
/** The physical property and its logical twin for horizontal writing: `padding-block` also sets `padding-top`. */
export function equivalentProperties(property: string) {
  const match =
    /^(padding|margin)-(top|bottom|left|right)$/.exec(property) ??
    /^()(top|bottom|left|right)$/.exec(property);
  if (!match) return [property];
  return [property, match[1] ? `${match[1]}-${logical[match[2]]}` : `inset-${logical[match[2]]}`];
}

export function authoredInlineDeclarations(
  declarations: Record<string, string | null>,
  cssText?: string,
) {
  const rendered = inlineDeclarations(cssText);
  return Object.entries(declarations).flatMap(([key, raw]) => {
    if (raw === null) return [];
    const property = camelToKebab(key);
    const browserValue = rendered?.getPropertyValue(property) ?? '';
    const value = CSS.supports(property, raw)
      ? raw
      : /^-?[\d.]+$/.test(raw) &&
          /^-?[\d.]+px$/.test(browserValue) &&
          Number(raw) === parseFloat(browserValue)
        ? browserValue
        : '';
    return [{ key, property, value, affected: declarationProperties(property, value) }];
  });
}

/** Utility classes and StyleX may reorder shorthands, so move their individual sides when possible. */
export function expandedInlineValues(
  declarations: ReturnType<typeof authoredInlineDeclarations>,
  edited: ReadonlySet<string>,
) {
  const values = new Map<string, string>();
  for (const { property, value, affected } of declarations) {
    const parsed = parseDeclaration(property, value);
    const longhands = affected.map((name) => [name, parsed.getPropertyValue(name)] as const);
    const entries = longhands.some(([, value]) => !value)
      ? [[property, value] as const]
      : longhands;
    for (const [name, value] of entries) {
      if (edited.has(name)) continue;
      values.delete(name);
      values.set(name, value);
    }
  }
  return [...values];
}

/** Include declarations that overlap the removed shorthand so their source order is retained. */
export function overlappingInlineDeclarations(
  declarations: ReturnType<typeof authoredInlineDeclarations>,
  properties: string[],
) {
  const footprint = (names: string[]) => names.flatMap((name) => equivalentProperties(name));
  const affected = new Set(
    footprint(
      properties.flatMap((property) => [
        ...declarationProperties(camelToKebab(property), 'var(--tenaoshi-value)'),
        ...propertyShorthands(kebabToCamel(property)).filter((shorthand) =>
          declarations.some((item) => item.property === shorthand),
        ),
      ]),
    ),
  );
  const selected = new Set<string>();
  let added: boolean;
  do {
    added = false;
    for (const item of declarations) {
      if (selected.has(item.key)) continue;
      const names = footprint([item.property, ...item.affected]);
      if (item.property !== 'all' && !names.some((name) => affected.has(name))) continue;
      selected.add(item.key);
      for (const name of names) affected.add(name);
      added = true;
    }
  } while (added);
  return declarations.filter((item) => selected.has(item.key));
}

type Specificity = [number, number, number];
const compareSpecificity = (a: Specificity, b: Specificity) =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const unknownSpecificity: Specificity = [Number.MAX_SAFE_INTEGER, 0, 0];

/** Score the strongest arm of a selector list. */
function specificity(selector: string): Specificity {
  const tokens =
    selector.match(
      /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:[\w\u0080-\uffff-]|\\.)+|[^\s]/g,
    ) ?? [];
  let index = 0;
  function list(): Specificity {
    let max: Specificity = [0, 0, 0];
    let score: Specificity = [0, 0, 0];
    while (index < tokens.length) {
      const token = tokens[index++];
      if (token === ')') break;
      if (token === ',') {
        if (compareSpecificity(score, max) > 0) max = score;
        score = [0, 0, 0];
      } else if (token === '#' || token === '.') {
        score[token === '#' ? 0 : 1]++;
        index++;
      } else if (token === '[') {
        score[1]++;
        while (index < tokens.length && tokens[index++] !== ']') {
          /* Skip attribute contents. */
        }
      } else if (token === ':') {
        const element = tokens[index] === ':';
        if (element) index++;
        const name = tokens[index++]?.toLowerCase();
        if (tokens[index] === '(') {
          index++;
          if (['is', 'not', 'has'].includes(name)) {
            list().forEach((count, i) => {
              score[i] += count;
            });
          } else {
            let depth = 1;
            while (index < tokens.length && depth) {
              const argument = tokens[index++];
              if (argument === '(') depth++;
              if (argument === ')') depth--;
            }
            if (name !== 'where') score = unknownSpecificity.slice() as Specificity;
          }
        } else
          score[
            element || ['before', 'after', 'first-line', 'first-letter'].includes(name) ? 2 : 1
          ]++;
      } else if (tokens[index] === '|' && tokens[index + 1] !== '|') {
        index++;
      } else if (/^[\w\u0080-\uffff-]/.test(token)) score[2]++;
      else if (!/^(?:[*>+~|]|\/\*)/.test(token)) return unknownSpecificity;
    }
    return compareSpecificity(score, max) > 0 ? score : max;
  }
  return list();
}

function ruleSpecificity(rule: { selector: string; matchedSelectors?: string[] }): Specificity {
  return rule.matchedSelectors?.length
    ? rule.matchedSelectors
        .map(specificity)
        .reduce((max, score) => (compareSpecificity(score, max) > 0 ? score : max))
    : specificity(rule.selector);
}

type Flow = { writingMode?: string; direction?: string };

export function viewportStyleFlow(flowTrace: {
  ancestors: { trace: import('@tenaoshi/core').DeclarationTrace; direction?: string }[];
  complete: boolean;
}): Flow | undefined {
  function inheritedValue(
    property: 'writing-mode' | 'direction',
    initial: string,
    keywords: RegExp,
  ) {
    for (const { trace, direction } of flowTrace.ancestors) {
      if (trace.incomplete) return;
      // The `all` shorthand does not reset direction.
      const rows = trace.rows.filter(
        (row) =>
          row.property === property || (property === 'writing-mode' && row.property === 'all'),
      );
      const ranked = rankDeclarations({ ...trace, rows });
      const winner = ranked.find(({ status }) => status === 'Applied');
      if (winner) {
        const value = winner.row.value.trim().toLowerCase();
        if (value === 'inherit' || value === 'unset') continue;
        if (value === 'initial') return initial;
        return keywords.test(value) ? value : undefined;
      }
      if (ranked.some(({ status }) => status === 'Unknown')) return;
      if (property === 'direction' && direction) {
        const value = direction.toLowerCase();
        return keywords.test(value) ? value : undefined;
      }
    }
    if (flowTrace.complete) return initial;
  }

  const writingMode = inheritedValue(
    'writing-mode',
    'horizontal-tb',
    /^(horizontal-tb|vertical-(rl|lr)|sideways-(rl|lr))$/,
  );
  const direction = inheritedValue('direction', 'ltr', /^(ltr|rtl)$/);
  if (writingMode && direction) return { writingMode, direction };
}

export function previewNames(name: string, { writingMode = 'horizontal-tb', direction }: Flow) {
  const vertical = /^(vertical|sideways)-/.test(writingMode);
  const rtl = direction === 'rtl';
  const size = /^(min-|max-)?(width|height)$/.exec(name);
  if (size) {
    const axis = (size[2] === 'width') !== vertical ? 'inline' : 'block';
    return [name, (size[1] ?? '') + axis + '-size', 'all'];
  }
  if (name === 'overflow-x' || name === 'overflow-y')
    return [
      name,
      (name === 'overflow-x') !== vertical ? 'overflow-inline' : 'overflow-block',
      'all',
    ];
  const sides = ['top', 'right', 'bottom', 'left'];
  const start = vertical
    ? rtl !== (writingMode === 'sideways-lr')
      ? 'bottom'
      : 'top'
    : rtl
      ? 'right'
      : 'left';
  const block = vertical ? (writingMode.endsWith('-rl') ? 'right' : 'left') : 'top';
  const logicalSide = (side: string) => {
    const inline = (side === 'left' || side === 'right') !== vertical;
    return (inline ? 'inline-' : 'block-') + (side === (inline ? start : block) ? 'start' : 'end');
  };
  if (sides.includes(name)) return [name, 'inset-' + logicalSide(name), 'all'];
  const corner = /^border-(top|bottom)-(left|right)-radius$/.exec(name);
  if (corner) {
    const [y, x] = [logicalSide(corner[1]).split('-')[1], logicalSide(corner[2]).split('-')[1]];
    return [name, 'border-' + (vertical ? x + '-' + y : y + '-' + x) + '-radius', 'all'];
  }
  const alias = name.replace(
    /^(margin|padding|border)-(top|right|bottom|left)\b/,
    (_, prefix, side) => prefix + '-' + logicalSide(side),
  );
  return [name, alias, 'all'];
}

export function previewLonghands(name: string) {
  if (name === 'overflow') return ['overflow-x', 'overflow-y'];
  if (name === 'border-radius')
    return ['top-left', 'top-right', 'bottom-left', 'bottom-right'].map(
      (corner) => 'border-' + corner + '-radius',
    );
  if (/^border-(width|style|color)$/.test(name))
    return ['top', 'right', 'bottom', 'left'].map((side) => 'border-' + side + name.slice(6));
  return [name];
}

export function hasLogicalAlias(property: string) {
  return previewLonghands(camelToKebab(property)).some((name) => {
    const [, alias] = previewNames(name, {});
    return alias !== name && alias !== 'all';
  });
}

export function possiblePreviewNames(name: string) {
  // Sideways modes use the same aliases as vertical modes, swapping inline
  // start and end when necessary. Both directions are already included.
  return [
    ...new Set(
      ['horizontal-tb', 'vertical-rl', 'vertical-lr'].flatMap((writingMode) =>
        ['ltr', 'rtl'].flatMap((direction) => previewNames(name, { writingMode, direction })),
      ),
    ),
  ];
}

/** Only rank declarations the preview actually matched, independently of the edit target. */
export function previewOrigin(
  rules: readonly InspectorRule[],
  inline: CSSStyleDeclaration | undefined,
  property: string,
  proposed?: InspectorRule,
  flow: Flow = {},
) {
  const origins = previewLonghands(camelToKebab(property)).map((name) =>
    longhandOrigin(rules, inline, previewNames(name, flow), proposed),
  );
  return origins.every((origin) => origin === origins[0]) ? origins[0] : 'mixed';
}

/**
 * Whether a stronger CSS rule would hide a base-state edit saved to `destination`.
 * Returns false when the observed rules cannot settle the order.
 */
export function editIsOverridden(
  context: Pick<DestinationContext, 'state' | 'matchedRules' | 'cascadeIncomplete'>,
  destination: StyleDestination | undefined,
  inline: CSSStyleDeclaration | undefined,
  property: string,
  flow: Flow = {},
) {
  if (context.state || context.cascadeIncomplete) return false;
  let rules = context.matchedRules ?? [];
  let target: InspectorRule;
  if (destination?.kind === 'css') {
    target = destination.destination.rule;
    if (!target.cascade || (target.media && !target.matchesViewport && !target.matchesMedia))
      return false;
  } else if (destination?.kind === 'new-rule' && !destination.media) {
    // The rule does not exist yet. Placing it last means a tie never warns.
    target = {
      file: destination.file,
      selector: destination.selector,
      media: null,
      cascade: { properties: [], important: [] },
    };
    rules = [...rules, target];
  } else return false;
  return previewLonghands(camelToKebab(property)).some((name) => {
    const winner = longhandOrigin(rules, inline, previewNames(name, flow), target);
    return (
      !!winner &&
      winner !== 'inline' &&
      winner.container !== 'unknown' &&
      // Rules carry no layer order, so two layered rules cannot be ranked here.
      !(winner.layered && target.layered) &&
      ruleKey(winner) !== ruleKey(target)
    );
  });
}

function longhandOrigin(
  rules: readonly InspectorRule[],
  inline: CSSStyleDeclaration | undefined,
  names: string[],
  proposed?: InspectorRule,
): InspectorRule | 'inline' | undefined {
  const aliases = new Set(names);
  const matches = (name: string) => aliases.has(name);
  const hasInline = names.some((name) => inline?.getPropertyValue(name));
  const inlineImportant = names.some((name) => inline?.getPropertyPriority(name) === 'important');
  let winner: InspectorRule | undefined;
  let important = false;
  for (const rule of rules) {
    if (rule.media && !rule.matchesViewport && !rule.matchesMedia) continue;
    const cascade = rule.cascade;
    const writing = proposed && ruleKey(rule) === ruleKey(proposed);
    if (!cascade || (!writing && !cascade.properties.some(matches))) continue;
    const priority = cascade.important.some(matches);
    if (winner) {
      if (important !== priority) {
        if (important) continue;
      } else if (winner.layered !== rule.layered) {
        // Unlayered declarations win normally, but !important reverses the order.
        if (priority ? winner.layered : !winner.layered) continue;
      } else if (compareSpecificity(ruleSpecificity(winner), ruleSpecificity(rule)) > 0) continue;
    }
    winner = rule;
    important = priority;
  }
  if (hasInline && (inlineImportant || !important)) return 'inline';
  return winner;
}

function migrationOverlap(keys: ReadonlySet<string>) {
  const footprint = (name: string) =>
    declarationProperties(name, 'var(--tenaoshi-value)').flatMap(equivalentProperties);
  // Compare expanded properties directly. A common shorthand alone does not
  // make two different longhands overlap.
  const expanded = new Set<string>();
  const shorthands = new Set<string>();
  function expandKeys() {
    for (const key of keys) {
      for (const prop of footprint(key)) {
        if (expanded.has(prop)) continue;
        expanded.add(prop);
        for (const shorthand of propertyShorthands(kebabToCamel(prop))) shorthands.add(shorthand);
      }
    }
  }
  // Only overlap is shared across rules. Importance and source order belong to each occurrence.
  const results = new Map<string, boolean>();
  return (name: string) => {
    if (!keys.size) return false;
    if (keys.has(name) || keys.has('all') || name === 'all') return true;
    const cached = results.get(name);
    if (cached !== undefined) return cached;
    if (!results.size) expandKeys();
    const affects =
      shorthands.has(name) ||
      footprint(name).some(
        (prop) =>
          expanded.has(prop) || propertyShorthands(kebabToCamel(prop)).some((key) => keys.has(key)),
      );
    results.set(name, affects);
    return affects;
  };
}

export function assertMigrationCascade(
  context: DestinationContext,
  destination: StyleDestination,
  properties: string[],
  options?: { file?: string; offset?: number; baseScope?: boolean; replaceImportant?: boolean },
) {
  if (context.cascadeIncomplete)
    throw new Error('Too many matching CSS rules to safely move inline styles.');
  const existing = destination.kind === 'css' ? destination.destination : undefined;
  const state =
    destination.kind === 'tailwind'
      ? destination.state
      : destination.kind === 'stylex'
        ? destination.condition.pseudo
        : undefined;
  const selector =
    existing?.rule.selector ??
    (destination.kind === 'new-rule'
      ? destination.selector
      : '.tenaoshi-utility' + (state ? ':hover' : ''));
  const score = existing ? ruleSpecificity(existing.rule) : specificity(selector);
  const file = existing?.rule.file ?? options?.file;
  const sheets = context.stylesheets?.map((sheet) => sheet.replaceAll('\\', '/')) ?? [];
  const order = (file?: string) => {
    if (!file) return -1;
    const name = file.replaceAll('\\', '/');
    const exact = sheets.indexOf(name);
    if (exact >= 0) return exact;
    const matches = sheets.flatMap((sheet, index) =>
      sheet.endsWith('/' + name) || name.endsWith('/' + sheet) ? [index] : [],
    );
    return matches.length === 1 ? matches[0] : -1;
  };
  const toSheet = order(file);
  const toOffset = existing?.source.ruleOffset ?? options?.offset;
  const keys = new Set(properties.map(camelToKebab));
  const affects = migrationOverlap(keys);
  const hints = (rule: string) =>
    `(${rule}) would override this value. Choose that rule in Edit styles in.`;
  // Keep every preview occurrence in source order. Only the first addressable
  // occurrence can be paired with a writer destination.
  const pending = new Map(context.rules.map((entry) => [ruleKey(entry.rule), entry]));
  const rules = (context.matchedRules ?? []).map((rule) => {
    const key = ruleKey(rule);
    const source = rule.cascadeOnly ? undefined : pending.get(key)?.source;
    if (source) pending.delete(key);
    return { rule, source };
  });
  rules.push(...pending.values());
  const existingIndex = existing
    ? rules.findIndex(({ rule }) => !rule.cascadeOnly && ruleKey(rule) === ruleKey(existing.rule))
    : -1;
  for (const [index, { rule, source }] of rules.entries()) {
    if (rule.media && (options?.baseScope || (!rule.matchesViewport && !rule.matchesMedia)))
      continue;
    const sameRule = index === existingIndex;
    const important = (name: string) =>
      affects(name) &&
      !(
        sameRule &&
        options?.replaceImportant &&
        source?.important?.includes(name) &&
        keys.has(name)
      );
    if (source?.important?.some(important) || rule.cascade?.important.some(important)) {
      throw new Error('An important rule ' + hints(rule.selector));
    }
    if (sameRule) continue;
    if (
      ![
        ...Object.keys(source?.declarations ?? {}),
        ...Object.keys(source?.readOnly ?? {}),
        ...(rule.cascade?.properties ?? []),
      ].some(affects)
    )
      continue;
    const comparison = compareSpecificity(ruleSpecificity(rule), score);
    if (comparison > 0) throw new Error('A more specific rule ' + hints(rule.selector));
    if (comparison !== 0) continue;
    const fromSheet = order(rule.file);
    const sameSheet = rule.file === file || (fromSheet >= 0 && fromSheet === toSheet);
    // An authored-only destination has no position in the preview's order.
    const orderedMatch = (source || existing?.rule.cascade) && index < existingIndex;
    const earlier = sameSheet
      ? source?.ruleOffset !== undefined && toOffset !== undefined
        ? source.ruleOffset < toOffset
        : orderedMatch
      : fromSheet >= 0 && toSheet >= 0 && fromSheet < toSheet;
    if (!earlier) throw new Error('An equally specific rule ' + hints(rule.selector));
  }
}

/** Explain an observed cascade without using it to select a write destination. */
export function rankDeclarations(trace: import('@tenaoshi/core').DeclarationTrace) {
  const candidates = trace.rows.map((row, index) => ({
    row,
    index,
    score: row.inline ? undefined : ruleSpecificity(row),
  }));
  type Candidate = (typeof candidates)[number];
  function compare(a: Candidate, b: Candidate): [number, string] {
    if (a.row.important !== b.row.important) return [a.row.important ? 1 : -1, 'Importance'];
    if (!!a.row.inline !== !!b.row.inline) return [a.row.inline ? 1 : -1, 'Inline style'];
    const layers = (a.row.layerOrder ?? Infinity) - (b.row.layerOrder ?? Infinity);
    if (layers) return [a.row.important ? -layers : layers, 'Layer order'];
    const strength = a.score && b.score ? compareSpecificity(a.score, b.score) : 0;
    return strength ? [strength, 'Specificity'] : [a.index - b.index, 'Source order'];
  }
  const active = candidates.filter(({ row }) => !row.inactive);
  const unknown =
    trace.incomplete ||
    active.some(
      ({ row, score }) => row.uncertain || score?.some((v) => v >= Number.MAX_SAFE_INTEGER),
    );
  const ranked = active.sort((a, b) => compare(b, a)[0]);
  const winner = unknown ? undefined : ranked[0];
  return candidates.map((candidate) => {
    const { row, score, index } = candidate;
    const status = row.inactive
      ? 'Inactive'
      : !winner
        ? 'Unknown'
        : winner === candidate
          ? 'Applied'
          : 'Overridden';
    const other = winner === candidate ? ranked[1] : candidate;
    return {
      row,
      index,
      status,
      score: score?.every((v) => v < Number.MAX_SAFE_INTEGER) ? score.join('-') : undefined,
      reason: winner && other && !row.inactive ? compare(winner, other)[1] : undefined,
    };
  });
}
