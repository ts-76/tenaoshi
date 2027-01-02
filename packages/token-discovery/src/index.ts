export * from './release.js';
export * from './registry.js';
export { migrateComponentProps } from './prop-codemod.js';
export { prepareFrameworkPackage, generateFrameworkPackage } from './framework-package.js';
export { frameworkPackageManifest, type PortableFramework } from './distribution.js';
export * from './component-compatibility.js';
export { migrateTokenReferences } from './token-codemod.js';
export { planCompatibilityCss } from './compatibility.js';
export * from './quality.js';
export { compareCiSummaries, ciComparisonMarkdown } from './ci-report.js';
export * from './component-migration-plan.js';
export {
  buildImpactIndex,
  traceTokenImpact,
  designSystemDependencies,
  tokenImpact,
  type Branch,
  type ImpactIndex,
} from './impact-graph.js';
export { syncTokenProjects } from './project-sync.js';
export {
  generateReactPackage,
  prepareReactPackage,
  type ReactPackageReview,
} from './react-package.js';
export { designSystemReport } from './design-report.js';
export { suggestVariantAxis, suggestVariantGrids } from './variant-naming.js';
export {
  planMultiAxisConsolidation,
  type MultiAxisConsolidation,
  type VariantAxis,
} from './multi-axis.js';
export {
  planCrossFileConsolidation,
  type CrossFileConsolidation,
} from './cross-file-consolidation.js';
export { planConsolidation, type Consolidation } from './consolidation.js';
export { planVariantConsolidation } from './variant-consolidation.js';
export {
  generateTokenPackage,
  tokenPackageManifest,
  reactPackageManifest,
} from './distribution.js';
export { generateDesignLibrary } from './library.js';
export { scaffoldDesignSystem } from './scaffold.js';
export {
  auditComponentRules,
  parseComponentRules,
  type ComponentRules,
} from './component-rules.js';
export { checkDesignSystem, type DesignCiOptions } from './design-ci.js';
export { compareBrands } from './brand-comparison.js';
export { planTokenWriteback, type TokenWriteback } from './writeback.js';
export { refactorTokens, type TokenRefactor } from './refactor.js';
export { storybookFile } from './storybook.js';
export { importTokens } from './import.js';
export { expand as resolveTokenRows } from './export.js';
export {
  exportProject,
  restoreProject,
  recoverSavedTokens,
  type BrandSet,
  type DesignSystemProject,
} from './project.js';
export {
  createVersion,
  releaseNotes,
  designSystemChangelog,
  migrationGuide,
  type DesignSystemVersion,
} from './versioning.js';
export { diffProjects, type ProjectSnapshot, type ProjectChange } from './project-diff.js';
import { governance } from './governance.js';
export type { TokenPolicy, PolicyException } from './governance.js';
import { accessibilityCollector } from './accessibility.js';
export { suggestTokenDraft, buildTheme, themePalette, contrastRatio } from './generate.js';
export { reconcileFigma, type FigmaChoices } from './figma-reconcile.js';
export { figmaSyncPlan } from './figma-sync.js';
import { isTemplate, scanTemplate } from './templates.js';
export {
  parseMigrationPlan,
  compareMigrationPlans,
  type SavedMigrationPlan,
} from './migration-tracking.js';
export { planDesignMigration, type DesignMigrationTask } from './migration-planner.js';
export { planComponentMigration, type ComponentMigration } from './component-migration.js';
export { componentAdoption, type ComponentAdoption } from './component-adoption.js';
export { componentApiReport, type ComponentApi, type ComponentApiIssue } from './component-api.js';
export { componentDependencyGraph } from './component-graph.js';
export { standardizeComponents, type StandardizationCandidate } from './standardize.js';
export { adoptionReport } from './catalog.js';
export {
  componentCatalog,
  componentMarkdown,
  type ComponentDoc,
  type ComponentUse,
  type ComponentCatalog,
} from './components.js';
import { tokenBaseline, tokenHealth } from './drift.js';
export {
  tokenBaseline,
  tokenHealth,
  compareTokenBaselines,
  type TokenBaseline,
  type TokenDrift,
} from './drift.js';
import { auditRules, expand } from './export.js';
import { planTokenMigration } from './migration.js';
import { triage, type TriageChoice } from './triage.js';
export {
  addTriagedTokens,
  countReplaceable,
  tokenSuitsProperty,
  variableTokens,
  type TriageAction,
  type TriageAdvice,
  type TriageChoice,
  type TriagedCandidate,
  type TriageReason,
} from './triage.js';
import { migrationSites, compareMigrationSites } from './migration-coverage.js';
import { collectAudit } from './audit.js';
import type { AuditRules } from './export.js';
export { auditRules, type AuditRules } from './export.js';
export type { Coverage } from './audit.js';
export { planTokenMigration, type MigrationSite, type MigrationPatch } from './migration.js';
import { categoryOf, values, length } from './values.js';
import {
  exportTokens as baseExport,
  type TokenFormat as BaseFormat,
  type TokenFile,
} from './export.js';
import { frameworkFiles } from './framework.js';
export { designSystemSite, publicDesignSystemSite } from './documentation.js';
export type { TokenFile };
export type TokenFormat = BaseFormat | 'shadcn' | 'tailwind3';
export function exportTokens(
  plan: TokenPlan,
  tokens: DraftToken[],
  format: TokenFormat,
): TokenFile[] {
  return format === 'shadcn' || format === 'tailwind3'
    ? frameworkFiles(plan, tokens, format)
    : baseExport(plan, tokens, format);
}
export function validateTokenPolicy(rules: AuditRules) {
  return governance(rules, new Date().toISOString().slice(0, 10))?.report();
}
import { Scales, type TokenPlan, type DraftToken } from './organize.js';
export {
  customEntry,
  draftEntries,
  validateTokenDraft,
  type TokenPlan,
  type DraftToken,
  type ScaleEntry,
  type ScaleKind,
} from './organize.js';
import { Analysis, type TokenAnalysis } from './analysis.js';
export type { TokenAnalysis } from './analysis.js';
import * as scss from 'postcss-scss';
import { normalizeColor } from './colors.js';
import { scanJsx } from './jsx.js';
import { knownUtility, scanUtilities } from './tailwind.js';
import postcss from 'postcss';

export type TokenCategory =
  | 'color'
  | 'spacing'
  | 'radius'
  | 'font-size'
  | 'font-weight'
  | 'line-height';
export interface CssSource {
  file: string;
  css: string;
}
export type DiscoverySource = CssSource | { file: string; code: string };
export interface Occurrence {
  file: string;
  line: number;
  column: number;
  selector: string;
  property: string;
  value: string;
}
export interface Candidate {
  category: TokenCategory;
  value: string;
  sites: Occurrence[];
  definitions: Occurrence[];
  utility?: boolean;
}

function definitionValue(raw: string) {
  const value = raw.trim().toLowerCase();
  return length.test(value) || /^(?:\d+|\d*\.\d+)$/.test(value) ? value : normalizeColor(value);
}

function repeatedCandidates(groups: Map<string, Candidate>) {
  return [...groups.values()]
    .filter(
      (group) =>
        group.definitions.length > 0 ||
        (group.sites.length >= 2 && (!group.utility || knownUtility(group.value))),
    )
    .sort(
      (a, b) =>
        b.sites.length - a.sites.length ||
        a.category.localeCompare(b.category) ||
        a.value.localeCompare(b.value),
    );
}

/** Collect authored values and match definitions independently of file order. */
export function discoverTokens(
  sources: Iterable<DiscoverySource>,
  options?: { maxOccurrences?: number },
) {
  const { groups, limited, skipped } = scan(sources, options);
  return { candidates: repeatedCandidates(groups), skipped, limited };
}

/** Recommend one next step for each candidate. Source and draft stay unchanged. */
export function triageTokens(
  sources: CssSource[],
  options?: {
    maxOccurrences?: number;
    plan?: TokenPlan;
    draft?: DraftToken[];
    choices?: Record<string, TriageChoice>;
  },
) {
  const { groups, limited, skipped } = scan(sources, options);
  const plan = options?.plan ?? organizeTokens(sources, options);
  const candidates = repeatedCandidates(groups);
  return {
    candidates: triage(
      sources,
      groups.values(),
      candidates,
      plan,
      options?.draft ?? [],
      options?.choices ?? {},
    ),
    limited: limited || plan.limited,
    skipped: Math.max(skipped, plan.skipped),
  };
}

export function analyzeTokens(
  sources: Iterable<DiscoverySource>,
  options?: { maxOccurrences?: number },
): TokenAnalysis {
  const analysis = new Analysis();
  const { definitions, groups, limited, skipped } = scan(sources, options, analysis);
  let utilities = 0;
  for (const group of groups.values())
    if (group.definitions.length || knownUtility(group.value)) utilities += group.sites.length;
  return { ...analysis.finish(definitions, utilities), limited, skipped };
}

export function organizeTokens(
  sources: Iterable<DiscoverySource>,
  options?: { maxOccurrences?: number },
) {
  const scales = new Scales();
  const analysis = new Analysis();
  const { definitions, limited, skipped } = scan(sources, options, analysis, scales);
  return scales.build({ ...analysis.finish(definitions, 0), limited, skipped }, definitions);
}

export function auditTokens(
  sources: Iterable<DiscoverySource>,
  rules: AuditRules,
  options?: { maxOccurrences?: number; today?: string },
) {
  const audit = collectAudit(rules, options?.maxOccurrences);
  const policy = governance(rules, options?.today ?? new Date().toISOString().slice(0, 10));
  const { skipped, limited } = scan(
    sources,
    options,
    undefined,
    undefined,
    audit,
    undefined,
    policy,
  );
  return {
    ...audit.finish(),
    ...(policy ? { governance: policy.report() } : {}),
    skipped,
    limited,
  };
}
export type TokenAudit = ReturnType<typeof auditTokens>;

/** Compare value-only edits. Migration preserves declaration order and appends definitions. */
export function compareMigrationCoverage(
  before: CssSource[],
  after: CssSource[],
  rules: AuditRules,
  maxOccurrences = 2000,
) {
  function measure(sources: CssSource[]) {
    const sites = migrationSites();
    const audit = collectAudit(rules, maxOccurrences, sites);
    const { limited, skipped } = scan(sources, { maxOccurrences }, undefined, undefined, audit);
    if (limited || skipped) throw new Error('Migration requires a complete scan.');
    return { coverage: audit.finish().coverage, sites: sites.entries };
  }
  const original = measure(before);
  const projected = measure(after);
  return {
    coverage: { before: original.coverage, after: projected.coverage },
    comparison: compareMigrationSites(original.sites, projected.sites),
  };
}

export function auditAccessibility(
  sources: Iterable<DiscoverySource>,
  options?: { maxOccurrences?: number },
) {
  const collector = accessibilityCollector(options?.maxOccurrences);
  const { limited, skipped } = scan(sources, options, undefined, undefined, undefined, collector);
  return { ...collector.report(), limited, skipped };
}

function scan(
  sources: Iterable<DiscoverySource>,
  { maxOccurrences = Infinity } = {},
  analysis?: Analysis,
  scales?: Scales,
  audit?: ReturnType<typeof collectAudit>,
  accessibility?: ReturnType<typeof accessibilityCollector>,
  policy?: ReturnType<typeof governance>,
) {
  const groups = new Map<string, Candidate>();
  const definitions = new Map<string, Occurrence[]>();
  const themes = new Map<string, Occurrence[]>();
  let skipped = 0;
  let limited = false;
  let count = 0;

  function add(site: Occurrence, raw: string, utility?: string, block?: number) {
    const definition = site.property.startsWith('--') || site.property.startsWith('$');
    if (!definition && !utility) audit?.visit?.(site);
    if (raw.length > 128) {
      if (definition) scales?.reserve(site.property, undefined);
      return;
    }
    if (!utility && accessibility?.record(site, raw, block) === false) {
      limited = true;
      return false;
    }
    if (definition) {
      const value = definitionValue(raw);
      scales?.reserve(site.property, value);
      if (!value) return;
      if (++count > maxOccurrences) return false;
      const matches = definitions.get(value) ?? [];
      matches.push(site);
      definitions.set(value, matches);
      if (site.selector.startsWith('@theme')) {
        const named = themes.get(site.property) ?? [];
        named.push(site);
        themes.set(site.property, named);
      }
      return;
    }
    const category = categoryOf(site.property.toLowerCase());
    if (category && (analysis || audit) && !utility) {
      // Retain the authored scale and typography after a change to var(--token, literal).
      const fallback = /^var\((--[\w-]+),\s*(.+)\)$/.exec(raw);
      const original = fallback ? values(category, fallback[2]) : [];
      const ref =
        (original.length === 1 ? fallback?.[1] : undefined) ??
        /^var\(\s*(--[\w-]+)\s*(?:,[^()]*)?\)$/.exec(raw.trim())?.[1] ??
        (/\.scss$/i.test(site.file) && /^\$[\w-]+$/.test(raw.trim()) ? raw.trim() : undefined);
      if (ref) {
        if (++count > maxOccurrences) return false;
        if (original.length === 1) scales?.add(category, original[0], site, 0);
        policy?.record(site, ref);
        audit?.record(site, category, [ref], true);
        analysis?.record(
          site,
          category,
          [ref],
          block,
          'reference',
          scales && original.length === 1 ? original[0] : undefined,
        );
        return;
      }
    }
    if (analysis && !scales && !utility && /var\(/i.test(raw)) {
      const size = analysis.recordOther(site, raw, maxOccurrences - count);
      if (size === false) {
        limited = true;
        return false;
      }
      count += size;
      if (size) return;
    }
    if (!category) return;
    const normalized = utility ? [utility] : values(category, raw, site.property.toLowerCase());
    if ((analysis || audit) && normalized.length) {
      if (count + normalized.length > maxOccurrences) {
        count = maxOccurrences + 1;
        return false;
      }
      count += normalized.length;
      if (!utility) {
        audit?.record(site, category, normalized, false);
        analysis?.record(site, category, normalized, block, 'literal');
        if (scales) for (const value of normalized) scales.add(category, value, site);
        return;
      }
    }
    for (const value of normalized) {
      if (!analysis && !audit && ++count > maxOccurrences) return false;
      const key = category + ':' + value;
      const group: Candidate = groups.get(key) ?? {
        category,
        value,
        sites: [],
        definitions: [],
        ...(utility ? { utility: true } : {}),
      };
      group.sites.push(site);
      groups.set(key, group);
    }
  }

  add.duplicate = audit?.visit;
  for (const source of sources) {
    const { file } = source;
    const code = 'code' in source ? source.code : source.css;
    try {
      if (isTemplate(file)) scanTemplate(file, code, add);
      else if (/\.[jt]sx$/i.test(file)) {
        scanJsx(file, code, add, audit?.component);
      } else {
        const sheet = /\.scss$/i.test(file) ? scss.parse(code) : postcss.parse(code);
        sheet.walk((decl) => {
          if (decl.type === 'atrule' && decl.name === 'apply' && decl.parent?.type === 'rule') {
            const pos = decl.source?.start;
            if (!pos) return;
            return scanUtilities(
              decl.params,
              {
                file,
                line: pos.line,
                column: pos.column,
                selector: decl.parent.selector.slice(0, 150) + ' @apply',
              },
              add,
            );
          }
          if (decl.type !== 'decl') return;
          let rule = decl.parent;
          // A nested conditional block inherits its containing style rule.
          while (rule?.type === 'atrule' && /^(media|layer)$/i.test(rule.name)) rule = rule.parent;
          const pos = decl.source?.start;
          if (!pos) return;
          const selector =
            rule?.type === 'root' && decl.prop.startsWith('$') && /\.scss$/i.test(file)
              ? 'SCSS'
              : rule?.type === 'rule'
                ? rule.selector
                : rule?.type === 'atrule' && rule.name === 'theme' && decl.prop.startsWith('--')
                  ? ('@theme ' + rule.params).trim()
                  : undefined;
          if (!selector) return;
          if (
            accessibility &&
            decl.prop.startsWith('--') &&
            decl.parent?.type === 'rule' &&
            decl.parent.selectors.includes(':root')
          ) {
            // Layers affect precedence, not whether the rule applies.
            let ancestor = decl.parent.parent;
            while (ancestor?.type === 'atrule' && ancestor.name.toLowerCase() === 'layer')
              ancestor = ancestor.parent;
            if (ancestor?.type === 'root') accessibility.markGlobal(decl.prop);
          }
          return add(
            {
              file,
              line: pos.line,
              column: pos.column,
              selector: selector.slice(0, 160),
              property: decl.prop,
              value: decl.value,
            },
            decl.value,
            undefined,
            decl.parent?.source?.start?.offset,
          );
        });
      }
    } catch (error) {
      if (!(
        error instanceof postcss.CssSyntaxError ||
        error instanceof SyntaxError ||
        error instanceof RangeError
      ))
        throw error;
      skipped++;
    }
    if (limited || count > maxOccurrences) {
      limited = true;
      break;
    }
  }
  for (const group of groups.values()) {
    group.definitions = (group.utility ? themes : definitions).get(group.value) ?? [];
  }
  return { groups, definitions, limited, skipped };
}

export type TokenDashboard = ReturnType<typeof summarizeTokens>;
export function summarizeTokens(
  sources: CssSource[],
  plan: TokenPlan,
  draft: DraftToken[],
  options?: { maxOccurrences?: number },
) {
  const discovery = discoverTokens(sources, options);
  const analysis = analyzeTokens(sources, options);
  const base = {
    accessibility: auditAccessibility(sources, options),
    sources: sources.length,
    candidates: discovery.candidates.length,
    limited: plan.limited || discovery.limited || analysis.limited,
    skipped: Math.max(plan.skipped, discovery.skipped, analysis.skipped),
    usage: {
      covered: analysis.usage.variables,
      total: analysis.usage.variables + analysis.usage.literals,
      percent: analysis.usage.percent,
    },
    similar: analysis.palette.filter((group) => group.length > 1).length,
    duplicates: analysis.duplicates.length,
    step: plan.step,
  };
  if (!draft.length) return { ...base, audit: null, error: null };
  let rules;
  try {
    rules = auditRules(plan, draft);
  } catch (error) {
    return { ...base, audit: null, error: error instanceof Error ? error.message : String(error) };
  }
  const report = auditTokens(sources, rules, options);
  const issues = { literal: 0, outside: 0, unknown: 0, mismatch: 0 };
  for (const finding of report.findings) issues[finding.issue]++;
  const references = new Map(analysis.usage.references.map((r) => [r.value, r.sites]));
  const graph = expand(plan, draft).map((row) => ({
    ...row,
    sites: (references.get(row.name) ?? []).map(({ file, line, column }) => ({
      file,
      line,
      column,
    })),
  }));
  const baseline =
    base.limited || base.skipped || report.limited || report.skipped || !report.coverage.total
      ? null
      : tokenBaseline(report);
  const health = baseline ? Math.round(tokenHealth(baseline)) : null;
  const hotspots = report.files
    .filter((f) => f.total > f.covered)
    .sort((a, b) => b.total - b.covered - (a.total - a.covered) || a.file.localeCompare(b.file))
    .slice(0, 5);
  const migration = base.limited || base.skipped ? null : planTokenMigration(sources, plan, draft);
  return {
    ...base,
    error: null,
    audit: {
      graph,
      baseline,
      health,
      coverage: report.coverage,
      categories: report.categories,
      issues,
      hotspots,
      findings: report.findings.length,
      components: report.components.length,
      componentsLimited: report.componentsLimited,
      migrations: migration?.sites.length ?? null,
      destinations: migration?.destinations.length ?? 0,
    },
  };
}

export type TokenSnapshot = {
  /** Static component uses and eligible native matches. Older snapshots omit this measurement. */
  adoption?: { uses: number; candidates: number; templates?: true } | null;
  health?: number | null;
  recordedAt: string;
  tokens: number;
  findings: number | null;
  covered: number | null;
  total: number;
  variables: number;
};

export function recordTokenSnapshot(
  history: TokenSnapshot[],
  summary: TokenDashboard,
  draft: DraftToken[],
  now = new Date(),
  components?: { uses: number; candidates: number; limited: boolean; templates?: boolean },
): TokenSnapshot[] {
  if (summary.limited || summary.skipped || summary.error || !!summary.audit !== !!draft.length)
    return history;
  const { audit, usage } = summary;
  const metrics = {
    health: audit?.health ?? null,
    tokens: draft.length,
    findings: audit?.findings ?? null,
    covered: audit?.coverage.covered ?? null,
    total: usage.total,
    variables: usage.covered,
  };
  const adoption =
    components && !components.limited && components.uses + components.candidates > 0
      ? {
          uses: components.uses,
          candidates: components.candidates,
          ...(components.templates ? { templates: true as const } : {}),
        }
      : null;
  const last = history.at(-1);
  if (
    last &&
    last.adoption?.templates === adoption?.templates &&
    last.adoption?.uses === adoption?.uses &&
    last.adoption?.candidates === adoption?.candidates &&
    (Object.keys(metrics) as (keyof typeof metrics)[]).every((key) => last[key] === metrics[key])
  )
    return history;
  return [
    ...history.slice(-99),
    { ...metrics, ...(components ? { adoption } : {}), recordedAt: now.toISOString() },
  ];
}
