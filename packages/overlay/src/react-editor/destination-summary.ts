import { baseStyleSelector, camelToKebab } from '@tenaoshi/core';
import { createSourceMapping } from '../source-mapping.js';
import type { Selection } from './editor-model.js';
import {
  componentScope,
  dedicatedInlineDestination,
  resolveStyleDestination,
  tailwindScopeOptions,
  type DestinationContext,
} from './style-destinations.js';

const mapping = createSourceMapping();

export function selectionSourceLocation(selection: Pick<Selection, 'source'>) {
  const ref = mapping.parse(selection.source);
  return ref ? { file: ref.file, line: ref.line } : undefined;
}

export function summarizeDestination(
  selection: Pick<Selection, 'source' | 'owners' | 'sharedInstances'>,
  context: DestinationContext,
  property: string,
) {
  const original = resolveStyleDestination(context, property);
  const target =
    original && context.inlineHas(property)
      ? dedicatedInlineDestination(context, original)
      : original;
  if (!target) return;

  const scope =
    selection.sharedInstances > 1 || !!selection.owners?.length ? 'shared' : 'unverified';
  const site = selectionSourceLocation(selection);
  const state = context.state;
  if (target.kind === 'stylex') {
    return {
      target,
      file: site?.file,
      line: target.source.line,
      selector: `${target.source.variable}.${target.source.key}`,
      media: target.condition.media,
      state,
      scope: scope === 'shared' ? scope : target.source.dedicated ? 'element' : 'unverified',
    } as const;
  }
  if (target.kind === 'tailwind') {
    const options = tailwindScopeOptions(context.sources);
    const selected = options.length
      ? componentScope(options, context.tailwindScope).selected
      : undefined;
    const usage = selected?.usage;
    const selector = selected?.variant
      ? `${selected.variant.definition} · ${selected.variant.group}=${selected.variant.option}`
      : selected?.cvaTarget
        ? `${selected.cvaTarget.definition} · Shared base`
        : 'Tailwind';
    const breakpoint = context.sources?.tailwind.breakpoints.find(
      ({ name }) => name === target.breakpoint,
    );
    return {
      target,
      file: selected?.cvaTarget?.definitionFile ?? usage?.file ?? site?.file,
      line: selected?.variant || selected?.cvaTarget ? undefined : (usage?.line ?? site?.line),
      selector,
      media: breakpoint ? `${breakpoint.name} ≥ ${breakpoint.minWidth}px` : target.breakpoint,
      state: target.state,
      scope: selected?.variant || (!usage && scope === 'shared') ? 'shared' : 'unverified',
    } as const;
  }
  const rule = target.kind === 'css' ? target.destination.rule : target;
  const local = /^\.([\w-]+)$/.exec(baseStyleSelector(rule.selector))?.[1];
  const dedicated = !!local && !!context.sources?.dedicatedClasses?.includes(local);
  const newClass = target.kind === 'new-rule' && !!(target.className || target.module);
  return {
    target,
    file: target.kind === 'css' ? target.destination.source.file : target.file,
    line: target.kind === 'css' ? target.destination.source.ruleLine : undefined,
    selector: rule.selector,
    declaration: target.kind === 'css' ? (target.declaration ?? camelToKebab(property)) : undefined,
    media: rule.media ?? undefined,
    state,
    scope: scope === 'shared' ? scope : dedicated || newClass ? 'element' : 'unverified',
  } as const;
}

export const impactMessage = {
  element: 'This element only',
  shared: 'Shared',
  unverified: 'Impact unverified',
};

export type DestinationDescription = Omit<
  NonNullable<ReturnType<typeof summarizeDestination>>,
  'target'
> & { declaration?: string };

export function destinationKey(summary: ReturnType<typeof summarizeDestination>) {
  if (!summary) return '';
  const { file, selector, media, state, scope, target, line } = summary;
  const key = [target.kind, file, line, selector, media, state, scope];
  if (target.kind === 'css' && target.declaration) key.push(target.declaration);
  return JSON.stringify(key);
}

export function formatDestinationSummary(
  summary: DestinationDescription | undefined,
  t: (text: string) => string,
) {
  if (!summary) return t('Unavailable');
  const location =
    summary.file && (summary.line ? summary.file + ':' + summary.line : summary.file);
  return [
    location,
    summary.selector,
    summary.declaration,
    summary.state ?? t('Default'),
    summary.media ?? t('Base'),
    t(impactMessage[summary.scope]),
  ]
    .filter(Boolean)
    .join(' · ');
}
