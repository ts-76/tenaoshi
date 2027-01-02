import { isDeepStrictEqual } from 'node:util';
import { tokenHistory } from './token-draft.js';
import {
  createVersion,
  componentSnapshot as snapshotContracts,
  publicBindings,
  parseComponentRules,
  planDesignMigration,
  designSystemReport,
  type SavedMigrationPlan,
  type DesignSystemVersion,
  exportProject,
  type BrandSet,
  validateTokenPolicy,
  type TokenPolicy,
  generateDesignLibrary,
  generateTokenPackage,
  prepareReactPackage,
  prepareFrameworkPackage,
  publicDesignSystemSite,
  buildImpactIndex,
  designSystemSite,
  adoptionReport,
  componentAdoption,
  componentCatalog,
  planComponentMigration,
  migrateTokenReferences,
  migrateComponentProps,
  planConsolidation,
  planCrossFileConsolidation,
  type CrossFileConsolidation,
  planVariantConsolidation,
  planMultiAxisConsolidation,
  type MultiAxisConsolidation,
  type VariantAxis,
  type Consolidation,
  type ComponentMigration,
  componentMarkdown,
  recordTokenSnapshot,
  compareTokenBaselines,
  type TokenDrift,
  type TokenSnapshot,
  summarizeTokens,
  auditTokens,
  compareMigrationCoverage,
  auditRules,
  triageTokens,
  variableTokens,
  type TriageAdvice,
  type TriageChoice,
  type TriagedCandidate,
  analyzeTokens,
  organizeTokens,
  exportTokens,
  planTokenWriteback,
  refactorTokens,
  type TokenRefactor,
  restoreProject,
  recoverSavedTokens,
  planTokenMigration,
  type TokenFormat,
  validateTokenDraft,
  type DraftToken,
} from '@tenaoshi/design-system';
import { projectCss } from './project-css.js';
import { searchComponents, searchTokens } from './mcp-search.js';
import { commandPaletteCatalog } from './command-palette-catalog.js';
import { cssApproval, type CssProgress } from './css-approval.js';
import { scanDuplicates } from './css-duplicates.js';
import { componentLibrary, insertComponent } from './component-library.js';
import { annotationJsx } from './annotation-jsx.js';
import { annotationCss } from './annotation-css.js';
import { sourcePreview } from './source-preview.js';
import { extractRepeatedJsx, proposedJsx, type JsxProposal, transformJsx } from './jsx-tools.js';
import { scanImages } from './image-assets.js';
import { migrationChange, scanDesignTokens, tokenChange } from './design-tokens.js';
import { sharedReplacement } from './annotation-edits.js';
import {
  editableStylesheet,
  matchesLocalModuleClass,
  parseStylesheet,
} from './css-rule-mutations.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  Annotation,
  AnnotationAnchor,
  AnnotationBatch,
  AnnotationFileChange,
  AnnotationResult,
  AnnotationReviewGroup,
  AnnotationViewport,
  InlineStyleReference,
  InlineStyleFinding,
} from '@tenaoshi/core';
import { hasErrorCode, SourceError } from '@tenaoshi/core';
import { contentDigest, type MutationService } from './mutation-service.js';
import { maxScanBytes, readInlineStyleFile, scanInlineStyles } from './inline-style-scan.js';
import { ProjectPaths } from './project-paths.js';

export type {
  Annotation,
  AnnotationAnchor,
  AnnotationBatch,
  AnnotationFileChange,
  AnnotationResult,
};
function diagnosticRequest(location: string, finding: InlineStyleFinding['issues'][number]) {
  const scope = `Review only the selected issue at ${location}.`;
  const preserve =
    'Preserve responsive behavior and unselected declarations. Return proposed changes for review.';
  if (finding.kind === 'repeated') {
    return `${scope} Repeated property ${JSON.stringify(finding.property)} has these static values in source order: ${JSON.stringify(finding.values)}. Review these occurrences together. Remove only redundant occurrences, retaining the effective value, priorities and intentional fallbacks. Leave ambiguous cases unchanged. ${preserve}`;
  }
  const duplicate = finding.kind === 'duplicate';
  const label = duplicate ? 'duplicate declaration' : 'hardcoded ' + finding.kind;
  const action = duplicate
    ? 'Consolidate where safe, preserving intentional fallbacks.'
    : 'Reuse a matching project token where possible.';
  return `${scope} Selected ${label}: ${JSON.stringify([finding.property, finding.value])}. ${action} ${preserve}`;
}

type BatchRecord = Omit<AnnotationBatch, 'annotations'> & {
  ids: string[];
  sharedBases?: { file: string; content: string }[];
  approved?: boolean | string[];
  inlineSelection?: string;
  pendingJsx?: string[];
  cssProgress?: CssProgress[];
};
interface DesignWorkspace {
  savedAt: string;
  id: string;
  project: string | null;
  plan: SavedMigrationPlan;
  inventory: { file: string; name: string; uses: number }[];
  limited: boolean;
}
interface WorkspaceAnnotations {
  designWorkspace?: DesignWorkspace;
  workspaceHistory?: DesignWorkspace[];
  tokenVersions?: DesignSystemVersion[];
  tokenHistory?: TokenSnapshot[];
  tokenDraft?: DraftToken[];
  tokenPolicy?: TokenPolicy;
  tokenBrands?: BrandSet;
  tokenProposal?: DraftToken[];
  tokenTriage?: Record<string, TriageChoice>;
  tokenAdvice?: TriageAdvice[];
  tokenAdviceAt?: number;
  version: 1;
  annotations: Annotation[];
  batches: BatchRecord[];
}

function firstBy<T>(items: readonly T[], keyOf: (item: T) => string) {
  const index = new Map<string, T>();
  for (const item of items) {
    const key = keyOf(item);
    if (!index.has(key)) index.set(key, item);
  }
  return index;
}

function decidedParts(progress: CssProgress) {
  return new Set([...progress.applied, ...progress.rejected]);
}

function syncCss(state: WorkspaceAnnotations, progress: CssProgress) {
  const decided = decidedParts(progress);
  const complete = progress.ids.every((id) => decided.has(id));
  const notes = new Set(progress.notes);
  for (const note of state.annotations)
    if (notes.has(note.id)) {
      note.status = complete ? 'applied' : 'done';
      note.cssApproval = {
        applied: progress.applied.length,
        rejected: progress.rejected.length,
        total: progress.ids.length,
      };
    }
}
const maxSourceBytes = 512 * 1024;
const maxStorageBytes = 32 * 1024 * 1024;
const digestPattern = /^[0-9a-f]{64}$/;
const editableFile = /\.(tsx|jsx|ts|js|css|html)$/i;

export class AnnotationStore {
  readonly projectId: string;
  private readonly paths: ProjectPaths;
  private readonly stateFile: string;
  private readonly applying = new Set<string>();

  constructor(
    root: string,
    private readonly mutations: MutationService,
    stateDirectory?: string,
  ) {
    this.paths = new ProjectPaths(root);
    this.projectId = contentDigest(this.paths.root).slice(0, 24);
    this.stateFile = path.join(stateDirectory ?? this.paths.root, '.tenaoshi-annotations.json');
    mutations.restoreApprovals = (ids, applied) => {
      const restored = new Set(ids);
      this.change((state) => {
        for (const batch of state.batches)
          for (const progress of batch.cssProgress ?? []) {
            const ids = progress.ids.filter((key) => restored.has(key));
            if (!ids.length) continue;
            delete batch.approved;
            for (const key of ids) {
              if (progress.applied.includes(key) === applied || progress.rejected.includes(key))
                throw new SourceError('HISTORY_CONFLICT', 'CSS approvals changed.');
              restored.delete(key);
              if (applied) progress.applied.push(key);
              else progress.applied = progress.applied.filter((value) => value !== key);
            }
            syncCss(state, progress);
          }
        const affected = state.annotations.filter((note) => restored.has(note.id));
        if (
          affected.length !== restored.size ||
          affected.some(
            (note) => !note.hasProposal || note.status !== (applied ? 'done' : 'applied'),
          )
        )
          throw new SourceError(
            'HISTORY_CONFLICT',
            'Annotation approvals changed outside this history.',
          );
        const batches = new Set(affected.map((note) => note.batchId));
        for (const batch of state.batches) if (batches.has(batch.id)) delete batch.approved;
        for (const note of affected) note.status = applied ? 'applied' : 'done';
      });
    };
  }

  private load(): WorkspaceAnnotations {
    const stat = fs.lstatSync(this.stateFile, { throwIfNoEntry: false });
    if (!stat) return { version: 1, annotations: [], batches: [] };
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxStorageBytes) {
      throw new Error('Invalid annotation storage file.');
    }
    const fd = fs.openSync(this.stateFile, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    let state: WorkspaceAnnotations;
    try {
      state = JSON.parse(fs.readFileSync(fd, 'utf8'));
    } finally {
      fs.closeSync(fd);
    }
    if (state.version !== 1 || !Array.isArray(state.annotations) || !Array.isArray(state.batches)) {
      throw new Error('Unrecognized annotation storage format.');
    }
    return state;
  }

  private lock(file: string) {
    try {
      return fs.openSync(file, 'wx', 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!stat || !stat.isFile() || stat.nlink !== 1 || stat.size > 14) {
        throw new Error('Another editor is saving annotations. Try again.');
      }
      if (Date.now() - stat.mtimeMs > 60_000) {
        const owner = Number(fs.readFileSync(file, 'utf8'));
        let abandoned = owner === 0;
        if (Number.isSafeInteger(owner) && owner > 0) {
          try {
            process.kill(owner, 0);
          } catch (error) {
            abandoned = (error as NodeJS.ErrnoException).code === 'ESRCH';
          }
        }
        const current = fs.lstatSync(file, { throwIfNoEntry: false });
        if (abandoned && current?.ino === stat.ino && current.mtimeMs === stat.mtimeMs) {
          fs.unlinkSync(file);
          return fs.openSync(file, 'wx', 0o600);
        }
      }
      throw new Error('Another editor is saving annotations. Try again.');
    }
  }

  private change<T>(update: (state: WorkspaceAnnotations) => T): T {
    const lock = this.stateFile + '.lock';
    const temporary = this.stateFile + '.' + randomUUID() + '.tmp';
    const handle = this.lock(lock);
    try {
      fs.writeFileSync(handle, String(process.pid));
      const state = this.load();
      const result = update(state);
      const data = JSON.stringify(state);
      if (Buffer.byteLength(data) > maxStorageBytes) throw new Error('Annotation storage is full.');
      fs.writeFileSync(temporary, data, { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, this.stateFile);
      return result;
    } finally {
      fs.rmSync(temporary, { force: true });
      fs.closeSync(handle);
      fs.rmSync(lock, { force: true });
    }
  }

  private text(value: unknown, maximum: number) {
    if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
      throw new Error('Enter text up to ' + maximum + ' characters.');
    }
    return value.trim();
  }

  private relativeSource(file: string) {
    const absolute = this.paths.sourceFile(file);
    const relative = path.relative(this.paths.root, absolute).replace(/\\/g, '/');
    if (relative.split('/').some((segment) => segment.startsWith('.')))
      throw new Error('Source file is outside the annotation scope.');
    return { absolute, relative };
  }

  private anchor(anchor: AnnotationAnchor): AnnotationAnchor {
    if (
      typeof anchor?.url !== 'string' ||
      !/^\/(?!\/)/.test(anchor.url) ||
      anchor.url.length > 2048 ||
      ![anchor.x, anchor.y, anchor.viewportWidth, anchor.viewportHeight].every(Number.isFinite) ||
      Math.abs(anchor.x) > 1e7 ||
      Math.abs(anchor.y) > 1e7 ||
      anchor.viewportWidth <= 0 ||
      anchor.viewportHeight <= 0 ||
      anchor.viewportWidth > 10000 ||
      anchor.viewportHeight > 10000
    ) {
      throw new Error('Choose a valid location on the canvas.');
    }
    let source: string | undefined;
    const match =
      typeof anchor.source === 'string' && anchor.source.match(/^(.*?):(\d+:\d+(?::[0-9a-f]+)?)$/i);
    if (match) source = this.relativeSource(match[1]).relative + ':' + match[2];
    if (anchor.kind === 'source' && !source) throw new Error('Choose a valid source location.');
    return {
      url: new URL(anchor.url, 'http://localhost').pathname,
      x: anchor.x,
      y: anchor.y,
      viewportWidth: anchor.viewportWidth,
      viewportHeight: anchor.viewportHeight,
      source,
      ...(anchor.kind === 'source' && { kind: anchor.kind }),
      label: typeof anchor.label === 'string' ? anchor.label.trim().slice(0, 200) : undefined,
    };
  }

  list() {
    return this.load().annotations;
  }

  async component(input: {
    file: string;
    line: number;
    column: number;
    expectedDigest: string;
    apply: boolean;
    component?: { file: string; name: string; digest: string };
  }) {
    const original = this.source(input.file, /\.[jt]sx$/i);
    if (original.expectedDigest !== input.expectedDigest)
      throw Error('Source changed. Select the element again.');
    const choice = input.component;
    if (!choice) {
      if (input.apply) throw Error('Select a component first.');
      return componentLibrary(this.paths, original.file);
    }
    const plan = () => insertComponent(this.paths, original.file, original.content, input, choice);
    const { content, tag, jsx } = plan();
    const changes = [{ ...original, content }];
    if (input.apply) {
      // The mutation queue verifies the caller digest. Check the definition
      // and its import graph again after any earlier writes have settled.
      const result = await this.mutations.applyReplacements(
        randomUUID(),
        changes,
        [],
        () => {
          if (plan().content !== content) throw Error('Component changed. Search again.');
        },
        'Insert ' + jsx,
      );
      if (!result.success) throw Error(result.error);
      return { applied: true };
    }
    const result = await this.mutations.previewReplacements(changes);
    if (!result.success) throw Error(result.error);
    return {
      files: result.files,
      destination: original.file + ':' + input.line + ':' + input.column + ' · <' + tag + '>',
      jsx,
    };
  }

  async jsx(input: Parameters<typeof transformJsx>[1]) {
    const original = this.source(input.file, /\.[jt]sx$/i);
    if (original.expectedDigest !== input.expectedDigest)
      throw Error('Source changed. Select the element again.');
    const { content, items, selection } = transformJsx(original.content, input);
    if (input.mode === 'list') return { items, file: original.file };
    const changes = [{ ...original, content }];
    if (input.apply) {
      const result = await this.mutations.applyReplacements(
        randomUUID(),
        changes,
        [],
        undefined,
        input.mode + ' JSX · ' + (input.name ?? input.line + ':' + input.column),
      );
      if (!result.success) throw Error(result.error);
      return { items };
    }
    const result = await this.mutations.previewReplacements(changes);
    if (!result.success) throw Error(result.error);
    return { items, file: original.file, files: result.files, selection };
  }
  stageImage(name: string, data: Buffer) {
    return this.mutations.stageImage(name, data);
  }
  imageAssets() {
    return scanImages(this.paths);
  }
  classImpact(name: string) {
    const { uses, limited, skipped } = scanDesignTokens(this.paths, name).result;
    return { sites: Object.hasOwn(uses, name) ? uses[name] : [], limited, skipped };
  }
  adoptionReport() {
    const { summary, drift, history, baselineError } = this.tokenDashboard();
    if (!summary.audit?.baseline) throw Error('Incomplete or empty scan.');
    if (baselineError) throw Error('Invalid token baseline.');
    return {
      name: 'adoption.html',
      content: adoptionReport(summary.audit.baseline, drift, history),
    };
  }
  private componentSources() {
    const status = { limited: false, skipped: 0 };
    const sources = [...projectCss(this.paths, status, 'discovery')];
    const snapshot = contentDigest(JSON.stringify(sources));
    return { sources, status, snapshot };
  }
  private checkImportSiblings(file: string) {
    const stem = this.paths.sourceFile(file).slice(0, -4);
    if (
      ['', '.js', '.ts', '.mjs', '.mts', '.cjs', '.cts', '.json'].some((ext) =>
        fs.lstatSync(stem + ext, { throwIfNoEntry: false }),
      )
    )
      throw Error('Ambiguous component import. Check sibling modules.');
  }
  async migrateComponent(input: {
    snapshot: string;
    selection:
      | ComponentMigration
      | MultiAxisConsolidation
      | (Consolidation & { variant?: boolean; axis?: VariantAxis })
      | CrossFileConsolidation;
    review?: string;
  }) {
    const prepare = () => {
      const { sources, status, snapshot } = this.componentSources();
      if (snapshot !== input.snapshot) throw Error('Source changed. Reopen the component catalog.');
      if (status.limited || status.skipped) throw Error('Component scan is incomplete.');
      const { selection } = input;
      const plan = () => {
        if ('members' in selection) return planMultiAxisConsolidation(sources, selection);
        if ('rightFile' in selection) return planCrossFileConsolidation(sources, selection);
        if (!('left' in selection)) return planComponentMigration(sources, selection, status);
        if (selection.variant) return planVariantConsolidation(sources, selection, selection.axis);
        if (selection.axis) throw Error('Choose a variant before editing its axis.');
        return planConsolidation(sources, selection);
      };
      const { changes, replacements } = plan();
      if (changes.some((c) => c.file !== input.selection.file)) {
        // Discovery does not enumerate JS/TS siblings. An extensionless import
        // could bind to one of them instead of the reviewed JSX module.
        for (const file of 'rightFile' in input.selection
          ? [input.selection.file, input.selection.rightFile]
          : [input.selection.file]) {
          this.checkImportSiblings(file);
        }
      }
      const edits = changes.map(({ file, before, content }) => ({
        file,
        expectedDigest: contentDigest(before),
        content,
      }));
      const review = contentDigest(JSON.stringify([snapshot, input.selection, edits]));
      if (input.review !== undefined && input.review !== review)
        throw Error('Selection changed. Review again.');
      return { edits, review, replacements };
    };
    const { edits, review, replacements } = prepare();
    if (input.review === undefined) {
      const preview = await this.mutations.previewReplacements(edits);
      if (!preview.success) throw Error(preview.error);
      return { files: preview.files, review, replacements };
    }
    const result = await this.mutations.applyReplacements(
      randomUUID(),
      edits,
      [],
      () => {
        prepare();
      },
      'rightFile' in input.selection
        ? 'Consolidate exported components'
        : 'left' in input.selection || 'members' in input.selection
          ? 'Consolidate local components'
          : 'Migrate JSX to shared component',
    );
    if (!result.success) throw Error(result.error);
    return { applied: true };
  }
  editorCatalog() {
    const state = this.load();
    return {
      ...this.componentCatalog(),
      workspace: this.workspaceInfo(state),
    };
  }
  private workspaceInfo({ designWorkspace, workspaceHistory = [] }: WorkspaceAnnotations) {
    if (!designWorkspace) return null;
    const describe = ({ id, savedAt, plan, inventory, limited, project }: DesignWorkspace) => ({
      id,
      savedAt,
      inventory,
      limited,
      hasTokens: !!project,
      reviewed: plan.tasks.filter((task) => task.reviewed).length,
      tasks: plan.tasks.length,
      rules: plan.rules,
    });
    return {
      ...describe(designWorkspace),
      plan: designWorkspace.plan,
      history: workspaceHistory.map(describe),
    };
  }
  private recordWorkspace(state: WorkspaceAnnotations, workspace: DesignWorkspace) {
    const history: DesignWorkspace[] = [];
    let budget = 8 * 1024 * 1024;
    if (state.designWorkspace) {
      for (const previous of [state.designWorkspace, ...(state.workspaceHistory ?? [])]) {
        budget -= Buffer.byteLength(JSON.stringify(previous));
        if (budget < 0 || history.length >= 9) break;
        history.push(previous);
      }
    }
    state.workspaceHistory = history;
    state.designWorkspace = workspace;
    return this.workspaceInfo(state);
  }
  saveDesignWorkspace(
    input: {
      snapshot: string;
      revision: string;
      previous: string | null;
    } & ({ rules: unknown; reviewed: string[] } | { restore: string }),
  ) {
    return this.change((state) => {
      const sources: { file: string; css: string }[] = [];
      const organizer = this.organizeTokens(sources);
      if (organizer.proposal) throw Error('Review the pending token proposal first.');
      if (
        (state.designWorkspace?.id ?? null) !== input.previous ||
        organizer.revision !== input.revision ||
        contentDigest(JSON.stringify(sources)) !== input.snapshot
      )
        throw Error('Workspace changed. Reopen the dashboard.');
      if ('restore' in input) {
        const checkpoint = state.workspaceHistory?.find((item) => item.id === input.restore);
        if (!checkpoint) throw Error('Workspace changed. Reopen the dashboard.');
        return this.recordWorkspace(state, {
          ...checkpoint,
          id: randomUUID(),
          savedAt: new Date().toISOString(),
        });
      }
      const rules = parseComponentRules(input.rules);
      const summary = summarizeTokens(sources, organizer.plan, organizer.draft, {
        maxOccurrences: 2000,
      });
      const catalog = componentCatalog(sources);
      catalog.limited ||= organizer.plan.limited || organizer.plan.skipped > 0;
      const result = planDesignMigration(catalog, summary, rules);
      const reviewed = new Set(input.reviewed);
      if (
        reviewed.size !== input.reviewed.length ||
        input.reviewed.some((key) => !result.tasks.some((task) => JSON.stringify(task) === key))
      )
        throw Error('Invalid migration plan.');
      const { plan, draft, policy, brands } = organizer;
      const workspace: DesignWorkspace = {
        id: randomUUID(),
        savedAt: new Date().toISOString(),
        project: draft.length ? exportProject(plan, draft, policy, brands).content : null,
        plan: {
          kind: 'tenaoshi-migration-plan',
          version: 1,
          rules,
          ...result,
          tasks: result.tasks.map((task) => ({
            ...task,
            reviewed: reviewed.has(JSON.stringify(task)),
          })),
        },
        inventory: catalog.components.map(({ file, name, uses }) => ({
          file,
          name,
          uses: uses.length,
        })),
        limited: catalog.limited || catalog.skipped > 0,
      };
      return this.recordWorkspace(state, workspace);
    });
  }
  systemReport(language: 'en' | 'ja') {
    const sources: { file: string; css: string }[] = [];
    const { summary, history, historyError } = this.tokenDashboard(false, sources);
    const catalog = componentCatalog(sources);
    catalog.limited ||= summary.limited || summary.skipped > 0;
    return designSystemReport(summary, catalog, history, {
      language,
      historyError,
      rules: this.load().designWorkspace?.plan.rules,
    });
  }
  componentCatalog() {
    const { sources, status, snapshot } = this.componentSources();
    const catalog = componentCatalog(sources);
    catalog.limited ||= status.limited;
    catalog.skipped += status.skipped;
    if (catalog.limited || catalog.skipped) {
      for (const doc of catalog.components) {
        if (doc.adoption) doc.adoption = { ...doc.adoption, limited: true, percent: null };
      }
    }
    return { ...catalog, snapshot, markdown: componentMarkdown(catalog) };
  }
  editorDashboard(recordHistory = false) {
    const sources: { file: string; css: string }[] = [];
    const result = this.tokenDashboard(recordHistory, sources);
    return {
      ...result,
      impact: result.summary.audit ? buildImpactIndex(sources, result.summary) : null,
    };
  }
  tokenDashboard(recordHistory = false, sources: { file: string; css: string }[] = []) {
    const organizer = this.organizeTokens(sources);
    const summary = summarizeTokens(sources, organizer.plan, organizer.draft, {
      maxOccurrences: 2000,
    });
    const parsed = tokenHistory.safeParse(this.load().tokenHistory ?? []);
    const history = parsed.success ? parsed.data : [];
    let drift: TokenDrift | null = null;
    let baselineError = false;
    if (summary.audit?.baseline) {
      try {
        const file = path.join(this.paths.root, 'token-baseline.json');
        const stat = fs.lstatSync(file, { throwIfNoEntry: false });
        if (stat) {
          if (
            !stat.isFile() ||
            stat.nlink !== 1 ||
            stat.size > 8 * 1024 * 1024 ||
            this.paths.resolve(file) !== file
          )
            throw Error('Invalid token baseline.');
          drift = compareTokenBaselines(
            JSON.parse(fs.readFileSync(file, 'utf8')),
            summary.audit.baseline,
          );
        }
      } catch {
        baselineError = true;
      }
    }
    const current = {
      organizer,
      summary,
      history,
      historyError: !parsed.success,
      drift,
      baselineError,
    };
    if (!recordHistory || !parsed.success) return current;
    const next = recordTokenSnapshot(
      history,
      summary,
      organizer.draft,
      new Date(),
      componentAdoption(componentCatalog(sources)),
    );
    if (next === history) return current;
    try {
      this.change((state) => {
        if (
          !isDeepStrictEqual(
            recoverSavedTokens(organizer.plan, state.tokenDraft ?? []),
            organizer.draft,
          ) ||
          !isDeepStrictEqual(state.tokenHistory ?? [], history)
        )
          throw Error('History changed.');
        state.tokenHistory = next;
      });
      return { ...current, history: next };
    } catch {
      // History storage failures must not block access to the current dashboard.
      return { ...current, historyError: true };
    }
  }

  auditTokenDraft(revision: string) {
    return this.componentSnapshot(revision).audit;
  }
  private componentSnapshot(revision: string) {
    const sources: { file: string; css: string }[] = [];
    const current = this.organizeTokens(sources);
    if (current.revision !== revision) throw new Error('Token plan changed. Reopen Organize.');
    const report = auditTokens(
      sources,
      { ...auditRules(current.plan, current.draft), policy: current.policy ?? undefined },
      {
        maxOccurrences: 2000,
      },
    );
    return {
      sources,
      audit: {
        ...report,
        limited: current.plan.limited,
        skipped: current.plan.skipped,
        snapshot: contentDigest(JSON.stringify([revision, sources])),
      },
    };
  }

  async extractCandidate(input: {
    revision: string;
    snapshot: string;
    group: number;
    indices: number[];
    separate?: boolean;
    second?: { prop: 'variant' | 'tone' | 'size'; labels: string[] };
    variants?: { prop: 'variant' | 'tone' | 'size'; labels: string[] };
    name: string;
    review?: string;
  }) {
    const prepare = () => {
      const { audit, sources } = this.componentSnapshot(input.revision);
      if (audit.snapshot !== input.snapshot) throw Error('Source changed. Reopen Audit.');
      const group = audit.components[input.group];
      if (
        !group ||
        (group.variantIndex !== undefined) !== !!input.variants ||
        (group.secondIndex !== undefined) !== !!input.second
      )
        throw Error('Choose identical static styles and classes.');
      const sites = input.indices.map((i) => group.sites[i]);
      const file = sites[0]?.file;
      if (!file || sites.some((site) => site?.file !== file))
        throw Error('Select at least two matching elements in one file.');
      const before = sources.find((s) => s.file === file)!.css;
      const { content, moduleCode } = extractRepeatedJsx(
        before,
        file,
        input.name,
        sites,
        input.variants && { ...input.variants, index: group.variantIndex! },
        input.second && { ...input.second, index: group.secondIndex! },
        input.separate,
      );
      const changes = [{ file, content, expectedDigest: contentDigest(before) }];
      let create: string | undefined;
      if (moduleCode) {
        const base = path.posix.join(path.posix.dirname(file), input.name);
        const target = base + path.extname(file);
        const absolute = this.paths.resolve(target, false);
        if (absolute !== path.join(this.paths.root, target)) throw Error('Invalid component path.');
        for (const suffix of new Set([
          '',
          '.tsx',
          '.jsx',
          '.js',
          '.ts',
          '.mjs',
          '.mts',
          '.json',
          path.extname(file),
        ])) {
          const candidate = base + suffix;
          const stat = fs.lstatSync(path.join(this.paths.root, candidate), {
            throwIfNoEntry: false,
          });
          if (
            stat &&
            (candidate !== target || !stat.isFile() || stat.nlink !== 1 || stat.size !== 0)
          )
            throw Error('Component file already exists.');
        }
        if (!fs.existsSync(absolute)) create = absolute;
        changes.push({ file: target, content: moduleCode, expectedDigest: contentDigest('') });
      }
      const review = contentDigest(JSON.stringify([audit.snapshot, changes, !!create]));
      if (input.review !== undefined && input.review !== review)
        throw Error('Selection changed. Review again.');
      return { changes, review, create, before };
    };
    const { changes, review, create, before } = prepare();
    if (input.review === undefined) {
      if (create)
        return {
          files: sourcePreview(
            changes.map((change, i) => ({
              file: change.file,
              before: i ? '' : before,
              after: change.content,
            })),
          ),
          review,
        };
      const preview = await this.mutations.previewReplacements(changes);
      if (!preview.success) throw Error(preview.error);
      return { files: preview.files, review };
    }
    // Reserve a missing sibling only inside the mutation queue. History can then
    // restore both texts together, including the initial empty module.
    let reserved: fs.Stats | undefined;
    const result = await this.mutations
      .applyReplacements(
        randomUUID(),
        changes,
        [],
        () => {
          const current = prepare();
          if (create && current.create === create) {
            const fd = fs.openSync(create, 'wx');
            try {
              reserved = fs.fstatSync(fd);
            } finally {
              fs.closeSync(fd);
            }
          }
        },
        'Extract ' + input.name,
      )
      .finally(() => {
        if (!create || !reserved) return;
        const stat = fs.lstatSync(create, { throwIfNoEntry: false });
        if (stat && stat.dev === reserved.dev && stat.ino === reserved.ino && stat.size === 0)
          fs.unlinkSync(create);
      });
    if (!result.success) throw Error(result.error);
    return { applied: true };
  }

  async writebackTokens(input: { revision: string; operation: TokenRefactor; review?: string }) {
    const prepare = () => {
      const sources: { file: string; css: string }[] = [];
      const current = this.organizeTokens(sources);
      if (current.revision !== input.revision || current.proposal)
        throw Error('Token plan changed. Reopen Organize.');
      const op = input.operation;
      const { tokens, policy } = refactorTokens(
        current.plan,
        current.draft,
        current.policy,
        op,
        current.brands,
      );
      const source = current.draft.find((t) => t.id === op.source)!.name;
      const target =
        op.action === 'rename' ? op.name : current.draft.find((t) => t.id === op.target)!.name;
      const planned = planTokenWriteback(
        sources,
        { action: op.action, source, target },
        current.plan,
      );
      const replacements = planned.changes.map(({ file, before, content }) => ({
        file,
        expectedDigest: contentDigest(before),
        content,
      }));
      const review = contentDigest(JSON.stringify([input.revision, op, sources, replacements]));
      if (input.review !== undefined && input.review !== review)
        throw Error('Source changed. Review again.');
      // Validate that the edited draft remains portable after CSS declarations change.
      const edited = new Map(replacements.map((r) => [r.file, r.content]));
      const projected = organizeTokens(
        sources.map((s) => ({ file: s.file, css: edited.get(s.file) ?? s.css })),
        { maxOccurrences: 2000 },
      );
      const draft = restoreProject(
        projected,
        exportProject(current.plan, tokens, policy, current.brands).content,
      );
      return {
        replacements,
        review,
        draft,
        definitions: planned.definitions,
        references: planned.references,
      };
    };
    const { replacements, review, draft, definitions, references } = prepare();
    if (input.review === undefined) {
      const preview = await this.mutations.previewReplacements(replacements);
      if (!preview.success) throw Error(preview.error);
      return { files: preview.files, review, definitions, references };
    }
    const result = await this.mutations.applyReplacements(
      randomUUID(),
      replacements,
      [],
      () => {
        prepare();
      },
      'Refactor CSS tokens',
    );
    if (!result.success) throw Error(result.error);
    return { applied: true, organizer: this.organizeTokens(), draft };
  }

  private referenceSources(revision: string, moduleFiles?: Set<string>) {
    const sources: { file: string; css: string }[] = [];
    const current = this.organizeTokens(sources, moduleFiles);
    if (current.revision !== revision) throw Error('Token plan changed. Reopen Organize.');
    if (current.plan.limited || current.plan.skipped)
      throw Error('Migration requires a complete scan.');
    const variables = auditRules(current.plan, current.draft).tokens.map((t) => t.name);
    return { sources, variables, snapshot: contentDigest(JSON.stringify(sources)) };
  }
  referenceOptions(revision: string) {
    const { sources, variables, snapshot } = this.referenceSources(revision);
    const catalog = componentCatalog(sources);
    const components = catalog.components.flatMap((doc) =>
      /\.[jt]sx$/i.test(doc.file)
        ? publicBindings(doc).map((component) => ({ file: doc.file, component }))
        : [],
    );
    return { variables, snapshot, components };
  }
  async migrateReferences(input: {
    revision: string;
    snapshot: string;
    review?: string;
    selection:
      | { kind: 'variable'; from: string; to: string; jsx: boolean }
      | {
          kind: 'prop';
          file: string;
          component: string;
          from: string;
          to: string;
          variant?: [string, string];
        };
  }) {
    const choice = input.selection;
    const prepare = () => {
      const moduleFiles = choice.kind === 'prop' ? new Set<string>() : undefined;
      const { sources, variables, snapshot } = this.referenceSources(input.revision, moduleFiles);
      if (input.snapshot !== snapshot) throw Error('Source changed. Reopen Migrate.');
      if (choice.kind === 'variable' && !variables.includes(choice.to))
        throw Error('Choose a saved token.');
      const result =
        choice.kind === 'variable'
          ? migrateTokenReferences(sources, { [choice.from]: choice.to }, { jsx: choice.jsx })
          : migrateComponentProps(
              sources,
              {
                file: choice.file,
                component: choice.component,
                ...(choice.to && choice.to !== choice.from
                  ? { props: { [choice.from]: choice.to } }
                  : {}),
                ...(choice.variant
                  ? { variants: { [choice.from]: { [choice.variant[0]]: choice.variant[1] } } }
                  : {}),
              },
              { moduleFiles },
            );
      if (!result.count) throw Error('No eligible references found.');
      const originals = new Map(sources.map((s) => [s.file, s.css]));
      const edits = result.files.map(({ file, css }) => ({
        file,
        content: css,
        expectedDigest: contentDigest(originals.get(file)!),
      }));
      const review = contentDigest(JSON.stringify([input.revision, snapshot, choice, edits]));
      if (input.review !== undefined && input.review !== review)
        throw Error('Selection changed. Review again.');
      return { review, edits, count: result.count };
    };
    const { review, edits, count } = prepare();
    if (input.review === undefined) {
      const preview = await this.mutations.previewReplacements(edits);
      if (!preview.success) throw Error(preview.error);
      return { review, files: preview.files, count };
    }
    const result = await this.mutations.applyReplacements(
      randomUUID(),
      edits,
      [],
      () => {
        prepare();
      },
      choice.kind === 'variable' ? 'Migrate token references' : 'Migrate component props',
    );
    if (!result.success) throw Error(result.error);
    return { applied: true };
  }

  private migrationSnapshot(revision: string, variables?: string[]) {
    const sources: { file: string; css: string }[] = [];
    const current = this.organizeTokens(sources);
    if (current.revision !== revision)
      throw new Error(
        variables ? 'Source changed. Reopen Discover.' : 'Token plan changed. Reopen Organize.',
      );
    const drafted = new Set(current.draft.map((row) => row.name));
    const added = variables?.filter((name) => !drafted.has(name)) ?? [];
    const tokens = [...current.draft, ...variableTokens(current.plan, added)];
    const snapshot = contentDigest(JSON.stringify([revision, sources, variables]));
    return {
      snapshot,
      sources,
      rules: auditRules(current.plan, tokens),
      ...planTokenMigration(sources, current.plan, tokens),
    };
  }

  // Advice is session-only and valid for one exact set of files and draft tokens.
  private migrationAdvice?: {
    snapshot: string;
    choices: { index: number; name: string; reason: string }[];
  };

  reviewMigrationTargets() {
    const revision = this.organizeTokens().revision;
    const { snapshot, sites } = this.migrationSnapshot(revision);
    return {
      revision,
      snapshot,
      sites: sites.flatMap((site, index) => (site.options.length > 1 ? [{ index, ...site }] : [])),
    };
  }

  proposeMigrationTargets(
    revision: string,
    snapshot: string,
    choices: { index: number; name: string; reason: string }[],
  ) {
    const current = this.migrationSnapshot(revision);
    if (current.snapshot !== snapshot)
      throw new Error('Source changed. Review migration targets again.');
    const seen = new Set<number>();
    for (const { index, name } of choices) {
      const site = current.sites[index];
      if (!site || seen.has(index) || site.options.length < 2 || !site.options.includes(name))
        throw new Error('Choose one listed target per ambiguous site.');
      seen.add(index);
    }
    this.migrationAdvice = { snapshot, choices };
    return choices.length;
  }

  scanTokenMigration(revision: string, variables?: string[]) {
    const { snapshot, sites, home, destinations, excluded, targets } = this.migrationSnapshot(
      revision,
      variables,
    );
    const advice = this.migrationAdvice?.snapshot === snapshot ? this.migrationAdvice.choices : [];
    return { snapshot, sites, home, destinations, excluded, targets, advice };
  }

  async migrateDraft(input: {
    revision: string;
    snapshot: string;
    variables?: string[];
    choices: [number, number][];
    destination: string;
    review?: string;
  }) {
    const prepare = () => {
      const current = this.migrationSnapshot(input.revision, input.variables);
      if (current.snapshot !== input.snapshot) throw new Error('Source changed. Reopen Migrate.');
      const { changes, patch } = current.preview(input.choices, input.destination);
      const replacements = changes.map(({ file, before, content }) => ({
        file,
        expectedDigest: contentDigest(before),
        content,
      }));
      const review = contentDigest(JSON.stringify([current.snapshot, replacements]));
      if (input.review !== undefined && input.review !== review)
        throw new Error('Migration changed. Review again.');
      const coverage = () => {
        const updated = new Map(replacements.map((r) => [r.file, r.content]));
        const after = current.sources.map((s) => ({
          file: s.file,
          css: updated.get(s.file) ?? s.css,
        }));
        return compareMigrationCoverage(current.sources, after, current.rules);
      };
      return { replacements, patch, review, coverage };
    };
    const { replacements, patch, review, coverage } = prepare();
    if (input.review === undefined) {
      const preview = await this.mutations.previewReplacements(replacements);
      if (!preview.success) throw new Error(preview.error);
      return { files: preview.files, patch, review, ...coverage() };
    }
    const result = await this.mutations.applyReplacements(
      randomUUID(),
      replacements,
      [],
      () => {
        prepare();
      },
      'Migrate design tokens',
    );
    if (!result.success) throw new Error(result.error);
    return { applied: true };
  }

  organizeTokens(capture?: { file: string; css: string }[], moduleFiles?: Set<string>) {
    const status = { skipped: 0, limited: false };
    const sources = projectCss(this.paths, status, 'discovery', moduleFiles);
    if (capture) for (const source of sources) capture.push(source);
    const result = organizeTokens(capture ?? sources, {
      maxOccurrences: 2000,
    });
    const plan = {
      ...result,
      skipped: status.skipped + result.skipped,
      limited: status.limited || result.limited,
    };
    const state = this.load();
    const draft = recoverSavedTokens(plan, state.tokenDraft ?? []);
    const brands = state.tokenBrands
      ? {
          ...state.tokenBrands,
          others: state.tokenBrands.others.map((brand) => ({
            ...brand,
            tokens: recoverSavedTokens(plan, brand.tokens),
          })),
        }
      : null;
    const proposal = state.tokenProposal ?? null;
    return {
      plan,
      draft,
      versions: state.tokenVersions ?? [],
      workspaceProject: state.designWorkspace?.project ?? null,
      proposal,
      brands,
      policy: state.tokenPolicy ?? null,
      revision: contentDigest(
        JSON.stringify([plan, draft, proposal, state.tokenPolicy ?? null, brands]),
      ),
    };
  }

  versionContracts() {
    const { sources, status, snapshot } = this.componentSources();
    if (!status.limited && !status.skipped) {
      try {
        const api = snapshotContracts(componentCatalog(sources));
        // Bound the API portion of 50 releases inside the shared 32 MiB state.
        if (Buffer.byteLength(JSON.stringify(api)) > 256 * 1024)
          return { snapshot, skipped: 'size' as const };
        return { snapshot, api };
      } catch (error) {
        if (
          !(error instanceof Error) ||
          ![
            'Component compatibility requires a complete scan.',
            'Invalid component API snapshot.',
          ].includes(error.message)
        )
          throw error;
      }
    }
    return { snapshot, skipped: 'incomplete' as const };
  }
  saveTokenVersion(
    revision: string,
    version: string,
    previous: string | null,
    reviewedSources?: string,
  ) {
    return this.change((state) => {
      const current = this.organizeTokens();
      const latest = current.versions.at(-1);
      if (
        current.revision !== revision ||
        current.proposal ||
        (latest?.version ?? null) !== previous
      )
        throw Error('Token plan changed. Reopen Organize.');
      const contracts = this.versionContracts();
      if (reviewedSources && reviewedSources !== contracts.snapshot)
        throw Error('Source changed. Reopen Versions.');
      const snapshot = createVersion(
        current.plan,
        { tokens: current.draft, brands: current.brands, policy: current.policy },
        version,
        latest,
        contracts.api,
      );
      if (contracts.skipped) snapshot.componentApiSkipped = contracts.skipped;
      state.tokenVersions = [...current.versions, snapshot].slice(-50);
      return { versions: state.tokenVersions };
    });
  }

  exportTokenDraft(
    revision: string,
    format:
      | TokenFormat
      | 'site'
      | 'library'
      | 'package'
      | 'react-package'
      | 'vue-package'
      | 'svelte-package'
      | 'public-site',
    components?: string[],
  ) {
    const sources: { file: string; css: string }[] = [];
    const current = this.organizeTokens(
      ['site', 'public-site', 'library', 'react-package', 'vue-package', 'svelte-package'].includes(
        format,
      )
        ? sources
        : undefined,
    );
    if (current.revision !== revision) throw new Error('Token plan changed. Reopen Organize.');
    if (format === 'public-site')
      return {
        files: publicDesignSystemSite(current.plan, current.draft, componentCatalog(sources), {
          brand: current.brands?.active,
        }),
      };
    if (format === 'vue-package' || format === 'svelte-package')
      return prepareFrameworkPackage(
        format === 'vue-package' ? 'vue' : 'svelte',
        current.plan,
        current.draft,
        sources,
        { components },
      );
    if (format === 'react-package')
      return prepareReactPackage(current.plan, current.draft, sources, { components });
    if (format === 'package') return { files: generateTokenPackage(current.plan, current.draft) };
    if (format === 'library') {
      const catalog = componentCatalog(sources);
      catalog.limited ||= current.plan.limited || current.plan.skipped > 0;
      return { files: generateDesignLibrary(current.plan, current.draft, catalog) };
    }
    if (format === 'site')
      return {
        files: [
          designSystemSite(current.plan, current.draft, componentCatalog(sources), {
            brand: current.brands?.active,
          }),
        ],
      };
    if (format === 'audit' && current.policy)
      return {
        files: [
          {
            name: 'token-audit.json',
            content:
              JSON.stringify(
                { ...auditRules(current.plan, current.draft), policy: current.policy },
                null,
                2,
              ) + '\n',
          },
        ],
      };
    return { files: exportTokens(current.plan, current.draft, format) };
  }

  saveTokenDraft(
    revision: string,
    tokens: DraftToken[],
    propose = false,
    policy?: TokenPolicy | null,
    brands?: BrandSet | null,
  ) {
    if (Buffer.byteLength(JSON.stringify(tokens)) > 60000)
      throw new Error('Token draft is too large.');
    return this.change((state) => {
      const current = this.organizeTokens();
      if (current.revision !== revision) throw new Error('Token plan changed. Reopen Organize.');
      const rejecting =
        !propose && current.proposal && JSON.stringify(current.draft) === JSON.stringify(tokens);
      const nextPolicy = policy === undefined ? current.policy : policy;
      const nextBrands = brands === undefined ? current.brands : brands;
      if (
        !rejecting ||
        !isDeepStrictEqual(nextPolicy, current.policy) ||
        !isDeepStrictEqual(nextBrands, current.brands)
      ) {
        if (nextBrands) exportProject(current.plan, tokens, nextPolicy, nextBrands);
        validateTokenDraft(current.plan, tokens);
        if (nextPolicy) {
          if (Buffer.byteLength(JSON.stringify([tokens, nextPolicy])) > 60000)
            throw Error('Token draft is too large.');
          validateTokenPolicy({ ...auditRules(current.plan, tokens), policy: nextPolicy });
        }
      }
      if (propose) {
        if (state.tokenProposal) throw new Error('Review the pending token proposal first.');
        state.tokenProposal = tokens;
      } else {
        state.tokenDraft = tokens;
        if (nextBrands) state.tokenBrands = nextBrands;
        else delete state.tokenBrands;
        if (nextPolicy) state.tokenPolicy = nextPolicy;
        else delete state.tokenPolicy;
        delete state.tokenProposal;
      }
      return {
        revision: contentDigest(
          JSON.stringify([
            current.plan,
            propose ? current.draft : (state.tokenDraft ?? []),
            state.tokenProposal ?? null,
            state.tokenPolicy ?? null,
            propose ? current.brands : (state.tokenBrands ?? null),
          ]),
        ),
      };
    });
  }

  analyzeTokens() {
    const status = { skipped: 0, limited: false };
    const result = analyzeTokens(projectCss(this.paths, status, 'discovery'), {
      maxOccurrences: 2000,
    });
    return {
      ...result,
      skipped: status.skipped + result.skipped,
      limited: status.limited || result.limited,
    };
  }

  discoverTokens() {
    const sources: { file: string; css: string }[] = [];
    const { plan, draft, revision } = this.organizeTokens(sources);
    const state = this.load();
    const { candidates, limited } = triageTokens(sources, {
      maxOccurrences: 2000,
      plan,
      draft,
      choices: state.tokenTriage,
    });
    const items = new Map(candidates.map((item) => [item.key, item]));
    return {
      candidates,
      limited,
      skipped: plan.skipped,
      plan,
      tokens: draft,
      revision,
      proposal: !!state.tokenProposal,
      adviceAt: state.tokenAdviceAt ?? null,
      // Drop suggestions that a source edit or a draft has already settled.
      advice: (state.tokenAdvice ?? []).filter(({ key, action }) => {
        const item = items.get(key);
        return !!item && !item.drafted && item.actions.includes(action);
      }),
    };
  }

  /** Keep manual choices until they match the recommendation again. */
  saveTriage(choices: (TriageChoice & { key: string })[]) {
    const { candidates } = this.discoverTokens();
    const items = this.triageItems(candidates, choices);
    this.change((state) => {
      state.tokenTriage = this.mergeTriage(state.tokenTriage, choices, items);
      const changed = new Set(choices.map(({ key }) => key));
      state.tokenAdvice = state.tokenAdvice?.filter(({ key }) => !changed.has(key));
    });
    return this.discoverTokens();
  }

  private triageItems(candidates: TriagedCandidate[], choices: (TriageChoice & { key: string })[]) {
    const items = new Map(candidates.map((item) => [item.key, item]));
    for (const { key, action } of choices)
      if (!items.get(key)?.actions.includes(action))
        throw new Error('Source changed. Reopen Discover.');
    return items;
  }

  private mergeTriage(
    saved: Record<string, TriageChoice> | undefined,
    choices: (TriageChoice & { key: string })[],
    items: Map<string, TriagedCandidate>,
  ) {
    const next = new Map(Object.entries(saved ?? {}));
    for (const { key, action, name } of choices) {
      if (action === items.get(key)!.recommended && !name) next.delete(key);
      else next.set(key, { action, ...(name ? { name } : {}) });
    }
    return Object.fromEntries(next);
  }

  proposeTriage(revision: string, advice: TriageAdvice[]) {
    const current = this.discoverTokens();
    if (current.revision !== revision)
      throw new Error('Source or draft changed. Call review_token_candidates again.');
    if (new Set(advice.map(({ key }) => key)).size !== advice.length)
      throw new Error('Suggest one action per candidate.');
    const items = new Map(current.candidates.map((item) => [item.key, item]));
    for (const { key, action } of advice) {
      const item = items.get(key);
      if (!item) throw new Error('Unknown candidate: ' + key);
      if (item.drafted) throw new Error('Already in the draft: ' + key);
      if (!item.actions.includes(action))
        throw new Error('Unavailable action for ' + key + '. Use: ' + item.actions.join(', '));
    }
    this.change((state) => {
      state.tokenAdvice = advice;
      state.tokenAdviceAt = Date.now();
    });
    return advice.length;
  }

  resolveAdvice(keys: string[], adopt: boolean) {
    const { advice } = this.discoverTokens();
    const selected = new Set(keys);
    const chosen = advice.filter(({ key }) => selected.has(key));
    if (adopt)
      return this.saveTriage(chosen.map(({ key, action, name }) => ({ key, action, name })));
    this.change((state) => {
      state.tokenAdvice = state.tokenAdvice?.filter(({ key }) => !selected.has(key));
    });
    return this.discoverTokens();
  }

  /** Counts for a waiting editor. Reading them must not scan the project. */
  agentResults() {
    const { tokenAdvice, tokenAdviceAt, tokenProposal } = this.load();
    return {
      advice: tokenAdvice?.length ?? 0,
      adviceAt: tokenAdviceAt ?? null,
      proposal: !!tokenProposal,
    };
  }

  cssDuplicates() {
    const { items, skipped, limited } = scanDuplicates(this.paths);
    return { items, skipped, limited };
  }

  async removeDuplicate(target: string, apply: boolean) {
    const { change } = scanDuplicates(this.paths, target);
    if (!change) throw Error('CSS changed. Scan duplicates again.');
    if (!apply) {
      const preview = await this.mutations.previewReplacements([change]);
      if (!preview.success) throw Error(preview.error);
      return preview.files;
    }
    const result = await this.mutations.applyReplacements(
      randomUUID(),
      [change],
      [],
      undefined,
      'Remove duplicate CSS',
    );
    if (!result.success) throw Error(result.error);
    return [];
  }

  projectOverview() {
    // Only advertise known packages. Never expose scripts, paths or dependency URLs.
    const packages = ['react', 'next', 'vue', 'svelte', 'astro', 'vite', 'tailwindcss', 'sass'];
    let detected: string[] | null = null;
    try {
      const file = this.paths.resolve('package.json');
      const stat = fs.statSync(file);
      if (stat.isFile() && stat.size <= 512 * 1024) {
        const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
        detected = packages.filter((name) =>
          [manifest?.dependencies, manifest?.devDependencies].some(
            (group) => typeof group?.[name] === 'string',
          ),
        );
      }
    } catch {
      // Plain HTML projects may have no package manifest.
    }
    return {
      projectId: this.projectId,
      detectedPackages: detected,
      proposalExtensions: ['js', 'jsx', 'ts', 'tsx', 'css', 'html'],
      inspectionOnly: ['scss'],
    };
  }

  searchComponents(query: string, limit: number) {
    return searchComponents(this.paths, query, limit);
  }
  searchTokens(query: string, limit: number) {
    return searchTokens(this.paths, query, limit);
  }

  commandPaletteCatalog() {
    return commandPaletteCatalog(this.paths);
  }

  designTokens() {
    return scanDesignTokens(this.paths).result;
  }

  async migrateToken(id: string, definition: string, apply: boolean) {
    const changes = [migrationChange(this.paths, id, definition)];
    if (!apply) {
      const preview = await this.mutations.previewReplacements(changes);
      if (!preview.success) throw new Error(preview.error);
      return preview.files;
    }
    const result = await this.mutations.applyReplacements(
      randomUUID(),
      changes,
      [],
      () => {
        // Other files can introduce conflicting definitions while the write is queued.
        migrationChange(this.paths, id, definition);
      },
      'Use existing token',
    );
    if (!result.success) throw new Error(result.error);
    return [];
  }

  async editToken(id: string, value: string, apply: boolean, authorize?: () => void) {
    const changes = [tokenChange(this.paths, id, value)];
    if (!apply) {
      const result = await this.mutations.previewReplacements(changes);
      if (!result.success) throw new Error(result.error);
      return result.files;
    }
    const result = await this.mutations.applyReplacements(
      randomUUID(),
      changes,
      [],
      authorize,
      authorize ? 'MCP · change token' : 'Change token',
    );
    if (!result.success) throw new Error(result.error);
    return [];
  }

  scanInlineStyles() {
    return scanInlineStyles(this.paths);
  }

  submitInlineStyles(
    batchId: string,
    targets: InlineStyleReference[],
    viewport: AnnotationViewport,
  ) {
    const locations = targets.map(({ file, line, column }) => `${file}:${line}:${column}`);
    if (
      !locations.length ||
      locations.length > 100 ||
      new Set(targets.map(({ issue }, index) => JSON.stringify([locations[index], issue]))).size !==
        locations.length ||
      targets.some(({ issue }) => (issue === undefined) !== (targets[0].issue === undefined))
    ) {
      throw new Error('Select 1–100 distinct inline styles per request.');
    }
    const signature = contentDigest(JSON.stringify(targets));
    return this.change((state) => {
      const existing = state.batches.find((batch) => batch.id === batchId);
      if (existing) {
        if (existing.inlineSelection !== signature)
          throw new Error('The selection has changed. Send a new batch.');
        return { batchId };
      }
      const files = new Map<string, NonNullable<ReturnType<typeof readInlineStyleFile>>>();
      let remaining = maxScanBytes;
      const notes = targets.map(({ file, line, column, digest, issue }, index): Annotation => {
        let source = files.get(file);
        if (!source) {
          source = readInlineStyleFile(this.paths, file, remaining);
          if (!source) throw new Error('Select inline styles from fewer source files.');
          files.set(file, source);
          remaining -= source.bytes;
        }
        const style =
          source.digest === digest &&
          source.items.find((item) => item.line === line && item.column === column);
        if (!style)
          throw new Error('An inline style changed after the scan. Rescan before sending.');
        const finding = issue === undefined ? undefined : style.issues[issue];
        if (issue !== undefined && !finding)
          throw new Error('Unknown diagnostic. Rescan before sending.');
        return {
          id: randomUUID(),
          batchId,
          sourceDigest: digest,
          status: 'queued',
          anchor: this.anchor({
            ...viewport,
            x: 0,
            y: 0,
            kind: 'source',
            source: locations[index],
            label: `<${style.element}>`,
          }),
          text: finding
            ? diagnosticRequest(locations[index], finding)
            : `Review the inline style at ${locations[index]}. Move it into a suitable CSS rule where safe, preserving responsive behavior. Keep values that must stay dynamic and explain why. Return proposed changes for review.\n\n${style.preview}`,
        };
      });
      state.annotations.push(...notes);
      state.batches.push({
        id: batchId,
        createdAt: new Date().toISOString(),
        ids: notes.map((note) => note.id),
        inlineSelection: signature,
      });
      return { batchId };
    });
  }

  create(
    text: string,
    anchor: AnnotationAnchor,
    sourceDigest?: string | null,
    draftId: string = randomUUID(),
  ) {
    const note: Annotation = {
      id: draftId,
      text: this.text(text, 4000),
      anchor: this.anchor(anchor),
      status: 'draft',
    };
    // Only the rendered element can identify the revision behind its coordinates.
    if (note.anchor.source && sourceDigest) note.sourceDigest = sourceDigest;
    return this.change((state) => {
      const existing = state.annotations.find((item) => item.id === draftId);
      if (existing) {
        if (existing.text !== note.text)
          throw new Error('This annotation was already saved with different text.');
        return existing;
      }
      state.annotations.push(note);
      return note;
    });
  }

  private draft(state: WorkspaceAnnotations, id: string) {
    const note = state.annotations.find((item) => item.id === id);
    if (!note || note.status !== 'draft')
      throw new Error('Only unsent annotations can be changed.');
    return note;
  }

  edit(id: string, text: string) {
    this.change((state) => {
      this.draft(state, id).text = this.text(text, 4000);
    });
  }

  remove(id: string) {
    this.change((state) => {
      state.annotations.splice(state.annotations.indexOf(this.draft(state, id)), 1);
    });
  }

  submit(ids: string[]) {
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 100 ||
      new Set(ids).size !== ids.length
    ) {
      throw new Error('Select 1–100 distinct annotations per request.');
    }
    return this.change((state) => {
      const notes = ids.map((id) => state.annotations.find((note) => note.id === id));
      const existing = notes[0]?.batchId;
      if (
        existing &&
        notes.every((note) => note?.batchId === existing) &&
        state.batches.find((batch) => batch.id === existing)?.ids.length === ids.length
      )
        return { batchId: existing };
      const batchId = randomUUID();
      for (const id of ids) Object.assign(this.draft(state, id), { status: 'queued', batchId });
      state.batches.push({ id: batchId, createdAt: new Date().toISOString(), ids });
      return { batchId };
    });
  }

  private record(state: WorkspaceAnnotations, id: string) {
    const batch = state.batches.find((record) => record.id === id);
    if (!batch) throw new Error('Annotation batch was not found.');
    return batch;
  }

  private describe(
    state: WorkspaceAnnotations,
    {
      ids,
      sharedBases: _bases,
      approved: _approved,
      inlineSelection: _selection,
      pendingJsx: _pendingJsx,
      cssProgress: _progress,
      ...batch
    }: BatchRecord,
    byId = firstBy(state.annotations, (note) => note.id),
  ): AnnotationBatch {
    return {
      ...batch,
      annotations: ids.map((id) => byId.get(id)!),
    };
  }

  getBatch(id: string) {
    const state = this.load();
    return this.describe(state, this.record(state, id));
  }

  submittedSummaries() {
    const { annotations, batches } = this.load();
    const statuses = new Map(annotations.map((note) => [note.id, note.status]));
    return batches
      .slice(-100)
      .reverse()
      .map(({ id, createdAt, ids }) => ({
        batchId: id,
        createdAt,
        annotationCount: ids.length,
        annotations: ids.map((id) => ({ id, status: statuses.get(id) })),
      }));
  }

  private pendingRecords(state: WorkspaceAnnotations) {
    const open = new Set<string>();
    for (const note of state.annotations) {
      if (note.batchId && (note.status === 'queued' || note.status === 'running'))
        open.add(note.batchId);
    }
    return state.batches.filter((batch) => open.has(batch.id));
  }

  pendingSummaries() {
    return this.pendingRecords(this.load())
      .slice(0, 100)
      .map(({ id, createdAt, ids }) => ({ batchId: id, createdAt, annotationCount: ids.length }));
  }

  pendingBatches() {
    const state = this.load();
    const pending = this.pendingRecords(state);
    if (!pending.length) return [];
    const byId = firstBy(state.annotations, (note) => note.id);
    return pending.map((batch) => this.describe(state, batch, byId));
  }

  begin(id: string) {
    return this.change((state) => {
      const batch = this.describe(state, this.record(state, id));
      for (const note of batch.annotations) if (note.status === 'queued') note.status = 'running';
      return batch;
    });
  }

  readSource(batchId: string, file: string) {
    this.getBatch(batchId);
    return this.source(file);
  }

  readStyles(batchId: string, annotationId: string) {
    const note = this.getBatch(batchId).annotations.find((item) => item.id === annotationId);
    const match = note?.anchor.source?.match(/^(.*?):(\d+):(\d+)(?::[a-f0-9]+)?$/i);
    if (match && /\.(vue|astro|svelte|html)$/i.test(match[1]))
      throw new Error(
        'Scoped CSS lookup supports JSX imports only. Inspect the selected template and its linked styles in the project.',
      );
    if (!match || !note?.sourceDigest)
      throw new Error(
        'Select a submitted annotation with a verified source. Refresh the preview and place a new pin.',
      );
    let styles;
    try {
      styles = this.mutations.inspectStyleSources(match[1], {
        line: Number(match[2]),
        column: Number(match[3]),
        expectedDigest: note.sourceDigest,
      });
    } catch (error) {
      if (!hasErrorCode(error, 'STALE_DIGEST')) throw error;
      throw new SourceError(
        'STALE_DIGEST',
        'Refresh the preview and place a new pin. If this persists, put tenaoshiSourceStamping() before JSX transforms in Vite, restart the dev server and repin. If preprocessing must run first, inspect the original file directly and report needs_review if the target cannot be verified.',
      );
    }
    const rules: {
      file: string;
      selector: string;
      sharedSelector: boolean;
      layers?: string[];
      media: string | null;
      declarations: string[];
    }[] = [];
    let remaining = 16384;
    for (const sheet of styles.stylesheets) {
      if ((sheet.reason && !sheet.tailwindEntry) || !editableStylesheet.test(sheet.file)) continue;
      const selectors = new Set(
        sheet.module
          ? styles.cssModules
              .filter((ref) => ref.file === sheet.file && ref.editable)
              .map((ref) => ref.selector)
          : styles.staticClasses.map((name) => '.' + name),
      );
      if (!selectors.size) continue;
      const root = parseStylesheet(this.source(sheet.file, editableStylesheet).content, sheet.file);
      root.walkRules((rule) => {
        const all = rule.selectors;
        const matched = all.filter((selector) =>
          sheet.module ? matchesLocalModuleClass(selector, selectors) : selectors.has(selector),
        );
        if (!matched.length) return;
        const layers: string[] = [];
        let media: string | null = null;
        // Preserve the authored layer path, including anonymous blocks.
        // Never flatten nested selectors or unsupported conditions to base rules.
        let parent = rule.parent;
        while (parent?.type === 'atrule') {
          if (parent.name.toLowerCase() === 'layer') layers.unshift(parent.params);
          else if (parent.name.toLowerCase() === 'media' && parent.params && media === null)
            media = parent.params;
          else return;
          parent = parent.parent;
        }
        if (parent !== root) return;
        const declarations = rule.nodes.flatMap((node) =>
          node.type === 'decl' ? [node.toString()] : [],
        );
        const entry = {
          file: sheet.file,
          selector: matched.join(', '),
          sharedSelector: matched.length < all.length,
          ...(layers.length && { layers }),
          media,
          declarations,
        };
        remaining -= Buffer.byteLength(JSON.stringify(entry));
        if (remaining < 0) return false;
        rules.push(entry);
      });
      if (remaining < 0) break;
    }
    return {
      viewportWidth: note.anchor.viewportWidth,
      rules,
      truncated: remaining < 0,
      ...(rules.some((rule) => rule.layers) && {
        layerOrderHint:
          'Inspect @layer order statements and stylesheet load order before deciding which declaration wins. The returned rules omit layer order statements.',
      }),
    };
  }

  private source(file: string, allowed = editableFile) {
    const { absolute, relative } = this.relativeSource(file);
    if (!allowed.test(relative) || fs.statSync(absolute).size > maxSourceBytes) {
      throw new Error('Select a supported source file up to 512 KiB.');
    }
    const content = fs.readFileSync(absolute, 'utf8');
    if (Buffer.byteLength(content) > maxSourceBytes)
      throw new Error('Source file exceeds 512 KiB.');
    return { file: relative, content, expectedDigest: contentDigest(content) };
  }

  proposeJsx(batchId: string, annotationId: string, input: JsxProposal) {
    const note = this.getBatch(batchId).annotations.find((n) => n.id === annotationId);
    const target = note?.anchor.source?.match(/^(.*?):(\d+):(\d+)(?::[a-f0-9]+)?$/i);
    if (
      !target ||
      !note?.sourceDigest ||
      target[1] !== input.file ||
      Number(target[2]) !== input.line ||
      Number(target[3]) !== input.column
    )
      throw Error('Select the exact JSX source of a pinned annotation.');
    const base = this.source(input.file, /\.[jt]sx$/i);
    if (note.sourceDigest !== input.expectedDigest || base.expectedDigest !== input.expectedDigest)
      throw new SourceError('STALE_DIGEST', 'Refresh and pin the current element.');
    const content = proposedJsx(base.content, input);
    const files = sourcePreview([{ file: base.file, before: base.content, after: content }]);
    const batch = this.report(
      batchId,
      [{ id: annotationId, status: 'done', message: 'JSX · ' + input.operation }],
      [{ ...base, content, annotationId }],
      annotationId,
    );
    return { batch, files };
  }

  rejectJsx(batchId: string, annotationId: string) {
    if (this.applying.has(batchId)) throw Error('This proposal is already being applied.');
    this.change((state) => {
      const record = this.record(state, batchId);
      const note = this.describe(state, record).annotations.find((n) => n.id === annotationId);
      if (
        !record.pendingJsx?.includes(annotationId) ||
        note?.status !== 'done' ||
        !note.hasProposal
      )
        throw Error('This proposal is no longer pending.');
      record.changes = record.changes?.filter((change) => change.annotationId !== annotationId);
      record.pendingJsx = record.pendingJsx.filter((id) => id !== annotationId);
      note.status = 'needs_review';
      note.hasProposal = false;
      note.message = 'JSX proposal rejected.';
    });
  }

  report(
    batchId: string,
    results: AnnotationResult[],
    changes: AnnotationFileChange[] = [],
    jsxId?: string,
  ) {
    if (
      !Array.isArray(results) ||
      !results.length ||
      results.length > 100 ||
      new Set(results.map((result) => result?.id)).size !== results.length ||
      !Array.isArray(changes) ||
      changes.length > 8
    ) {
      throw new Error('Report distinct results for an existing annotation batch.');
    }
    let bytes = 0;
    const proposed = changes.map((change) => {
      if (
        typeof change?.file !== 'string' ||
        !digestPattern.test(change.expectedDigest) ||
        typeof change.content !== 'string'
      )
        throw new Error('A proposed file needs its original digest and replacement content.');
      const { relative } = this.relativeSource(change.file);
      bytes += Buffer.byteLength(change.content);
      if (!editableFile.test(relative) || bytes > maxSourceBytes)
        throw new Error('Propose supported source files up to 512 KiB in total.');
      if (
        change.annotationId !== undefined &&
        !results.some((result) => result?.id === change.annotationId && result.status === 'done')
      )
        throw new Error('Link independent files to a completed annotation in this report.');
      if (change.expectedDigest === contentDigest(change.content))
        throw new Error('Omit unchanged files from the proposal.');
      return {
        file: relative,
        expectedDigest: change.expectedDigest,
        content: change.content,
        annotationId: change.annotationId,
      };
    });
    if (proposed.length && !results.some((result) => result?.status === 'done')) {
      throw new Error('Link the proposal to at least one completed annotation.');
    }
    const changeKey = (file: AnnotationFileChange) =>
      JSON.stringify([file.file, file.annotationId]);
    if (new Set(proposed.map(changeKey)).size !== proposed.length) {
      throw new Error('A source file may appear only once per approval group.');
    }
    return this.change((state) => {
      const record = this.record(state, batchId);
      const batch = this.describe(state, record);
      const notes = firstBy(batch.annotations, (note) => note.id);
      function pending(id: string) {
        const status = notes.get(id)?.status;
        return status === 'queued' || status === 'running';
      }
      const hasNewResults = results.some((result) => pending(result?.id));
      const files = new Map((record.changes ?? []).map((file) => [changeKey(file), file]));
      for (const change of proposed) {
        const prior = files.get(changeKey(change));
        if (
          (!prior && (!hasNewResults || (change.annotationId && !pending(change.annotationId)))) ||
          (prior &&
            (prior.annotationId !== change.annotationId ||
              prior.expectedDigest !== change.expectedDigest ||
              prior.content !== change.content))
        ) {
          throw new Error(
            'A different proposal already exists. Return one coordinated change per file.',
          );
        }
        files.set(changeKey(change), change);
      }
      const grouped = [...files.values()].filter((file) => file.annotationId);
      if (grouped.length && grouped.length !== files.size)
        throw new Error(
          'Group every file by independent annotation or submit all dependent files together.',
        );
      if (
        files.size > 8 ||
        [...files.values()].reduce((size, file) => size + Buffer.byteLength(file.content), 0) >
          maxSourceBytes
      ) {
        throw new Error('The combined proposal is too large.');
      }
      for (const result of results) {
        const note = notes.get(result?.id);
        if (!note || (result.status !== 'done' && result.status !== 'needs_review')) {
          throw new Error('Report a valid result for an annotation in this batch.');
        }
        const message = this.text(result.message, 4000);
        if (
          (note.status === result.status ||
            (note.status === 'applied' && result.status === 'done')) &&
          note.message === message
        )
          continue;
        if (note.status !== 'queued' && note.status !== 'running')
          throw new Error('This annotation already has a result.');
        Object.assign(note, {
          status: result.status,
          message,
          hasProposal:
            result.status === 'done' &&
            proposed.some((file) => !file.annotationId || file.annotationId === result.id),
        });
      }
      if (grouped.some((file) => !file.annotationId || !notes.get(file.annotationId)?.hasProposal))
        throw new Error('Cannot attach files to a previously completed result.');
      const hasPriorProposal = !!record.changes?.length;
      record.changes = [...files.values()];
      if (jsxId && hasNewResults) (record.pendingJsx ??= []).push(jsxId);
      for (const file of new Set(grouped.map((change) => change.file))) {
        const sameFile = grouped.filter((change) => change.file === file);
        if (sameFile.length < 2) continue;
        const bases = (record.sharedBases ??= []);
        let base = bases.find((item) => item.file === file);
        if (!base) {
          base = { file, content: this.source(file).content };
          bases.push(base);
        }
        sharedReplacement(base.content, sameFile, new Set(), new Set(), hasPriorProposal);
      }
      return this.describe(state, record);
    });
  }

  private proposal(id: string) {
    const state = this.load();
    const record = this.record(state, id);
    const batch = this.describe(state, record);
    if (batch.annotations.some((note) => note.status === 'queued' || note.status === 'running')) {
      throw new Error(
        'Wait for results for all annotations before reviewing their combined changes.',
      );
    }
    if (!batch.changes?.length) throw new Error('This batch has no proposed source changes.');
    const groups = new Map<string, AnnotationFileChange[]>();
    for (const file of batch.changes) {
      const key = file.annotationId ?? id;
      if (
        batch.annotations.some(
          (note) => note.status === 'applied' && (!file.annotationId || note.id === key),
        )
      )
        continue;
      const files = groups.get(key) ?? [];
      files.push(file);
      groups.set(key, files);
    }
    const applied = new Set(
      batch.annotations.filter((note) => note.status === 'applied').map((note) => note.id),
    );
    const changes = batch.changes;
    const parts = new Map<
      string,
      { progress: CssProgress; label: string; render: (ids: Set<string>) => string }
    >();
    const progressByKey = firstBy(record.cssProgress ?? [], (p) => p.key);
    const basesByFile = firstBy(record.sharedBases ?? [], (base) => base.file);
    const reasons = new Map<string, string>();
    for (const [key, items] of new Map(groups)) {
      const change = items[0];
      if (
        items.length !== 1 ||
        !change.file.endsWith('.css') ||
        changes.some((c) => c !== change && c.file === change.file)
      )
        continue;
      const stored = progressByKey.get(key);
      let original = stored?.original;
      if (original === undefined) {
        try {
          original = this.source(change.file).content;
        } catch {
          continue;
        }
      }
      const plan = cssApproval(id, key, original, change);
      if (!plan.parts) {
        if (stored) throw Error('CSS selection changed. Review again.');
        if (plan.reason) reasons.set(key, plan.reason);
        continue;
      }
      const progress: CssProgress = stored ?? {
        key,
        original,
        ids: plan.parts.map((p) => p.id),
        notes: batch.annotations
          .filter((n) => n.hasProposal && (!change.annotationId || n.id === key))
          .map((n) => n.id),
        applied: [],
        rejected: [],
      };
      groups.delete(key);
      const decided = decidedParts(progress);
      for (const part of plan.parts) {
        if (decided.has(part.id)) continue;
        parts.set(part.id, { progress, label: part.label, render: plan.render });
        groups.set(part.id, items);
      }
    }
    function replacements(selected: Set<string>) {
      const files = new Map<string, AnnotationFileChange>();
      for (const [key, items] of groups) {
        if (!selected.has(key)) continue;
        for (const change of items) {
          if (files.has(change.file)) continue;
          const part = parts.get(key);
          if (part) {
            const current = new Set(part.progress.applied);
            const expectedDigest = contentDigest(part.render(current));
            for (const k of selected) if (parts.get(k)?.progress === part.progress) current.add(k);
            files.set(change.file, { ...change, expectedDigest, content: part.render(current) });
            continue;
          }
          const base = basesByFile.get(change.file);
          files.set(
            change.file,
            base
              ? sharedReplacement(
                  base.content,
                  changes.filter((item) => item.file === change.file),
                  applied,
                  selected,
                )
              : change,
          );
        }
      }
      return [...files.values()];
    }
    return {
      groups,
      parts,
      reasons,
      pendingJsx: record.pendingJsx && new Set(record.pendingJsx),
      replacements,
      approvalIds: (keys: ReadonlySet<string>) =>
        batch.annotations
          .filter(
            (note) =>
              note.hasProposal &&
              note.status === 'done' &&
              keys.has(changes[0].annotationId ? note.id : id),
          )
          .map((note) => note.id),
    };
  }

  watchChanges(id: string, file: string) {
    const { groups, replacements, parts } = this.proposal(id);
    return [...groups]
      .filter(([, changes]) => changes.some((change) => change.file === file))
      .slice(0, 12)
      .flatMap(([key]) =>
        replacements(new Set([key]))
          .filter((change) => change.file === file)
          .map((change) => ({ ...change, id: key, label: parts.get(key)?.label })),
      );
  }

  async reviewGroups(id: string): Promise<AnnotationReviewGroup[]> {
    const { groups, replacements, pendingJsx, parts, reasons } = this.proposal(id);
    return Promise.all(
      [...groups.keys()].map(async (key) => {
        const canReject = pendingJsx?.has(key);
        const changes = replacements(new Set([key]));
        const result = await this.mutations.previewReplacements(changes);
        if (!result.success)
          return {
            id: key,
            canReject,
            files: [],
            error:
              changes.map((file) => file.file).join(', ') +
              ' — ' +
              result.error +
              ' Request an updated proposal before applying this group.',
          };
        const group: AnnotationReviewGroup = { id: key, canReject, files: result.files };
        const part = parts.get(key);
        if (part)
          group.cssPart = {
            label: part.label,
            owner: part.progress.key,
            canReject: part.progress.applied.length > 0,
          };
        if (reasons.has(key)) group.together = reasons.get(key);
        const jsx = changes.filter((change) => /\.[jt]sx$/i.test(change.file));
        const css = changes.filter((change) => /\.css$/i.test(change.file));
        if (
          changes.length !== result.files.length ||
          jsx.length > 1 ||
          css.length > 1 ||
          jsx.length + css.length !== changes.length
        ) {
          group.previewReason = 'files';
        } else {
          const markup =
            jsx[0] &&
            annotationJsx(this.source(jsx[0].file), jsx[0], this.paths.sourceFile(jsx[0].file));
          const style = css[0] && annotationCss(this.source(css[0].file), css[0]);
          if (jsx.length && !markup) group.previewReason = 'jsx';
          else if (css.length && !style) group.previewReason = 'css';
          else {
            if (markup) group.jsx = markup;
            if (style) group.css = style;
          }
        }
        return group;
      }),
    );
  }

  async review(id: string) {
    const groups = await this.reviewGroups(id);
    const failed = groups.find((group) => group.error);
    if (failed) throw new Error(failed.error);
    return groups.flatMap((group) => group.files);
  }

  rejectCss(id: string, key: string) {
    if (this.applying.has(id)) throw Error('This proposal is already being applied.');
    this.change((state) => {
      const progress = this.record(state, id).cssProgress?.find((p) => p.ids.includes(key));
      if (
        !progress?.applied.length ||
        progress.applied.includes(key) ||
        progress.rejected.includes(key)
      )
        throw Error('CSS selection changed. Review again.');
      progress.rejected.push(key);
      syncCss(state, progress);
    });
  }

  async apply(id: string, selected?: string[]) {
    if (this.applying.has(id)) throw new Error('This proposal is already being applied.');
    const { groups, replacements, approvalIds, parts } = this.proposal(id);
    if (!groups.size) return;
    if (
      !selected &&
      new Set([...groups.keys()].map((k) => parts.get(k)?.progress.key ?? k)).size > 1
    )
      throw new Error('Select the independent changes to apply.');
    const keys = selected ?? [...groups.keys()];
    const selectedKeys = new Set(keys);
    if (!keys.length || selectedKeys.size !== keys.length || keys.some((key) => !groups.has(key)))
      throw new Error('Selection changed. Review the remaining groups again.');
    const proposal = replacements(selectedKeys);
    const ids = approvalIds(selectedKeys);
    const selectedParts = keys.filter((key) => parts.has(key));
    const progressList = new Set(selectedParts.map((k) => parts.get(k)!.progress));
    this.applying.add(id);
    try {
      const alreadyApproved = this.change((state) => {
        const batch = this.record(state, id);
        for (const progress of progressList) {
          const entries = (batch.cssProgress ??= []);
          if (!entries.some((p) => p.key === progress.key)) entries.push(progress);
        }
        const approved = batch.approved;
        batch.approved = keys;
        if (approved === true) return true;
        if (!Array.isArray(approved) || approved.length !== keys.length) return false;
        const previous = new Set(approved);
        return keys.every((key) => previous.has(key));
      });
      const alreadyWritten =
        alreadyApproved &&
        proposal.every(
          (file) => this.readSource(id, file.file).expectedDigest === contentDigest(file.content),
        );
      if (!alreadyWritten) {
        // Re-approving after Undo is a new write, not a replay of the cached result.
        const transaction = 'annotation:' + id + ':' + randomUUID();
        const result = await this.mutations.applyReplacements(transaction, proposal, [
          ...ids,
          ...selectedParts,
        ]);
        if (!result.success) throw new Error(result.error);
      }
      this.change((state) => {
        // After Undo the proposal must remain available to Redo.
        const batch = this.record(state, id);
        for (const progress of batch.cssProgress ?? []) {
          const added = selectedParts.filter((k) => progress.ids.includes(k));
          if (!added.length) continue;
          progress.applied.push(...added);
          syncCss(state, progress);
        }
        const appliedIds = new Set(ids);
        batch.pendingJsx = batch.pendingJsx?.filter((key) => !appliedIds.has(key));
        for (const note of state.annotations) {
          if (appliedIds.has(note.id)) note.status = 'applied';
        }
      });
    } finally {
      this.applying.delete(id);
    }
  }
}
