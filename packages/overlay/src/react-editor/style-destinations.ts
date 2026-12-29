import {
  isGeneratedStylesheet,
  camelToKebab,
  styleStatePattern,
  baseStyleSelector as baseSelector,
  type CvaEditTarget,
  componentSelector,
  type InspectorRule,
  type StyleSources,
  type StylesheetCandidate,
  type StyleState,
  type StylexStyleSource,
} from '@tenaoshi/core';
import type { CssDestination } from './editor-model.js';

export type StyleDestination =
  | {
      kind: 'new-rule';
      file: string;
      selector: string;
      media?: string | null;
      className?: string;
      alternatives?: string[];
      module?: { binding: string; key: string };
    }
  | { kind: 'tailwind'; breakpoint?: string; state?: StyleState }
  | { kind: 'stylex'; source: StylexStyleSource; condition: { pseudo?: string; media?: string } }
  | {
      kind: 'css';
      destination: CssDestination;
      appliedState?: StyleState;
      declaration?: string;
    };

export type MixedStyleRoute = string | { rule: string; declaration: string } | null;

export function sameMixedStyleRoute(
  left: MixedStyleRoute | undefined,
  right: MixedStyleRoute | undefined,
) {
  if (!left || !right || typeof left === 'string' || typeof right === 'string')
    return left === right;
  return left.rule === right.rule && left.declaration === right.declaration;
}

export interface DestinationContext {
  preferred: string;
  mixedRoutes?: ReadonlyMap<string, MixedStyleRoute>;
  tailwindScope?: string;
  width: number;
  state?: StyleState;
  sources?: StyleSources;
  rules: readonly CssDestination[];
  stylesheets?: readonly string[];
  matchedRules?: readonly InspectorRule[];
  cascadeIncomplete?: boolean;
  inlineHas(property: string): boolean;
  inlineImportant?(property: string): boolean;
  cssHas(destination: CssDestination, property: string): boolean;
  tailwindValues?(breakpoint?: string, state?: StyleState): Record<string, string>;
  stylexValues?(
    destination: Extract<StyleDestination, { kind: 'stylex' }>,
  ): Record<string, string | null>;
}

export function tailwindScopeOptions(sources?: StyleSources): ScopeOption[] {
  const scopes = sources?.editScopes;
  if (!scopes) return [];
  return [
    { value: 'element', label: `Every <${scopes.component}>` },
    ...scopes.usages.map((usage) => ({
      value: JSON.stringify(['usage', usage.name, usage.file, usage.line, usage.column]),
      label: `This <${usage.name}> · ${usage.file.split(/[\\/]/).at(-1)}:${usage.line}`,
      usage,
      reason:
        usage.reason ?? (!usage.expectedDigest ? 'The usage revision is unavailable.' : undefined),
    })),
    ...(scopes.sharedBases ?? []).map((cvaTarget) => ({
      value: JSON.stringify(['cva-base', cvaTarget.definition]),
      label: `Shared base · ${cvaTarget.definition}`,
      cvaTarget,
    })),
    ...scopes.variants.map((variant) => ({
      value: JSON.stringify(['variant', variant.definition, variant.group, variant.option]),
      label:
        `Every <${scopes.component} ${variant.group}=${JSON.stringify(variant.option)}>` +
        (variant.shared ? ` · Shared ${variant.definition}` : ''),
      variant,
      cvaTarget: variant.cvaTarget,
    })),
  ];
}

export interface ScopeOption {
  cvaTarget?: CvaEditTarget;
  value: string;
  label: string;
  reason?: string;
  usage?: NonNullable<StyleSources['editScopes']>['usages'][number];
  variant?: NonNullable<StyleSources['editScopes']>['variants'][number];
}

export function componentScope(options: ScopeOption[], choice?: string) {
  const value = choice ?? options.filter((option) => option.usage && !option.reason).at(-1)?.value;
  const selected = options.find((option) => option.value === value);
  if (selected && !selected.reason) return { selected };
  const reason =
    selected?.reason ??
    (choice !== undefined
      ? 'The selected component scope is no longer available.'
      : (options.find((option) => option.usage)?.reason ?? 'No editable usage was found.'));
  return { reason: reason + ' Choose an available component scope before editing.' };
}

export const ruleKey = (rule: InspectorRule) =>
  JSON.stringify([rule.file, rule.selector, rule.media]);
// Declaration traces retain the Vite query and scoped selector from CSSOM.
// Neither the authored class nor the component file alone identifies a block.
export function matchesTraceRule(rule: InspectorRule, row: InspectorRule) {
  if (!rule.componentStyle) return ruleKey(rule) === ruleKey(row);
  return (
    rule.componentId === row.file &&
    rule.compiled?.selector === row.selector &&
    rule.compiled.media === row.media
  );
}

export const stylexKey = (source: StylexStyleSource) =>
  JSON.stringify(['stylex', source.variable, source.key]);

export function tailwindBreakpoint(sources: StyleSources | undefined, width: number) {
  return sources?.tailwind.breakpoints.reduce<
    StyleSources['tailwind']['breakpoints'][number] | undefined
  >(
    (target, breakpoint) =>
      breakpoint.minWidth <= width && (!target || breakpoint.minWidth > target.minWidth)
        ? breakpoint
        : target,
    undefined,
  );
}

function widthLength(value: string) {
  const match = /^(\d+(?:\.\d+)?|\.\d+)(px|em|rem)?$/.exec(value);
  if (!match || (!match[2] && Number(match[1]) !== 0)) return NaN;
  return Number(match[1]) * (match[2] === 'em' || match[2] === 'rem' ? 16 : 1);
}

function matchesWidthFeature(part: string, width: number) {
  const feature = /^\(\s*([^()]+)\)$/.exec(part.trim())?.[1].trim().toLowerCase();
  if (!feature) return false;
  const legacy = /^(?:(min|max)-)?width\s*:\s*(.+)$/.exec(feature);
  if (legacy) {
    const limit = widthLength(legacy[2]);
    if (legacy[1] === 'min') return width >= limit;
    if (legacy[1] === 'max') return width <= limit;
    return width === limit;
  }

  const terms = feature.split(/\s*(<=|>=|<|>|=)\s*/);
  const [left, op, middle, next, right] = terms;
  const compare = (a: number, operator: string, b: number) => {
    switch (operator) {
      case '<':
        return a < b;
      case '<=':
        return a <= b;
      case '>':
        return a > b;
      case '>=':
        return a >= b;
      default:
        return a === b;
    }
  };
  if (terms.length === 3) {
    if (left === 'width') return compare(width, op, widthLength(middle));
    if (middle === 'width') return compare(widthLength(left), op, width);
  }
  // Chained comparisons must point in the same direction.
  return (
    terms.length === 5 &&
    middle === 'width' &&
    op !== '=' &&
    op[0] === next[0] &&
    compare(widthLength(left), op, width) &&
    compare(width, next, widthLength(right))
  );
}

/** Width-only media conditions, using the default CSS media-query font size for em/rem. */
export function matchesStyleWidth(media: string, width: number) {
  return media
    .replace(/^@media\s*/i, '')
    .split(',')
    .some((query) =>
      query
        .trim()
        .replace(/^(?:only\s+)?(?:screen|all)\s+and\s+/i, '')
        .split(/\s+and\s+/i)
        .every((part) => matchesWidthFeature(part, width)),
    );
}

export function stylexCondition(
  source: StylexStyleSource,
  property: string,
  width: number,
  state?: StyleState,
) {
  const pseudo = state && ':' + state;
  const value = source.values.find(
    (value) => camelToKebab(value.property) === camelToKebab(property),
  );
  const paths = (values: StylexStyleSource['values']) =>
    values.flatMap((value) => Object.keys(value.conditions));
  const mediaFrom = (keys: string[]) =>
    keys
      .flatMap((path) => {
        // StyleX joins nested keys with ' > ', also a valid width comparison.
        const parts = path.split(/ > (?=[:@])/);
        if (parts.length > 2 || parts.some((part) => !part.startsWith('@media') && part !== pseudo))
          return [];
        const media = parts.find((part) => part.startsWith('@media'));
        return media && matchesStyleWidth(media, width) ? [media] : [];
      })
      .at(-1);
  const media = mediaFrom(value ? paths([value]) : []) ?? mediaFrom(paths(source.values));
  return { ...(pseudo && { pseudo }), ...(media && { media }) };
}

const selectorStates = (selector: string) =>
  [...selector.matchAll(styleStatePattern)].map((match) => match[1]);
function targetsState(selector: string, state: StyleState) {
  // Functional and attribute selectors can mention a state without targeting it.
  if (/[()[\]]/.test(selector)) return false;
  return selector.split(',').every((part) => {
    const states = selectorStates(part);
    return states.length === 1 && states[0] === state;
  });
}

export function defaultCssRule(rules: readonly CssDestination[]) {
  const media = rules.filter(({ rule }) => rule.matchesViewport);
  return media.every(({ rule }) => rule.selector === media[0]?.rule.selector)
    ? media.at(-1)
    : undefined;
}

function cssTarget(rule: CssDestination, rules: readonly CssDestination[], state?: StyleState) {
  if (!state || targetsState(rule.rule.selector, state)) return rule;
  const matches = rules.filter(
    (candidate) =>
      candidate.rule.file === rule.rule.file &&
      baseSelector(candidate.rule.selector) === baseSelector(rule.rule.selector),
  );
  return (
    matches.find((candidate) => candidate.rule.media === rule.rule.media) ??
    matches.filter((candidate) => candidate.rule.media).at(-1) ??
    matches.at(-1)
  );
}

function activeCssRules(context: DestinationContext) {
  const { state } = context;
  return context.rules.filter(
    ({ rule }) =>
      (!rule.media || rule.matchesViewport) &&
      (state ? targetsState(rule.selector, state) : !selectorStates(rule.selector).length),
  );
}

export function importantCssRule(context: DestinationContext, property: string) {
  const key = camelToKebab(property);
  return lastImportantRule(activeCssRules(context), key);
}

function lastImportantRule(rules: CssDestination[], key: string) {
  for (let i = rules.length - 1; i >= 0; i--) {
    const { rule, source } = rules[i];
    if ((rule.cascade?.important ?? source.important)?.some((name) => name === key))
      return rules[i];
  }
  return undefined;
}

const sides = (name: string, block: string, inline: string) => ({
  [name + 'Top']: [name, name + 'Block', name + 'BlockStart'],
  [name + 'Bottom']: [name, name + 'Block', name + 'BlockEnd'],
  [name + 'Left']: [name, name + 'Inline', name + 'InlineStart'],
  [name + 'Right']: [name, name + 'Inline', name + 'InlineEnd'],
  [block]: [name],
  [inline]: [name],
});
/** Shorthands that also set a Properties field, so a value authored through them counts as authored. */
const shorthands: Record<string, string[]> = {
  ...sides('padding', 'paddingBlock', 'paddingInline'),
  ...sides('margin', 'marginBlock', 'marginInline'),
  borderTopLeftRadius: ['borderRadius'],
  borderTopRightRadius: ['borderRadius'],
  borderBottomRightRadius: ['borderRadius'],
  borderBottomLeftRadius: ['borderRadius'],
  borderColor: ['border'],
  borderWidth: ['border'],
  borderStyle: ['border'],
  rowGap: ['gap'],
  columnGap: ['gap'],
  flexGrow: ['flex'],
  flexShrink: ['flex'],
  flexBasis: ['flex'],
  flexDirection: ['flexFlow'],
  flexWrap: ['flexFlow'],
  gridTemplateColumns: ['gridTemplate'],
  gridTemplateRows: ['gridTemplate'],
  fontFamily: ['font'],
  fontSize: ['font'],
  fontWeight: ['font'],
  fontStyle: ['font'],
  lineHeight: ['font'],
  backgroundColor: ['background'],
  backgroundImage: ['background'],
  textDecorationLine: ['textDecoration'],
  top: ['inset'],
  right: ['inset'],
  bottom: ['inset'],
  left: ['inset'],
};

export const newRuleKey = (file: string) => JSON.stringify(['new-rule', file]);
const isModule = (file: string) => /\.module\.(css|scss)$/i.test(file);

function classAppendRestriction(context: DestinationContext) {
  const capabilities = context.sources?.capabilities;
  return capabilities?.canAppendToExpression ? undefined : capabilities?.blocked.class;
}

function newRuleFiles(context: DestinationContext) {
  if (classAppendRestriction(context)) return { candidates: [], global: undefined };
  const imports = context.sources?.stylesheets ?? [];
  const matched = [
    ...new Set(
      (context.matchedRules ?? context.rules.map(({ rule }) => rule)).map((rule) => rule.file),
    ),
  ];
  const loaded = context.stylesheets ?? [];
  const usableGlobal = (file: string) =>
    /\.(css|scss)$/i.test(file) &&
    !isModule(file) &&
    !isGeneratedStylesheet(file) &&
    !imports.some((candidate) => sameFile(candidate.file, file) && candidate.reason);
  const uniqueGlobal = (files: readonly string[]) => {
    const usable = files.filter(usableGlobal);
    return usable.length === 1 ? usable[0] : undefined;
  };
  const candidates: StylesheetCandidate[] = imports.filter(
    (candidate) =>
      !candidate.reason &&
      !isGeneratedStylesheet(candidate.file) &&
      (candidate.module ? !!candidate.binding : usableGlobal(candidate.file)),
  );
  for (const file of [...matched, ...loaded].filter(usableGlobal)) {
    if (!candidates.some((candidate) => sameFile(candidate.file, file)))
      candidates.push({ file, module: false });
  }
  const global =
    imports.filter((candidate) => !candidate.module && usableGlobal(candidate.file)).at(-1)?.file ??
    uniqueGlobal(matched) ??
    uniqueGlobal(loaded);
  return { candidates, global };
}

/** Name a stylesheet like the rule labels do, adding parent folders only when names collide. */
export function stylesheetLabel(file: string, files: readonly string[] = []) {
  const parts = file.split(/[\\/]/).filter(Boolean);
  const others = files
    .filter((other) => !sameFile(other, file))
    .map((other) => other.split(/[\\/]/).filter(Boolean));
  for (let depth = 1; depth < parts.length; depth++) {
    const tail = parts.slice(-depth).join('/');
    if (!others.some((other) => other.slice(-depth).join('/') === tail)) return tail;
  }
  return parts.join('/');
}

function sharedOptions(context: DestinationContext, file: string) {
  const { sources } = context;
  if (!sources?.dedicatedClasses || isModule(file)) return [];
  const rules = context.matchedRules ?? context.rules.map(({ rule }) => rule);
  return sources.staticClasses
    .filter(
      (name) =>
        /^[a-z_][\w-]*$/i.test(name) &&
        !sources.dedicatedClasses?.includes(name) &&
        !rules.some((rule) => baseSelector(rule.selector) === '.' + name),
    )
    .map((name) => ({ name, value: JSON.stringify(['shared-rule', file, name]) }));
}

export function newRuleOptions(context: DestinationContext) {
  if (!context.sources?.suggestedClass) return [];
  const files = newRuleFiles(context).candidates.map(({ file }) => file);
  return files.flatMap((file) => {
    const label = stylesheetLabel(file, files);
    if (context.sources?.suggestedClass.unverified && !isModule(file)) return [];
    return [
      { value: newRuleKey(file), label: 'New class in ' + label },
      ...sharedOptions(context, file).map(({ name, value }) => ({
        value,
        label: 'Shared .' + name + ' in ' + label,
      })),
    ];
  });
}

export const mixedStyleReason =
  'Auto cannot verify an editable winning declaration. Choose a source in Edit in.';

export function unresolvedDestination(context: DestinationContext, property?: string) {
  if (context.preferred === 'auto' && property && context.mixedRoutes?.has(property))
    return mixedStyleReason;
  if (context.sources?.suggestedClass?.unverified)
    return 'Cannot verify a unique class. Choose another destination.';
  if (context.preferred !== 'auto') return 'Choose an available editing source.';
  const reason = classAppendRestriction(context);
  if (reason) return reason;
  return newRuleOptions(context).length
    ? 'Choose a stylesheet for the new class.'
    : "Import a stylesheet to edit this layer's styles.";
}

export function resolveNewRule(
  context: DestinationContext,
): Extract<StyleDestination, { kind: 'new-rule' }> | undefined {
  const { sources, state, preferred } = context;
  if (!sources?.suggestedClass) return;
  const { candidates, global } = newRuleFiles(context);
  const rules = context.matchedRules ?? context.rules.map(({ rule }) => rule);
  const existingClass =
    preferred === 'auto' &&
    sources.staticClasses.find(
      (name) =>
        /^[a-z_][\w-]*$/i.test(name) &&
        (!sources.dedicatedClasses || sources.dedicatedClasses.includes(name)) &&
        !rules.some((rule) => baseSelector(rule.selector) === '.' + name),
    );
  const knownFiles = [...rules.map((rule) => rule.file), ...(context.stylesheets ?? [])];
  const candidate =
    preferred === 'auto'
      ? ((existingClass && global ? undefined : candidates.find((candidate) => candidate.module)) ??
        candidates.find((candidate) => global && sameFile(candidate.file, global)))
      : candidates.find(
          (candidate) =>
            sharedOptions(context, candidate.file).some((option) => option.value === preferred) ||
            newRuleKey(candidate.file) === preferred ||
            knownFiles.some(
              (file) => sameFile(file, candidate.file) && newRuleKey(file) === preferred,
            ),
        );
  if (!candidate) return;
  const suffix = state ? ':' + state : '';
  if (candidate.module && candidate.binding) {
    const key = sources.suggestedClass.moduleKey;
    return {
      kind: 'new-rule',
      file: candidate.file,
      selector: '.' + key + suffix,
      module: { binding: candidate.binding, key },
      ...(sources.suggestedClass.moduleAlternatives && {
        alternatives: sources.suggestedClass.moduleAlternatives,
      }),
    };
  }
  if (sources.suggestedClass.unverified) return;
  const reuse =
    existingClass ||
    sharedOptions(context, candidate.file).find((option) => option.value === preferred)?.name;
  const className = reuse ?? sources.suggestedClass.className;
  return {
    kind: 'new-rule',
    file: candidate.file,
    selector: '.' + className + suffix,
    ...(!reuse && {
      className,
      ...(sources.suggestedClass.classAlternatives && {
        alternatives: sources.suggestedClass.classAlternatives,
      }),
    }),
  };
}

export function dedicatedInlineDestination(
  context: DestinationContext,
  destination: StyleDestination,
): StyleDestination | undefined {
  const tailwind = destination.kind === 'tailwind' ? destination : undefined;
  const sharedVariant =
    tailwind &&
    tailwindScopeOptions(context.sources).some(
      (option) => option.value === context.tailwindScope && option.variant,
    );
  if (
    (tailwind && !sharedVariant) ||
    (destination.kind === 'stylex' && destination.source.dedicated)
  )
    return destination;
  const css = destination.kind === 'css' ? destination.destination.rule : undefined;
  const selector = css?.selector ?? (destination.kind === 'new-rule' ? destination.selector : '');
  const base = baseSelector(selector);
  const classes = /^\.[a-z_][\w-]*(?:\.[a-z_][\w-]*)*$/i.test(base) ? base.slice(1).split('.') : [];
  const dedicated = new Set(context.sources?.dedicatedClasses);
  const global = (name: string) => !!context.sources?.staticClasses.includes(name);
  const module = (name: string, file: string) =>
    !!context.sources?.cssModules.some(
      (source) =>
        source.editable &&
        !source.conditional &&
        source.local === name &&
        sameFile(source.file, file),
    );
  const attached = (name: string, file: string) =>
    isModule(file) ? module(name, file) : global(name);
  if (css && classes.some((name) => attached(name, css.file) && dedicated.has(name)))
    return destination;
  if (
    destination.kind === 'new-rule' &&
    (destination.className || destination.module || classes.some((name) => dedicated.has(name)))
  )
    return destination;

  const file = css?.file ?? (destination.kind === 'new-rule' ? destination.file : undefined);
  const condition = destination.kind === 'stylex' ? destination.condition : undefined;
  const state = (context.state ??
    tailwind?.state ??
    selectorStates(selector).at(0) ??
    condition?.pseudo?.slice(1)) as StyleState | undefined;
  const fresh = {
    ...context,
    state,
    sources: context.sources && { ...context.sources, staticClasses: [] },
  };
  const rule =
    (file && resolveNewRule({ ...fresh, preferred: newRuleKey(file) })) ||
    resolveNewRule({ ...fresh, preferred: 'auto' });
  if (!rule) return;

  const candidates = classes.length
    ? classes
    : [...selector.matchAll(/\.([a-z_][\w-]*)/gi)].map((match) => match[1]);
  const matching = candidates.filter((name) => attached(name, rule.file)).at(-1);
  const name = rule.module?.key ?? rule.className;
  const breakpoint =
    tailwind?.breakpoint &&
    context.sources?.tailwind.breakpoints.find((item) => item.name === tailwind.breakpoint);
  return {
    ...rule,
    selector: '.' + name + (matching ? '.' + matching : '') + (state ? ':' + state : ''),
    media:
      css?.media ??
      condition?.media?.replace(/^@media\s*/i, '') ??
      (breakpoint ? `(min-width: ${breakpoint.minWidth}px)` : null),
  };
}

/** True when removing an inline flow offset would expose another authored offset. */
export function hasAuthoredFlowOffset(
  context: DestinationContext,
  property: 'position' | 'translate',
  reset: string,
) {
  const defaultValue = (value: unknown) =>
    value === reset || value === 'initial' || value === 'unset';
  const active = (rule: InspectorRule) =>
    (!rule.media || rule.matchesViewport || rule.matchesMedia) &&
    !selectorStates(rule.selector).length;
  const rules = context.rules.filter(({ rule }) => active(rule));
  return (
    rules.some(
      ({ source }) =>
        (Object.hasOwn(source.declarations, property) &&
          !defaultValue(source.declarations[property])) ||
        Object.hasOwn(source.readOnly ?? {}, property) ||
        Object.hasOwn(source.declarations, 'all'),
    ) ||
    !!context.matchedRules?.some((rule) => {
      if (!active(rule) || !rule.cascade) return false;
      const read = rules.find((entry) => ruleKey(entry.rule) === ruleKey(rule));
      return (
        rule.cascade.properties.includes('all') ||
        (rule.cascade.properties.includes(property) &&
          !Object.hasOwn(read?.source.declarations ?? {}, property))
      );
    }) ||
    !!context.sources?.tailwind.classes.some(
      (source) =>
        source.property === property &&
        source.className.split(':').at(-1) !==
          (property === 'position' ? 'static' : 'translate-none'),
    ) ||
    !!context.sources?.stylex.some((source) =>
      source.values.some(
        (value) =>
          value.property === property &&
          [value.value, ...Object.values(value.conditions)].some(
            (authored) => authored != null && !defaultValue(authored),
          ),
      ),
    )
  );
}

export function propertyShorthands(property: string) {
  return (shorthands[property] ?? []).map(camelToKebab);
}

export function resolveStyleDestination(
  context: DestinationContext,
  property: string,
): StyleDestination | undefined {
  const { preferred, sources, state, width } = context;
  const breakpoint = tailwindBreakpoint(sources, width)?.name;
  const tailwind: StyleDestination = { kind: 'tailwind', breakpoint, state };
  const stylex = (source: StylexStyleSource): Extract<StyleDestination, { kind: 'stylex' }> => ({
    kind: 'stylex',
    source,
    condition: stylexCondition(source, property, width, state),
  });
  const css = (destination: CssDestination): StyleDestination => ({ kind: 'css', destination });
  const scoped = context.rules.find(({ rule }) => ruleKey(rule) === preferred);
  const stylexSources = (sources?.stylex ?? [])
    .filter((source) => source.editable)
    .sort((a, b) => b.order - a.order);
  if (preferred === 'tailwind') return sources?.tailwind.available ? tailwind : undefined;
  const explicitStylex = stylexSources.find((source) => stylexKey(source) === preferred);
  if (explicitStylex) return stylex(explicitStylex);
  const rules = activeCssRules(context);
  const matchingCss = (rule: CssDestination) => css(cssTarget(rule, rules, state) ?? rule);
  if (scoped) return matchingCss(scoped);
  if (preferred !== 'auto') return resolveNewRule(context);
  const route = context.mixedRoutes?.get(property);
  if (route === null) return;
  if (route === 'tailwind') return tailwind;
  if (route !== undefined) {
    const key = typeof route === 'string' ? route : route.rule;
    const winner = context.rules.find(({ rule }) => ruleKey(rule) === key);
    if (!winner) return;
    // In a simulated state, an unlayered base declaration can still win
    // over a layered state utility. Only Auto has verified that exact source.
    const appliedState = state && !selectorStates(winner.rule.selector).length ? state : undefined;
    if (typeof route !== 'string') {
      const target: StyleDestination = {
        kind: 'css',
        destination: winner,
        appliedState,
        declaration: route.declaration,
      };
      return destinationReadOnly(target, property, state) ? undefined : target;
    }
    const target = appliedState ? winner : cssTarget(winner, rules, state);
    const verified = (destination: CssDestination): StyleDestination =>
      appliedState ? { kind: 'css', destination, appliedState } : css(destination);
    if (!target || destinationReadOnly(verified(target), property, state)) return;
    // An equally specific media rule can override the winner only if it
    // follows it in the preview. Unmatched module entries have no CSSOM order.
    const override = context.rules
      .filter(
        ({ rule }) =>
          rule.matchesViewport &&
          rule.file === target.rule.file &&
          rule.selector === target.rule.selector,
      )
      .at(-1);
    if (
      override &&
      context.rules.indexOf(override) > context.rules.indexOf(target) &&
      (!context.matchedRules || override.rule.cascade) &&
      !context.cssHas(override, camelToKebab(property)) &&
      !target.source.important?.includes(camelToKebab(property))
    )
      return verified(override);
    return verified(target);
  }
  const key = camelToKebab(property);
  const important = lastImportantRule(rules, key);
  if (important) return css(important);
  const variants = [breakpoint, state].filter(Boolean);
  const authoredTailwind = sources?.tailwind.classes.some(
    (item) =>
      camelToKebab(item.property) === key &&
      (!item.variants.length ||
        (item.variants.length === variants.length &&
          item.variants.every((variant) => variant === breakpoint || variant === state))),
  );
  if (
    sources?.tailwind.available &&
    (authoredTailwind || context.tailwindValues?.(breakpoint, state)[property] != null)
  )
    return tailwind;
  if (stylexSources.length) {
    const properties = new Set([key, ...propertyShorthands(property)]);
    for (const source of stylexSources) {
      const destination = stylex(source);
      if (
        source.values.some((value) => properties.has(camelToKebab(value.property))) ||
        context.stylexValues?.(destination)[property] != null
      )
        return destination;
    }
  }
  const setsProperty = (destination: CssDestination) => {
    return (
      context.cssHas(destination, key) ||
      destination.source.readOnly?.[key] != null ||
      destination.source.readOnly?.[property] != null
    );
  };
  const authoredRules = rules.filter(setsProperty);
  const authored = authoredRules.filter(({ rule }) => rule.media).at(-1) ?? authoredRules.at(-1);
  if (authored) {
    // A narrower rule can inherit from another breakpoint as well as Base.
    // Keep the edit on the last active rule for this selector in either case.
    const viewportRule = rules
      .filter(
        ({ rule }) =>
          rule.matchesViewport &&
          rule.file === authored.rule.file &&
          rule.selector === authored.rule.selector,
      )
      .at(-1);
    return css(viewportRule ?? authored);
  }
  const baseCss =
    state &&
    context.rules
      .filter(
        ({ rule }) =>
          (!rule.media || rule.matchesViewport) && !selectorStates(rule.selector).length,
      )
      .filter(setsProperty)
      .at(-1);
  if (baseCss && cssTarget(baseCss, rules, state)) return matchingCss(baseCss);
  if (sources?.tailwind.available) return tailwind;
  if (stylexSources[0]) return stylex(stylexSources[0]);
  const fallback =
    defaultCssRule(rules) ??
    (state &&
      defaultCssRule(context.rules.filter(({ rule }) => !selectorStates(rule.selector).length))) ??
    moduleBaseRule(sources, rules) ??
    context.rules
      .filter(
        ({ rule }) =>
          !rule.media &&
          !selectorStates(rule.selector).length &&
          sources?.staticClasses?.some((name) => rule.selector === '.' + name),
      )
      .at(-1);
  const target = fallback && cssTarget(fallback, rules, state);
  return target ? css(target) : resolveNewRule(context);
}

/** A CSS module class is the element's own stylesheet, so a new property goes to its base rule. */
export function moduleBaseRule(
  sources: StyleSources | undefined,
  rules: readonly CssDestination[],
) {
  const modules = (sources?.cssModules ?? []).filter(
    (source) => source.editable && !source.conditional,
  );
  return rules
    .filter(
      ({ rule }) =>
        !rule.media &&
        modules.some(
          (source) =>
            source.selector === rule.selector &&
            rule.file.replace(/\\/g, '/').endsWith(source.file.replace(/\\/g, '/')),
        ),
    )
    .at(-1);
}

export function destinationReadOnly(
  destination: StyleDestination | undefined,
  property: string,
  state?: StyleState,
) {
  if (!destination) return 'Choose an available editing source.';
  if (destination.kind === 'css') {
    const { rule, source } = destination.destination;
    if (
      source.componentStyle &&
      !Object.hasOwn(source.declarations, destination.declaration ?? camelToKebab(property))
    )
      return 'Choose a property already declared in this component style.';
    if (state && destination.appliedState !== state && !targetsState(rule.selector, state))
      return 'No authored :' + state + ' rule is available for this source.';
    if (!state && selectorStates(rule.selector).length)
      return 'Select the state for this authored rule.';
    return (
      source.readOnly?.[destination.declaration ?? camelToKebab(property)] ??
      source.readOnly?.[property]
    );
  }
  if (destination.kind === 'stylex') {
    const value = destination.source.values.find(
      (value) => camelToKebab(value.property) === camelToKebab(property),
    );
    const token =
      value &&
      [value.value, ...Object.values(value.conditions)].find((value) => typeof value === 'object');
    if (typeof token === 'object') return 'This value uses the StyleX token ' + token.token + '.';
  }
}

function sameFile(left: string, right: string) {
  const a = left.replaceAll('\\', '/'),
    b = right.replaceAll('\\', '/');
  return a === b || a.endsWith('/' + b) || b.endsWith('/' + a);
}

// Map only the single scoped selector forms emitted by the dashboard's
// Vite integrations. An unrelated sheet with the same class is not a match.
function componentRule(rule: InspectorRule, sources?: StyleSources): InspectorRule | undefined {
  const origin = sources?.componentStyle;
  if (
    !sources ||
    !origin ||
    !rule.componentId ||
    rule.media !== null ||
    rule.container ||
    rule.file !== origin.file.replaceAll('\\', '/') ||
    !rule.componentId.startsWith(rule.file + '?')
  )
    return;
  const scope = componentSelector(rule.file, rule.componentId, rule.selector);
  if (!scope) return;
  const { selector, index } = scope;
  if (
    !selector ||
    !/^(?:[a-z][\w-]*|\.[A-Za-z_][\w-]*)$/.test(selector) ||
    (selector !== origin.tag && !sources.staticClasses?.some((name) => selector === '.' + name))
  )
    return;
  return {
    ...rule,
    selector,
    compiled: { file: rule.file, selector: rule.selector, media: null },
    componentStyle: {
      file: origin.file,
      index,
      line: origin.line,
      column: origin.column,
      expectedDigest: sources.digest,
    },
  };
}

/** Expose authored module targets while retaining unmatched compiled rules for cascade checks. */
export function authoredCssRules(
  previewRules: readonly InspectorRule[],
  sources: StyleSources | undefined,
  width: number,
) {
  const modules = sources?.cssModules.filter((source) => source.rules.length) ?? [];
  type Candidate = { rule: InspectorRule; disabled?: string; cascadeOnly?: true };
  const authored = new Map<string, Candidate>();
  for (const source of modules) {
    if (isGeneratedStylesheet(source.file)) continue;
    for (const { media, selector = source.selector } of source.rules) {
      const matchesViewport = media && matchesStyleWidth(media, width);
      const rule: InspectorRule = {
        file: source.file,
        selector,
        media,
        ...(matchesViewport && { matchesViewport: true }),
      };
      authored.set(ruleKey(rule), {
        rule,
        disabled: source.editable
          ? undefined
          : (source.reason ?? 'This CSS module source is read-only.'),
      });
    }
  }

  function matchesModuleSelector(compiled: string, selector: string) {
    if (compiled === selector) return true;
    const compound = /^((?:\.[\w-]+)+)(:[\w-]+)?$/;
    const actual = compound.exec(compiled);
    const local = compound.exec(selector);
    if (!actual || !local || actual[2] !== local[2]) return false;
    const classes = actual[1].slice(1).split('.');
    const names = local[1].slice(1).split('.');
    return (
      classes.length === names.length &&
      names.every(
        (name, index) =>
          classes[index] === name ||
          new RegExp('(?:^|[_-])' + name + '(?:[_-]|$)').test(classes[index]),
      )
    );
  }

  const result: Candidate[] = [];
  for (const rule of previewRules) {
    if (rule.generated || isGeneratedStylesheet(rule.file)) continue;
    if (rule.cascadeOnly) {
      result.push({ rule, cascadeOnly: true });
      continue;
    }
    if (rule.componentId) {
      const mapped = componentRule(rule, sources);
      result.push(mapped ? { rule: mapped } : { rule, cascadeOnly: true });
      continue;
    }
    if (!isModule(rule.file)) {
      result.push({ rule });
      continue;
    }
    const matches = [...authored].filter(
      ([, candidate]) =>
        sameFile(candidate.rule.file, rule.file) &&
        candidate.rule.media?.replace(/\s+/g, '') === rule.media?.replace(/\s+/g, '') &&
        matchesModuleSelector(rule.selector, candidate.rule.selector),
    );
    if (matches.length === 1) {
      const [key, candidate] = matches[0];
      authored.delete(key);
      const { file, selector, media } = rule;
      result.push({
        ...candidate,
        rule: { ...rule, ...candidate.rule, compiled: { file, selector, media } },
      });
    } else if (rule.cascade) result.push({ rule, cascadeOnly: true });
  }
  return [...result, ...authored.values()];
}
