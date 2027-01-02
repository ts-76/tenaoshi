import type { Occurrence } from './index.js';

// Count even the declarations that do not enter the audit. A shorthand can
// leave its sample after migration without shifting a later identical selector.
export function migrationSites() {
  const entries = new Map<string, boolean>();
  const positions = new Map<string, number>();
  let key = '';
  return {
    entries,
    visit(site: Occurrence) {
      const group = JSON.stringify([site.file, site.selector, site.property]);
      const index = positions.get(group) ?? 0;
      positions.set(group, index + 1);
      key = group + index;
    },
    count(covered: boolean) {
      entries.set(key, covered);
    },
  };
}

export function compareMigrationSites(before: Map<string, boolean>, after: Map<string, boolean>) {
  let common = 0,
    previouslyCovered = 0,
    projectedCovered = 0;
  for (const [key, covered] of before) {
    const projected = after.get(key);
    if (projected === undefined) continue;
    common++;
    if (covered) previouslyCovered++;
    if (projected) projectedCovered++;
  }
  return {
    common,
    previouslyCovered,
    projectedCovered,
    added: after.size - common,
    removed: before.size - common,
  };
}
