import { resolveStyleDestination, type DestinationContext } from './style-destinations.js';

// This exemption is for a single existing width, never a new selector,
// a utility, an inline migration or a different property of that rule.
export function externalWidthAllowed(context: DestinationContext, property: string) {
  const sources = context.sources;
  const slot = sources?.capabilities?.astroSlot;
  if (
    !sources ||
    (!sources.capabilities?.dynamicColor && !slot) ||
    property !== 'width' ||
    context.state ||
    context.inlineHas(property) ||
    context.cascadeIncomplete
  )
    return false;
  const destination = resolveStyleDestination(context, property);
  if (
    destination?.kind !== 'css' ||
    (destination.declaration && destination.declaration !== 'width')
  )
    return false;
  const { rule, source } = destination.destination;
  if (
    (slot &&
      (context.preferred === 'auto' ||
        source.file !== slot.stylesheet ||
        !sources.dedicatedClasses?.includes(sources.staticClasses[0]))) ||
    rule.media !== null ||
    rule.generated ||
    rule.compiled ||
    rule.cascadeOnly ||
    rule.selector !== '.' + sources.staticClasses[0] ||
    !/^\.[a-zA-Z_][\w-]*$/.test(rule.selector) ||
    !source.file.endsWith('.css') ||
    source.file.endsWith('.module.css') ||
    !Object.hasOwn(source.declarations, 'width')
  )
    return false;
  const affects = new Set(['width', 'all', 'inline-size', 'block-size']);
  if (
    context.rules.some((candidate) =>
      Object.keys(candidate.source.declarations).some(
        (key) => affects.has(key) && (key !== 'width' || candidate !== destination.destination),
      ),
    )
  )
    return false;
  return !context.matchedRules?.some((candidate) =>
    candidate.cascade?.properties.some(
      (key) =>
        affects.has(key) &&
        (key !== 'width' ||
          candidate.selector !== rule.selector ||
          candidate.file !== rule.file ||
          candidate.media !== null),
    ),
  );
}
