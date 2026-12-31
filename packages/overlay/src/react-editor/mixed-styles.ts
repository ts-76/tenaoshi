import { camelToKebab, type DeclarationTrace, type TraceDeclaration } from '@tenaoshi/core';
import { styleProperties } from './editor-model.js';
import {
  hasLogicalAlias,
  possiblePreviewNames,
  previewLonghands,
  previewNames,
  rankDeclarations,
} from './style-cascade.js';
import {
  authoredCssRules,
  matchesTraceRule,
  propertyShorthands,
  ruleKey,
  sameMixedStyleRoute,
  type MixedStyleRoute,
  type DestinationContext,
} from './style-destinations.js';

type ReadTrace = (names: string[]) => Promise<DeclarationTrace | undefined>;

// Only the preview knows the compiled class names, layer order and media matches.
// Return null for a conflict we cannot address, and omit unrelated fields.
export async function mixedStyleRoutes(
  context: Pick<
    DestinationContext,
    'preferred' | 'sources' | 'rules' | 'matchedRules' | 'width' | 'cascadeIncomplete' | 'state'
  >,
  flow: { direction?: string; writingMode?: string } | undefined,
  read: ReadTrace,
  properties: readonly string[] = styleProperties,
  traceCssProperties?: ReadonlySet<string>,
) {
  const routes = new Map<string, MixedStyleRoute>();
  const { sources, rules, matchedRules, width } = context;
  if (!sources || context.preferred !== 'auto') return routes;
  const activeRules = matchedRules ?? rules.map((css) => css.rule);
  const classes = sources.tailwind.available ? sources.tailwind.classes : [];
  if (
    !classes.length &&
    !sources.stylex.length &&
    !sources.cssModules.length &&
    !activeRules.some((rule) => rule.componentId) &&
    !traceCssProperties?.size
  )
    return routes;
  const firstDestination = new Map<(typeof rules)[number]['rule'], (typeof rules)[number]>();
  for (const css of rules) {
    if (!firstDestination.has(css.rule)) firstDestination.set(css.rule, css);
  }
  const requests = new Map<string, string[][]>();
  for (const property of properties) {
    const unknownAliases = !flow && hasLogicalAlias(property);
    const key = camelToKebab(property);
    const names = previewLonghands(key).map((name) =>
      unknownAliases ? possiblePreviewNames(name) : previewNames(name, flow ?? {}),
    );
    if (unknownAliases || traceCssProperties?.has(property)) {
      requests.set(property, names);
      continue;
    }
    const keys = new Set([...names.flat(), ...propertyShorthands(property)]);
    const methods = new Set<string>();
    if (classes.some((item) => keys.has(camelToKebab(item.property)))) methods.add('tailwind');
    if (
      sources.stylex.some((source) =>
        source.values.some((value) => keys.has(camelToKebab(value.property))),
      )
    )
      methods.add('stylex');
    for (const rule of activeRules) {
      const css = firstDestination.get(rule);
      if (
        rule.cascade?.properties.some((name) => keys.has(name)) ||
        (css &&
          [...keys].some(
            (name) => css.source.declarations[name] != null || css.source.readOnly?.[name] != null,
          ))
      ) {
        if (rule.componentId) {
          methods.add(JSON.stringify([rule.componentId, rule.compiled?.selector ?? rule.selector]));
          continue;
        }
        methods.add(/\.module\.(css|scss)$/i.test(rule.file) ? 'module' : 'css');
      }
    }
    if (methods.size > 1) requests.set(property, names);
  }

  function identify(row: TraceDeclaration, property: string, alias?: string): MixedStyleRoute {
    if (row.inline || row.property === 'all') return null;
    const matches = authoredCssRules(
      [
        {
          file: row.file,
          selector: row.selector,
          media: row.media,
          cascade: { properties: [row.property], important: [] },
        },
      ],
      sources,
      width,
    );
    // Unmatched module candidates appended by authoredCssRules have no cascade.
    const mapped = matches.find((item) => item.rule.cascade && !item.cascadeOnly && !item.disabled);
    const css =
      mapped &&
      rules.filter(({ rule }) => matchesTraceRule(rule, rule.componentStyle ? row : mapped.rule));
    if (css?.length) {
      if (row.readOnly || css.length !== 1 || css[0].source.readOnly?.[row.property]) return null;
      const rule = ruleKey(css[0].rule);
      if (alias === row.property) {
        return css[0].source.declarations[alias] == null ? null : { rule, declaration: alias };
      }
      return rule;
    }
    // A utility must name the exact authored class. A generated StyleX hash
    // alone cannot establish which stylex.create key emitted the declaration.
    const utilities = classes.filter((item) => {
      if (camelToKebab(item.property) !== camelToKebab(property)) return false;
      const selector = '.' + CSS.escape(item.className);
      return row.selector === selector || row.selector === selector + ':' + context.state;
    });
    return utilities.length === 1 && !row.important ? 'tailwind' : null;
  }

  // The trace treats multiple matching names in one rule as competing
  // aliases. Keep unrelated longhands in separate requests.
  const traces = new Map<string, DeclarationTrace>();
  const groups = new Map([...requests.values()].flat().map((group) => [group[0], group]));
  await Promise.all(
    [...groups].map(async ([key, group]) => {
      const trace = await read(group).catch(() => undefined);
      if (trace) traces.set(key, trace);
    }),
  );
  for (const [property, groups] of requests) {
    const choices = groups.map((group) => {
      const trace = traces.get(group[0]);
      if (!trace || context.cascadeIncomplete) return null;
      const winner = rankDeclarations(trace).find((item) => item.status === 'Applied');
      // The physical declaration wins regardless of flow only if it outranks
      // the entire set of possible aliases. A logical winner may not apply.
      if (!winner || (!flow && winner.row.property !== group[0])) return null;
      const alias = flow && groups.length === 1 && group[1] !== group[0] ? group[1] : undefined;
      return identify(winner.row, property, alias);
    });
    routes.set(
      property,
      choices.every((choice) => sameMixedStyleRoute(choice, choices[0])) ? choices[0] : null,
    );
  }
  return routes;
}
