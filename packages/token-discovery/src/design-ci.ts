import { componentSnapshot, componentCompatibility } from './component-compatibility.js';
import { auditComponentRules, type ComponentRules } from './component-rules.js';
import { componentAdoption } from './component-adoption.js';
import type { ComponentCatalog } from './components.js';
import type { TokenPlan } from './organize.js';
import { restoreProject } from './project.js';
import { diffProjects } from './project-diff.js';

export type DesignCiOptions = {
  compatibility?: { catalog: ComponentCatalog; baseline: unknown };
  components?: { catalog: ComponentCatalog; rules: ComponentRules };
  projects?: { plan: TokenPlan; current: string; previous: string };
  adoption?: { catalog: ComponentCatalog; minimum?: number; baseline?: unknown };
};

type Snapshot = {
  kind: 'tenaoshi-component-adoption';
  version: 1 | 2;
  uses: number;
  candidates: number;
};

function readBaseline(value: unknown): Snapshot {
  const row = value as Snapshot;
  if (
    !row ||
    row.kind !== 'tenaoshi-component-adoption' ||
    (row.version !== 1 && row.version !== 2) ||
    Object.keys(row).length !== 4 ||
    ![row.uses, row.candidates].every((n) => Number.isInteger(n) && n >= 0 && n <= 5000) ||
    row.uses + row.candidates === 0
  )
    throw Error('Invalid adoption baseline.');
  return row;
}

function compareAdoption({
  catalog,
  minimum = 0,
  baseline,
}: NonNullable<DesignCiOptions['adoption']>) {
  if (!Number.isFinite(minimum) || minimum < 0 || minimum > 100)
    throw Error('Invalid minimum adoption.');
  const { uses, candidates, limited, templates } = componentAdoption(catalog);
  const total = uses + candidates;
  if (limited || !total)
    throw Error('Adoption requires a complete scan with comparable component sites.');
  const snapshot: Snapshot = {
    kind: 'tenaoshi-component-adoption',
    version: templates ? 2 : 1,
    uses,
    candidates,
  };
  const before = baseline === undefined ? undefined : readBaseline(baseline);
  if (before && before.version !== snapshot.version)
    throw Error('Adoption scope changed. Capture a new adoption baseline.');
  // Preserve ratios when comparing counts. The catalog rounds its display percentage.
  const percent = (100 * uses) / total;
  const previousPercent = before ? (100 * before.uses) / (before.uses + before.candidates) : null;
  const regressed = !!before && uses * (before.uses + before.candidates) < before.uses * total;
  return {
    snapshot,
    percent,
    previousPercent,
    minimum,
    belowMinimum: percent < minimum,
    regressed,
  };
}

export function checkDesignSystem({
  projects,
  adoption: gate,
  components,
  compatibility,
}: DesignCiOptions) {
  if (!projects && !gate && !components && !compatibility)
    throw Error('Choose a design system check.');
  if (projects && (projects.plan.skipped || projects.plan.limited))
    throw Error('Project comparison requires a complete scan.');
  // Return public names only. Avoid leaking exception paths or policy reasons in build logs.
  const breaking = projects
    ? diffProjects(
        restoreProject(projects.plan, projects.previous),
        restoreProject(projects.plan, projects.current),
      )
        .filter((change) => change.breaking)
        .map(({ brand, token, kind }) => ({ brand, token, kind }))
    : [];
  const governance = components
    ? auditComponentRules(components.catalog, components.rules)
    : undefined;
  if (governance?.limited) throw Error('Component rules require a complete catalog scan.');
  const api = compatibility
    ? componentCompatibility(compatibility.baseline, componentSnapshot(compatibility.catalog))
    : undefined;
  const adoption = gate ? compareAdoption(gate) : undefined;
  return {
    ...(api && { componentBreaks: api.changes, uncheckedProps: api.uncheckedProps }),
    ...(governance && { governance }),
    passed:
      !api?.changes.length &&
      !governance?.total &&
      !breaking.length &&
      !adoption?.belowMinimum &&
      !adoption?.regressed,
    breaking,
    adoption,
  };
}
