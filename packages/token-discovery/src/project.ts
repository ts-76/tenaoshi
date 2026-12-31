import { auditRules, type TokenFile } from './export.js';
import { governance, type TokenPolicy } from './governance.js';
import { customEntry, validateTokenDraft, type DraftToken, type TokenPlan } from './organize.js';

export type BrandSet = {
  active: string;
  others: { name: string; tokens: DraftToken[]; policy: TokenPolicy | null }[];
};
type SingleProject = {
  kind: 'tenaoshi-design-system';
  version: 1;
  tokens: DraftToken[];
  policy: TokenPolicy | null;
};
export type DesignSystemProject =
  | SingleProject
  | (Omit<SingleProject, 'version'> & { version: 2; brands: BrandSet });
function invalid(): never {
  throw Error('Invalid design system project.');
}
function key(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512;
}
function check(plan: TokenPlan, project: SingleProject) {
  if (
    !project ||
    project.kind !== 'tenaoshi-design-system' ||
    project.version !== 1 ||
    !Object.hasOwn(project, 'policy') ||
    Object.keys(project).length !== 4 ||
    !Array.isArray(project.tokens) ||
    !project.tokens.length ||
    project.tokens.length > 200
  )
    invalid();
  for (const row of project.tokens) {
    if (
      !row ||
      Object.keys(row).some(
        (k) => !['name', 'level', 'id', 'light', 'dark', 'merge'].includes(k),
      ) ||
      typeof row.name !== 'string' ||
      typeof row.id !== 'string' ||
      !/^[-\w]{1,64}$/.test(row.id) ||
      !['primitive', 'semantic', 'component'].includes(row.level) ||
      !key(row.light) ||
      (row.dark !== undefined && !key(row.dark)) ||
      (row.merge !== undefined &&
        (!Array.isArray(row.merge) || row.merge.length > 100 || !row.merge.every(key)))
    )
      invalid();
  }
  if (new TextEncoder().encode(JSON.stringify(project)).length > 60000)
    throw Error('Token draft is too large.');
  validateTokenDraft(plan, project.tokens);
  const rules = auditRules(plan, project.tokens);
  if (project.policy !== null)
    governance({ ...rules, policy: project.policy }, new Date().toISOString().slice(0, 10));
}

function validateProject(plan: TokenPlan, project: DesignSystemProject) {
  if (project?.version !== 2) {
    check(plan, project);
    return;
  }
  const { brands, ...active } = project;
  if (
    !brands ||
    Object.keys(brands).length !== 2 ||
    !Array.isArray(brands.others) ||
    brands.others.length > 11
  )
    invalid();
  if (new TextEncoder().encode(JSON.stringify(project)).length > 60000)
    throw Error('Token draft is too large.');
  check(plan, { ...active, version: 1 });
  const seen = new Set<string>();
  function name(value: string) {
    if (
      typeof value !== 'string' ||
      !value ||
      value !== value.trim() ||
      value.length > 48 ||
      /\p{Cc}/u.test(value)
    )
      invalid();
    const normalized = value.normalize('NFKC').toLowerCase();
    if (seen.has(normalized)) throw Error('Duplicate brand name.');
    seen.add(normalized);
  }
  name(brands.active);
  for (const row of brands.others) {
    if (!row || Object.keys(row).length !== 3 || !Object.hasOwn(row, 'policy')) invalid();
    name(row.name);
    check(plan, {
      kind: 'tenaoshi-design-system',
      version: 1,
      tokens: row.tokens,
      policy: row.policy,
    });
  }
}

export function exportProject(
  plan: TokenPlan,
  tokens: DraftToken[],
  policy: TokenPolicy | null = null,
  brands: BrandSet | null = null,
): TokenFile {
  const single: SingleProject = {
    kind: 'tenaoshi-design-system',
    version: 1,
    tokens,
    policy,
  };
  const project: DesignSystemProject = brands ? { ...single, version: 2, brands } : single;
  validateProject(plan, project);
  return { name: 'design-system.json', content: JSON.stringify(project, null, 2) + '\n' };
}

export function restoreProject(plan: TokenPlan, content: string): DesignSystemProject {
  if (content.length > 512 * 1024) invalid();
  const project = JSON.parse(content) as DesignSystemProject;
  if (Array.isArray(project?.tokens)) project.tokens = recoverSavedTokens(plan, project.tokens);
  if (project?.version === 2 && Array.isArray(project.brands?.others))
    for (const group of project.brands.others)
      if (Array.isArray(group?.tokens)) group.tokens = recoverSavedTokens(plan, group.tokens);
  validateProject(plan, project);
  return project;
}

// Only restore persisted primitives. New selections must still resolve against the current scan.
export function recoverSavedTokens(plan: TokenPlan, tokens: DraftToken[]): DraftToken[] {
  const keys = new Set(plan.entries.map((e) => e.key));
  return tokens.map((row) => {
    if (row?.level !== 'primitive') return row;
    const restored = { ...row };
    for (const mode of ['light', 'dark'] as const) {
      const value = row[mode];
      if (key(value) && !keys.has(value) && customEntry('custom:' + value, row.name))
        restored[mode] = 'custom:' + value;
    }
    return restored;
  });
}
