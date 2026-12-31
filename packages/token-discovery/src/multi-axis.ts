import { planVariants, type VariantAxis } from './variant-consolidation.js';
import type { DiscoverySource } from './index.js';

export type { VariantAxis };
export type MultiAxisConsolidation = {
  file: string;
  name: string;
  members: [string, string, string, string];
  axes: [VariantAxis, VariantAxis];
};

/** Supply local component names in 00, 01, 10, 11 order. */
export function planMultiAxisConsolidation(
  sources: Iterable<DiscoverySource>,
  selection: MultiAxisConsolidation,
) {
  if (selection.axes.length !== 2 || selection.members.length !== 4)
    throw Error('Choose four local components and two independent axes.');
  return planVariants(sources, selection, selection.axes);
}
