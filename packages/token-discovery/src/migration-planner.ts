import type { ComponentCatalog, ComponentDoc } from './components.js';
import { parseComponentRules, type ComponentRules } from './component-rules.js';
import type { TokenDashboard } from './index.js';
import { standardizeComponents } from './standardize.js';

type Definition = Pick<ComponentDoc, 'name' | 'file' | 'line' | 'column'>;
export type DesignMigrationTask =
  | {
      priority: 1;
      kind: 'replace';
      component: Definition;
      replacement: string;
      count: number;
      firstUse: ComponentDoc['uses'][number];
    }
  | { priority: 2; kind: 'tokens'; file: string; count: number }
  | { priority: 2; kind: 'organize'; count: number }
  | {
      priority: 3;
      kind: 'consolidate';
      left: Definition;
      right: Definition;
      count: number;
      identicalBody: boolean;
      partialApi: boolean;
    };

function definition({ name, file, line, column }: Definition) {
  return { name, file, line, column };
}

/** Review resolved deprecations before token hotspots, then structural cleanup. */
export function planDesignMigration(
  catalog: ComponentCatalog,
  summary: TokenDashboard,
  rules?: ComponentRules,
) {
  const deprecated = new Map(
    Object.entries(rules === undefined ? {} : (parseComponentRules(rules).deprecated ?? {})),
  );
  const tasks: DesignMigrationTask[] = [];
  for (const doc of catalog.components) {
    const replacement = deprecated.get(doc.name);
    if (replacement && doc.uses.length)
      tasks.push({
        priority: 1,
        kind: 'replace',
        component: definition(doc),
        replacement,
        count: doc.uses.length,
        firstUse: doc.uses[0],
      });
  }
  const { audit } = summary;
  const uncovered = audit
    ? audit.coverage.total - audit.coverage.covered
    : summary.usage.total - summary.usage.covered;
  let remaining = uncovered;
  if (audit) {
    for (const { file, total, covered } of audit.hotspots) {
      tasks.push({ priority: 2, kind: 'tokens', file, count: total - covered });
      remaining -= total - covered;
    }
  } else if (uncovered > 0) {
    tasks.push({ priority: 2, kind: 'organize', count: uncovered });
    remaining = 0;
  }
  const { candidates, limited } = standardizeComponents(catalog);
  for (const { left, right, identicalBody, partialApi } of candidates) {
    if (deprecated.has(left.name) || deprecated.has(right.name)) continue;
    tasks.push({
      priority: 3,
      kind: 'consolidate',
      left: definition(left),
      right: definition(right),
      count: left.uses + right.uses,
      identicalBody,
      partialApi,
    });
  }
  tasks.sort((a, b) => a.priority - b.priority || b.count - a.count);
  return {
    limited:
      limited ||
      summary.limited ||
      summary.skipped > 0 ||
      !!summary.error ||
      remaining > 0 ||
      tasks.length > 100,
    total: tasks.length,
    tasks: tasks.slice(0, 100),
  };
}
