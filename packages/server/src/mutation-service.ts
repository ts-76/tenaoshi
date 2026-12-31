// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { componentRemaps } from './template-mutations.js';
import {
  existingMotion,
  tailwindEntry,
  motionPresets,
  writeTailwindMotion,
} from './tailwind-motion.js';
import { templateWriters } from './template-mutations.js';
import { usesDynamicClass, verifyExternalWidthRule } from './dynamic-color.js';
import { astroSlotPage, singleAstroSlot } from '@tenaoshi/adapter-astro';
import {
  componentFile,
  inspectComponentRule,
  transformComponentRules,
  type ComponentRule,
} from './component-style-rules.js';
import { inspectMotion, writeMotion } from './css-motion.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  activeVariants,
  editCvaTarget,
  inspectCvaTargets,
  resolveExternalCva,
  forwardsClassName,
  inspectUsage,
  cssModuleSources,
  listWorkspaceObjects,
  stylexPropertyValues,
  stylexSources,
  updateClassString,
  type JSXMutation,
} from '@tenaoshi/ast-writer';
import {
  adapterWriteRefusal,
  blockedSource,
  detectProjectAdapters,
  selectSourceAdapter,
  type JsxFramework,
  motionUtility,
  generatedStylesheetReason,
  isGeneratedStylesheet,
  camelToKebab,
  kebabToCamel,
  lengthToPx,
  errorReply,
  hasErrorCode,
  loadTailwindTheme,
  MAX_STAGED_FILES,
  MAX_STAGED_OPERATIONS,
  SourceError,
  type AnnotationFileChange,
  type ComponentEditScopes,
  type CvaImportResolution,
  type ErrorReply,
  type HistoryReceipt,
  type SourceErrorCode,
  type SourcePreviewResult,
  type StagedConflict,
  type StylesheetCandidate,
  type StyleSources,
  type TailwindTheme,
} from '@tenaoshi/core';
import { parse } from '@babel/parser';
import type { HistoryStore } from './history-manager.js';
import { importImage, validateImage, scanImages } from './image-assets.js';
import { cvaSourceLoader, remapCvaSource } from './cva-sources.js';
import { nextPageStylesheet } from './next-page-styles.js';
import { resolveRelativeModule } from './relative-module.js';
import { ProjectPaths } from './project-paths.js';
import { sourcePreview } from './source-preview.js';
import { gitCheckout, matchStagedTarget } from './staged-source.js';
import {
  sourceCapabilities,
  sourceWriterFor,
  type SourceWriter,
  type SourceWriterOptions,
} from './source-writer.js';
import {
  editableStylesheet,
  inspectCssRule,
  isTailwindEntry,
  listCssModuleRules,
  listModuleCompoundSelectors,
  parseStylesheet,
  stylesheetInsertionOffsets,
  stylesheetClassNames,
  transformCssRules,
  workspaceClassDeclarations,
  type CssRuleTarget,
} from './css-rule-mutations.js';

const keyedRowFile = /\.(?:vue|svelte|astro|[jt]sx)$/i;

export function contentDigest(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Windows refuses to replace a file that another process (the dev server's watcher, antivirus)
 * has open for a moment. Retry briefly, as graceful-fs does, instead of failing the edit.
 */
function retryBusy(rename: typeof fs.renameSync): typeof fs.renameSync {
  return (from, to) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return rename(from, to);
      } catch (error: any) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code) || attempt >= 40) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
    }
  };
}

export interface MutationOperation extends Pick<
  JSXMutation,
  'breakpoint' | 'pseudoState' | 'authoringRepresentation'
> {
  operationId: string;
  filePath: string;
  expectedDigest: string;
  line: number;
  column: number;
  hash?: string;
  historyLabel?: string;
  change: JSXMutation['change'] & { astroLayoutDigest?: string; childDigest?: string };
}

// Allow literal classes and plain stylesheet insertion. Positioned layers
// can restyle the parent, and module or variant edits use React bindings.
function supportsSolidEdit(op: MutationOperation) {
  const { change } = op;
  const representation = op.authoringRepresentation ?? change.authoringRepresentation;
  if (change.cvaTarget || change.variant || representation === 'inline') return false;
  if (change.type === 'text' || change.type === 'append-class' || change.type === 'multi-class')
    return true;
  if (change.type === 'class') return !!change.property;
  if (change.type === 'style') return representation === 'tailwind';
  if (
    change.detached ||
    change.x !== undefined ||
    change.y !== undefined ||
    change.parentX !== undefined ||
    change.parentY !== undefined ||
    change.flow?.position ||
    change.flow?.translate
  )
    return false;
  if (['delete', 'reorder-sibling', 'reparent'].includes(change.type)) return true;
  return (
    change.type === 'insert' &&
    (change.elementType === 'text' || change.elementType === 'frame') &&
    change.styleTarget?.kind === 'stylesheet' &&
    !moduleStylesheet.test(change.styleTarget.file)
  );
}

export interface MutationResult {
  transactionId: string;
  success: boolean;
  changedFiles: { path: string; newDigest: string; revisionId: string }[];
  operationResults: { operationId: string; ok: boolean; error?: string }[];
  selectionRemaps: {
    oldSourceId: string;
    oldHash: string;
    newHash: string;
    newDigest: string;
    newCoordinates: { line: number; column: number };
  }[];
  error?: string;
  code?: SourceErrorCode;
  deletedSourceIds?: string[];
  historyReceipt?: HistoryReceipt;
}

const PREVIEW_SOURCE_BYTES = 512 * 1024;
const DECLARATION_BYTES = 32 * 1024;
const previewChangeTypes = new Set<string>([
  'style',
  'layout',
  'position',
  'text',
  'remove-style',
  'append-class',
  'motion-definition',
  'motion-class',
  'append-module-class',
  'css-rule',
  'stylex',
]);

function validatePreviewOperations(operations: MutationOperation[]) {
  if (!operations.length || operations.length > MAX_STAGED_OPERATIONS) {
    throw new SourceError('PREVIEW_LIMIT', `Review 1–${MAX_STAGED_OPERATIONS} edits at a time.`);
  }
  if (operations.some((op) => !previewChangeTypes.has(op.change?.type))) {
    throw new Error('UNSUPPORTED_OPERATION: Review supports style and text edits.');
  }
}

const inlineStyleDisabled = () => {
  throw new Error(
    'INLINE_STYLE_DISABLED: Tenaoshi does not write style attributes. Edit a class or CSS rule instead.',
  );
};
const moduleStylesheet = /\.module\.(?:css|scss)$/i;

function kebab(name: string) {
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-z\d])([A-Z])/g, '$1-$2')
    .replace(/[^a-z\d]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

function suggestClass(tag: string, component: string, used: Set<string>, alternatives = 0) {
  const local = kebab(tag) || 'layer';
  const base = [kebab(component), local].filter(Boolean).join('-').slice(0, 100).replace(/-+$/, '');
  const key = local.replace(/-([a-z\d])/g, (_, part: string) => part.toUpperCase()).slice(0, 100);
  const available = (stem: string, separator: string) => {
    const names: string[] = [];
    for (let i = 1; names.length <= alternatives; i++) {
      const name = i === 1 ? stem : stem + separator + i;
      if (!used.has(name)) names.push(name);
    }
    return names;
  };
  const [className, ...classAlternatives] = available(base, '-');
  const [moduleKey, ...moduleAlternatives] = available(key, '');
  return { className, moduleKey, ...(alternatives && { classAlternatives, moduleAlternatives }) };
}

function cssModuleSelector(local: string): string {
  if (local === '-') return '.\\-';
  return (
    '.' +
    local.replace(
      /^(-?)([0-9])|[^\w\u0080-\u{10ffff}-]/gu,
      (char, hyphen, digit) =>
        (hyphen ?? '') + '\\' + (digit ?? char).codePointAt(0)!.toString(16) + ' ',
    )
  );
}

interface BufferState {
  file: string;
  before: string;
  after: string;
  mode: number;
  temporary?: string;
}

export interface StagedSource {
  checkout: string | null;
  sources: Map<string, BufferState>;
}

export interface ReviewedStagedSource {
  checkout: string | null;
  operations: MutationOperation[];
  output: Map<string, string>;
  guided?: boolean;
}

/** Apply edits in memory before any file write. */
export class MutationService {
  private queue: Promise<unknown> = Promise.resolve();
  private uploads = new Map<string, { name: string; data: Buffer }>();
  stageImage(name: string, data: Buffer) {
    validateImage(name, data);
    if (this.uploads.size >= 4) throw Error('Too many pending images. Try again in a minute.');
    const key = 'upload:' + randomUUID();
    this.uploads.set(key, { name, data });
    setTimeout(() => this.uploads.delete(key), 60000).unref();
    return key;
  }
  private completed = new Map<string, { requestKey: string; result: MutationResult }>();
  readonly projectRoot: string;
  private paths: ProjectPaths;
  restoreApprovals?: (ids: string[], applied: boolean) => void;

  constructor(
    projectRoot: string,
    private readonly options: {
      jsxFramework?: JsxFramework;
      rename?: typeof fs.renameSync;
      onPersist?: (
        diffs: { file: string; before: string; after: string }[],
        operations: MutationOperation[],
        annotationIds?: readonly string[],
        guided?: boolean,
      ) => HistoryReceipt | void;
      /** Tailwind theme for class edits; defaults to the project's own theme. */
      theme?: () => TailwindTheme;
    } = {},
  ) {
    this.paths = new ProjectPaths(projectRoot);
    this.projectRoot = this.paths.root;
  }

  execute(
    transactionId: string,
    operations: MutationOperation[],
    reviewed?: ReviewedStagedSource | null,
  ): Promise<MutationResult> {
    const run = this.queue.then(() => this.apply(transactionId, operations, undefined, reviewed));
    this.queue = run.catch(() => undefined);
    return run;
  }

  beginStaged(): StagedSource {
    return { checkout: gitCheckout(this.projectRoot), sources: new Map() };
  }

  captureStaged(
    draft: StagedSource,
    files: Pick<MutationOperation, 'filePath' | 'expectedDigest'>[],
  ) {
    if (gitCheckout(this.projectRoot) !== draft.checkout) return;
    let bytes = [...draft.sources.values()].reduce(
      (total, source) => total + Buffer.byteLength(source.before),
      0,
    );
    for (const { filePath, expectedDigest } of files) {
      if (draft.sources.has(filePath) || draft.sources.size >= MAX_STAGED_FILES) continue;
      try {
        const file = this.resolveFile(filePath);
        const stat = fs.statSync(file);
        if (bytes + stat.size > PREVIEW_SOURCE_BYTES) continue;
        const before = fs.readFileSync(file, 'utf8');
        const size = Buffer.byteLength(before);
        if (bytes + size > PREVIEW_SOURCE_BYTES || contentDigest(before) !== expectedDigest)
          continue;
        draft.sources.set(filePath, { file, before, after: before, mode: stat.mode });
        bytes += size;
      } catch {
        // Review reports the missing baseline. No unchecked edit is saved.
      }
    }
  }

  reviewStaged(
    draft: StagedSource,
    operations: MutationOperation[],
    { inspectFile, strict = false }: { inspectFile?: string; strict?: boolean } = {},
  ): {
    result: SourcePreviewResult;
    reviewed?: ReviewedStagedSource;
    inspected?: BufferState & { remaps: MutationResult['selectionRemaps'] };
  } {
    try {
      validatePreviewOperations(operations);
      const baseline = this.prepare(
        operations,
        undefined,
        true,
        undefined,
        draft.sources,
        inspectFile,
      );
      function inspected(prepared: typeof baseline) {
        const buffer = inspectFile && prepared.buffers.get(inspectFile);
        return buffer ? { ...buffer, remaps: prepared.selectionRemaps } : undefined;
      }
      const checkout = gitCheckout(this.projectRoot);
      const latestByFile = new Map<string, { before: string; digest: string }>();
      const missing = new Set<string>();
      const proposed: MutationOperation[] = [];
      const external: { file: string; before: string; after: string }[] = [];
      const relative = (file: string) =>
        path.relative(this.projectRoot, file).replaceAll(path.sep, '/');
      let reason: StagedConflict['reason'] = checkout !== draft.checkout ? 'branch' : undefined;
      let conflictFile: string | undefined;
      let bytes = 0;
      const block = (kind: StagedConflict['reason'], file: string) => {
        if (!reason) {
          reason = kind;
          conflictFile = relative(file);
        }
      };
      for (const op of operations) {
        const source = draft.sources.get(op.filePath)!;
        if (missing.has(source.file)) continue;
        let latest = latestByFile.get(source.file);
        if (!latest) {
          try {
            if (this.resolveFile(op.filePath) !== source.file) {
              block('unmatched', source.file);
              continue;
            }
          } catch {
            missing.add(source.file);
            external.push({ file: relative(source.file), before: source.before, after: '' });
            block('missing', source.file);
            continue;
          }
          if (bytes + fs.statSync(source.file).size > PREVIEW_SOURCE_BYTES)
            throw new SourceError(
              'PREVIEW_LIMIT',
              'Review fewer or smaller source files at a time.',
            );
          const before = fs.readFileSync(source.file, 'utf8');
          bytes += Buffer.byteLength(before);
          if (bytes > PREVIEW_SOURCE_BYTES)
            throw new SourceError(
              'PREVIEW_LIMIT',
              'Review fewer or smaller source files at a time.',
            );
          latest = { before, digest: contentDigest(before) };
          latestByFile.set(source.file, latest);
          if (before !== source.before)
            external.push({ file: relative(source.file), before: source.before, after: before });
        } else if (this.resolveFile(op.filePath) !== source.file) {
          block('unmatched', source.file);
          continue;
        }
        if (latest.digest === op.expectedDigest) proposed.push(op);
        else if (op.change.cvaTarget) block('dependency', source.file);
        else if (
          strict ||
          op.change.row ||
          op.change.renderedText !== undefined ||
          op.change.childDigest ||
          op.change.astroLayoutDigest ||
          op.change.value?.astroSlot ||
          op.change.value?.componentStyle
        )
          block('overlap', source.file);
        else if (!reason) {
          const match = matchStagedTarget(source.file, source.before, latest.before, op);
          if (typeof match === 'string') block(match, source.file);
          else proposed.push({ ...op, ...match, expectedDigest: latest.digest });
        }
      }
      for (const op of operations) {
        for (const dependency of op.change.cvaTarget?.dependencies ?? []) {
          const original = draft.sources.get(dependency.filePath)!;
          try {
            if (this.resolveFile(dependency.filePath) !== original.file) {
              block('unmatched', original.file);
              continue;
            }
            if (fs.statSync(original.file).size > PREVIEW_SOURCE_BYTES)
              throw new Error('The cva source exceeds the review limit.');
            const before = fs.readFileSync(original.file, 'utf8');
            if (contentDigest(before) !== dependency.expectedDigest) {
              block('dependency', original.file);
              if (!external.some(({ file }) => file === relative(original.file)))
                external.push({
                  file: relative(original.file),
                  before: original.before,
                  after: before,
                });
            }
          } catch {
            block('missing', original.file);
          }
        }
        for (const entry of op.change.cvaTarget?.imports ?? []) {
          if (!this.cvaImportMatches(entry)) block('dependency', entry.from);
        }
      }
      const diff = (buffers: Map<string, BufferState>) =>
        sourcePreview(
          [...buffers.values()].map((buffer) => ({ ...buffer, file: relative(buffer.file) })),
          { impact: buffers.size === 1 },
        );
      let conflict: StagedConflict | undefined;
      if (reason || external.length) {
        conflict = { reason, file: conflictFile, draft: diff(baseline.buffers), external: [] };
        try {
          conflict.external = sourcePreview(external);
        } catch (error) {
          // Never grant approval when the external diff could not be shown.
          if (!reason || !hasErrorCode(error, 'PREVIEW_LIMIT')) throw error;
          conflict.externalOmitted = true;
        }
      }
      if (reason)
        return {
          result: { success: true, files: [], conflict },
          inspected: inspected(baseline),
        };
      const prepared = this.prepare(proposed, undefined, true, undefined, undefined, inspectFile);
      const { buffers } = prepared;
      const reviewed = {
        checkout,
        operations: proposed,
        output: new Map([...buffers].map(([file, { after }]) => [file, after])),
      };
      return {
        result: {
          success: true,
          files: diff(buffers),
          conflict,
          revisions: [...new Set(operations.map(({ filePath }) => filePath))].map((file) => ({
            file,
            digest: contentDigest(buffers.get(this.resolveFile(file))!.after),
          })),
        },
        reviewed,
        inspected: inspected(prepared),
      };
    } catch (error) {
      return {
        result: { success: false, ...errorReply(error) },
      };
    }
  }

  preview(operations: MutationOperation[]): Promise<SourcePreviewResult> {
    const run = this.queue.then((): SourcePreviewResult => {
      try {
        validatePreviewOperations(operations);
        const { buffers } = this.prepare(operations, undefined, true);
        return {
          success: true,
          files: sourcePreview(
            [...buffers.values()].map((buffer) => ({
              ...buffer,
              file: path.relative(this.projectRoot, buffer.file).replace(/\\/g, '/'),
            })),
            { impact: buffers.size === 1 },
          ),
        };
      } catch (error) {
        return { success: false, ...errorReply(error) };
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private assertAuthoredStylesheet(file: string) {
    if (isGeneratedStylesheet(path.relative(this.projectRoot, file)))
      throw new Error(generatedStylesheetReason);
  }

  private assertWritableStylesheet(file: string) {
    this.assertAuthoredStylesheet(file);
    if (process.platform !== 'win32' && !(fs.statSync(file).mode & 0o222)) {
      throw new Error('INVALID_TARGET: The stylesheet is read-only.');
    }
    fs.accessSync(file, fs.constants.W_OK);
  }

  private dedicatedClassNames(
    globalNames: string[],
    moduleKeys: { name: string; file: string }[] = [],
  ): string[] {
    const composed = new Map<string, Set<string>>();
    const global = new Set(globalNames);
    const names = [...globalNames, ...moduleKeys.map((key) => key.name)];
    const counts = new Map(
      names.filter((name) => /^[a-z_][\w-]*$/i.test(name)).map((name) => [name, 0]),
    );
    if (!counts.size) return [];
    // A file with none of the candidate strings cannot contain a matching
    // token. Bound the prefilter so larger candidate sets use one token scan.
    const candidates = counts.size <= 8 ? [...counts.keys()] : undefined;
    const pending = [this.projectRoot];
    let budget = 16 * 1024 * 1024;
    try {
      while (pending.length && counts.size) {
        const directory = pending.pop()!;
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
          const file = path.join(directory, entry.name);
          if (
            entry.name.startsWith('.') ||
            entry.name === 'node_modules' ||
            isGeneratedStylesheet(path.relative(this.projectRoot, file) + '/source.css')
          )
            continue;
          if (entry.isSymbolicLink()) return [];
          if (entry.isDirectory()) pending.push(file);
          else if (entry.isFile() && moduleStylesheet.test(entry.name)) {
            budget -= fs.statSync(file).size;
            if (budget < 0) return [];
            parseStylesheet(fs.readFileSync(file, 'utf8'), file).walkDecls(
              'composes',
              (declaration) => {
                const [names, from] = declaration.value.trim().split(/\s+from\s+/);
                if (!/^[\w-]+(?:\s+[\w-]+)*$/.test(names)) return;
                const classNames = names.split(/\s+/);
                if (from === 'global') {
                  for (const name of classNames) if (global.has(name)) counts.delete(name);
                  return;
                }
                const relative = from?.match(/^(["'])(\.\.?\/.*?)\1$/)?.[2];
                if (from && !relative) return;
                const target = relative ? path.resolve(directory, relative) : file;
                const keys = composed.get(target) ?? new Set<string>();
                for (const name of classNames) keys.add(name);
                composed.set(target, keys);
              },
            );
          } else if (
            entry.isFile() &&
            /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html|mdx)$/i.test(entry.name)
          ) {
            budget -= fs.statSync(file).size;
            if (budget < 0) return [];
            // A token outside a class attribute is enough to make ownership uncertain.
            const source = fs.readFileSync(file, 'utf8');
            if (candidates && !candidates.some((name) => source.includes(name))) continue;
            for (const token of source.matchAll(/[\w-]+/g)) {
              const count = counts.get(token[0]);
              if (count === 0) counts.set(token[0], 1);
              else if (count === 1) counts.delete(token[0]);
            }
          }
        }
      }
    } catch {
      return [];
    }
    const shared = new Set(
      moduleKeys.filter(({ name, file }) => composed.get(file)?.has(name)).map(({ name }) => name),
    );
    return [...counts]
      .filter(([name, count]) => count === 1 && !shared.has(name))
      .map(([name]) => name);
  }

  private stylesheetCandidates(
    file: string,
    imports: ReturnType<SourceWriter['inspectClasses']>['imports'],
    used: Set<string>,
  ) {
    return imports.flatMap(({ importPath, binding }): StylesheetCandidate[] => {
      if (!/^\.\.?\//.test(importPath) || !/\.(?:css|scss|sass)$/i.test(importPath)) return [];
      const resolved = path.resolve(path.dirname(file), importPath);
      const candidate: StylesheetCandidate = {
        file: path.relative(this.projectRoot, resolved).split(path.sep).join('/'),
        module: moduleStylesheet.test(importPath),
        ...(binding && { binding }),
      };
      if (isGeneratedStylesheet(candidate.file))
        return [{ ...candidate, reason: generatedStylesheetReason }];
      if (/\.sass$/i.test(resolved)) {
        candidate.reason = 'Indented .sass syntax is read-only.';
        return [candidate];
      }
      try {
        const canonical = this.resolveFile(resolved);
        if (
          !editableStylesheet.test(canonical) ||
          fs.statSync(canonical).size > PREVIEW_SOURCE_BYTES
        ) {
          throw new Error('The stylesheet type or size is unsupported.');
        }
        candidate.file = path.relative(this.projectRoot, canonical).split(path.sep).join('/');
        this.assertAuthoredStylesheet(canonical);
        const contents = fs.readFileSync(canonical, 'utf8');
        const root = parseStylesheet(contents, canonical);
        candidate.digest = contentDigest(contents);
        for (const name of stylesheetClassNames(root, canonical)) used.add(name);
        if (isTailwindEntry(root)) {
          candidate.tailwindEntry = true;
          candidate.reason = 'Tailwind entry stylesheets cannot take a new rule.';
        } else if (candidate.module && !binding)
          candidate.reason = 'The CSS Module requires an import binding.';
        else this.assertWritableStylesheet(canonical);
      } catch (error) {
        candidate.reason = error instanceof Error ? error.message : String(error);
      }
      return [candidate];
    });
  }

  private replacementOperations(changes: AnnotationFileChange[]) {
    if (
      !changes.length ||
      changes.length > MAX_STAGED_FILES ||
      changes.reduce((size, change) => size + Buffer.byteLength(change.content), 0) >
        PREVIEW_SOURCE_BYTES
    ) {
      throw new SourceError('PREVIEW_LIMIT', 'Review fewer or smaller source files.');
    }
    const files = new Set<string>();
    return changes.map((change, index): MutationOperation => {
      const filePath = this.resolveFile(change.file);
      if (files.has(filePath))
        throw new Error('INVALID_OPERATION: A source file may appear only once.');
      files.add(filePath);
      return {
        operationId: String(index + 1),
        filePath,
        expectedDigest: change.expectedDigest,
        line: 1,
        column: 1,
        change: { type: 'replace-source' },
      };
    });
  }

  previewReplacements(changes: AnnotationFileChange[]): Promise<SourcePreviewResult> {
    const run = this.queue.then((): SourcePreviewResult => {
      try {
        const { buffers } = this.prepare(
          this.replacementOperations(changes),
          changes.map((change) => change.content),
          true,
        );
        return {
          success: true,
          files: sourcePreview(
            [...buffers.values()].map((buffer) => ({
              ...buffer,
              file: path.relative(this.projectRoot, buffer.file).replace(/\\/g, '/'),
            })),
            { impact: buffers.size === 1 },
          ),
        };
      } catch (error) {
        return { success: false, ...errorReply(error) };
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  applyReplacements(
    transactionId: string,
    changes: AnnotationFileChange[],
    annotationIds: readonly string[],
    authorize?: () => void,
    historyLabel?: string,
  ) {
    const run = this.queue.then(() => {
      authorize?.();
      return this.apply(
        transactionId,
        this.replacementOperations(changes).map((op) => ({ ...op, historyLabel })),
        {
          contents: changes.map((change) => change.content),
          annotationIds,
          requestKey: contentDigest(JSON.stringify(changes)),
        },
      );
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private inspectSource<T extends object>(
    relativeFile: string,
    fileType: RegExp,
    read: (code: string, digest: string, file: string) => T,
  ) {
    const file = this.paths.sourceFile(relativeFile);
    if (!fileType.test(file))
      throw new Error('UNSUPPORTED_OPERATION: Select a source file of the supported type.');
    if (fs.statSync(file).size > PREVIEW_SOURCE_BYTES)
      throw new SourceError('PREVIEW_LIMIT', 'The source file is too large to inspect.');
    const code = fs.readFileSync(file, 'utf8');
    if (Buffer.byteLength(code) > PREVIEW_SOURCE_BYTES)
      throw new SourceError('PREVIEW_LIMIT', 'The source file is too large to inspect.');
    const digest = contentDigest(code);
    const result = read(code, digest, file);
    const hasDeclarations = 'declarations' in result;
    if (
      Buffer.byteLength(JSON.stringify(hasDeclarations ? result.declarations : result)) >
      DECLARATION_BYTES
    ) {
      throw new SourceError(
        'PREVIEW_LIMIT',
        `The ${hasDeclarations ? 'declarations are' : 'style source is'} too large to inspect.`,
      );
    }
    return { file, digest, ...result };
  }

  inspectSourceExcerpt(file: string, line: number) {
    return this.inspectSource(file, /\.(?:[jt]sx?|vue|svelte|astro|html|s?css)$/i, (code) => {
      const lines = code.split(/\r?\n/);
      if (!Number.isInteger(line) || line < 1 || line > lines.length)
        throw new Error('The source line is no longer available. Recheck the selection.');
      const first = Math.max(1, line - 5);
      return {
        line,
        first,
        lines: lines.slice(first - 1, line + 5).map((text) => text.slice(0, 1500)),
      };
    });
  }

  workspaceObjects(code: string, file: string) {
    const sourceDir = path.dirname(fs.realpathSync(file));
    const parsed = new Map<string, ReturnType<typeof parseStylesheet> | undefined>();
    const read = (candidate: string) => {
      if (!parsed.has(candidate)) {
        parsed.set(candidate, undefined);
        try {
          const canonical = this.resolveFile(candidate);
          this.assertAuthoredStylesheet(canonical);
          if (
            editableStylesheet.test(canonical) &&
            fs.statSync(canonical).size <= PREVIEW_SOURCE_BYTES
          ) {
            parsed.set(candidate, parseStylesheet(fs.readFileSync(canonical, 'utf8'), canonical));
          }
        } catch {
          /* Unavailable or unparseable styles have no source-only preview. */
        }
      }
      return parsed.get(candidate);
    };
    function* globalSheets(dir: string): Iterable<string> {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const candidate = path.join(dir, entry.name);
        if (
          entry.isDirectory() &&
          !entry.name.startsWith('.') &&
          entry.name !== 'node_modules' &&
          !isGeneratedStylesheet(candidate + '/style.css')
        )
          yield* globalSheets(candidate);
        else if (
          entry.isFile() &&
          editableStylesheet.test(candidate) &&
          !moduleStylesheet.test(candidate) &&
          !isGeneratedStylesheet(candidate)
        )
          yield candidate;
      }
    }
    let globals: string[] | undefined;
    return listWorkspaceObjects(code, file, {
      theme: () => this.options.theme?.() ?? loadTailwindTheme(this.projectRoot),
      resolveStyles: ({ staticClasses, imports }, line, column) => {
        const styles: Record<string, string> = {};
        const imported = imports
          .filter(
            ({ importPath }) =>
              /^\.\.?\//.test(importPath) &&
              editableStylesheet.test(importPath) &&
              !moduleStylesheet.test(importPath),
          )
          .map(({ importPath }) => path.resolve(sourceDir, importPath));
        const declarations = (sheet: string, selector: string) => {
          const root = read(sheet);
          return root ? workspaceClassDeclarations(root, selector, sheet) : [];
        };
        const apply = (values: ReturnType<typeof declarations>) => {
          for (const { prop, value } of values) styles[kebabToCamel(prop)] = value;
        };
        for (const name of staticClasses.filter((name) => /^[-_a-z][\w-]*$/i.test(name))) {
          const selector = cssModuleSelector(name);
          const values = imported.flatMap((sheet) => declarations(sheet, selector));
          if (values.length) apply(values);
          else {
            // Structural inserts can target a global stylesheet loaded by the app entry, outside this component.
            globals ??= [...globalSheets(this.projectRoot)];
            const matches = globals
              .map((sheet) => declarations(sheet, selector))
              .filter((values) => values.length);
            if (matches.length === 1) apply(matches[0]);
          }
        }
        for (const source of cssModuleSources(code, line, column)) {
          if (source.conditional || !source.editable) continue;
          apply(
            declarations(
              path.resolve(sourceDir, source.importPath),
              cssModuleSelector(source.local),
            ),
          );
        }
        return styles;
      },
    });
  }

  inspectCssRule(file: string, target: ComponentRule) {
    if (target.componentStyle !== undefined) {
      return this.inspectSource(file, componentFile, (code, digest, canonical) =>
        inspectComponentRule(canonical, code, digest, target),
      );
    }
    if (/\.sass$/i.test(file)) parseStylesheet('', file);
    return this.inspectSource(file, editableStylesheet, (code, _digest, canonical) => {
      this.assertAuthoredStylesheet(canonical);
      return inspectCssRule(code, target, canonical);
    });
  }

  // Webpack exposes a bundle URL, not the CSS source. Only follow direct
  // relative imports of the unambiguous App Router root layout.
  private nextMotionEntry() {
    const layouts = ['app', 'src/app']
      .flatMap((dir) => ['js', 'jsx', 'tsx', 'ts'].map((ext) => dir + '/layout.' + ext))
      .filter((file) => fs.existsSync(path.join(this.projectRoot, file)));
    if (layouts.length !== 1) throw Error('Choose a unique Next.js root layout.');
    const layout = this.resolveFile(layouts[0]);
    if (fs.statSync(layout).size > PREVIEW_SOURCE_BYTES) throw Error('Layout too large.');
    const ast = parse(fs.readFileSync(layout, 'utf8'), {
      sourceType: 'module',
      plugins: ['jsx', 'typescript'],
    });
    const entries = new Set<string>();
    for (const node of ast.program.body) {
      if (
        node.type !== 'ImportDeclaration' ||
        node.importKind === 'type' ||
        !/^\.{1,2}\/.*\.css$/i.test(node.source.value) ||
        /\.module\.css$/i.test(node.source.value)
      )
        continue;
      const css = this.resolveFile(path.resolve(path.dirname(layout), node.source.value));
      if (fs.statSync(css).size > PREVIEW_SOURCE_BYTES) throw Error('Stylesheet too large.');
      if (tailwindEntry(fs.readFileSync(css, 'utf8')))
        entries.add(path.relative(this.projectRoot, css).split(path.sep).join('/'));
    }
    if (entries.size !== 1) throw Error('Choose a unique Tailwind entry in the root layout.');
    return [...entries][0];
  }

  // Unused theme tokens may be omitted from compiled CSS. Check the source
  // import graph again during prepare, including imports absent from CSSOM.
  private motionImports(entry: string) {
    const seen = new Set<string>();
    let budget = PREVIEW_SOURCE_BYTES;
    let imported = '';
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      if (seen.size > 60 || (budget -= fs.statSync(file).size) < 0 || !/\.css$/i.test(file))
        throw Error('Cannot verify Tailwind imports.');
      this.assertAuthoredStylesheet(file);
      const code = fs.readFileSync(file, 'utf8');
      if (file !== entry) imported += '\n' + code;
      for (const node of parseStylesheet(code, file).nodes) {
        if (node.type !== 'atrule' || node.name.toLowerCase() !== 'import') continue;
        const spec = /^(?:url\(\s*)?(['"])([^'"]+)\1/.exec(node.params)?.[2];
        if (spec === 'tailwindcss') continue;
        if (!spec || !spec.startsWith('.')) throw Error('Cannot verify external Tailwind imports.');
        visit(this.resolveFile(path.resolve(path.dirname(file), spec)));
      }
    };
    visit(entry);
    return imported;
  }

  inspectTailwindMotion(entry: string) {
    const bundle = /^\/?_next\/static\/css\/app\/layout\.css$/.test(entry);
    const authored = bundle ? this.nextMotionEntry() : entry;
    const css = this.resolveFile(authored);
    if (
      !/\.css$/i.test(css) ||
      /\.module\.css$/i.test(css) ||
      fs.statSync(css).size > PREVIEW_SOURCE_BYTES
    )
      throw Error('Choose a Tailwind entry.');
    this.assertAuthoredStylesheet(css);
    const version = tailwindEntry(fs.readFileSync(css, 'utf8'));
    if (!version) throw Error('Choose a Tailwind entry.');
    const configs = ['js', 'ts', 'mjs', 'cjs', 'mts', 'cts']
      .map((ext) => 'tailwind.config.' + ext)
      .filter((name) => fs.existsSync(path.join(this.projectRoot, name)));
    const imports = version === 4 ? this.motionImports(css) : '';
    const file = version === 4 ? authored : configs[0];
    if (
      version === 3 &&
      (configs.length !== 1 ||
        !/\.(js|ts)$/.test(file) ||
        this.resolveFile(file) !== path.join(this.projectRoot, file))
    )
      throw Error('Choose one static Tailwind configuration.');
    return this.inspectSource(file, /\.(css|js|ts)$/, (code, _digest, canonical) => {
      this.assertWritableStylesheet(canonical);
      return {
        motion: {
          version,
          entry,
          existing: existingMotion(code, version),
          available: motionPresets(code, version, imports),
          authored: [] as string[],
        } as const,
      };
    });
  }

  inspectMotion(file: string, selector: string) {
    return this.inspectSource(file, /\.css$/i, (code, _digest, canonical) => {
      this.assertWritableStylesheet(canonical);
      return { motion: inspectMotion(parseStylesheet(code, canonical), canonical, selector) };
    });
  }

  inspectStylesheet(file: string) {
    if (/\.sass$/i.test(file)) parseStylesheet('', file);
    return this.inspectSource(file, editableStylesheet, (code, _digest, canonical) => {
      this.assertWritableStylesheet(canonical);
      const root = parseStylesheet(code, canonical);
      return {
        declarations: {},
        classNames: [...stylesheetClassNames(root, canonical)],
        insertionOffsets: stylesheetInsertionOffsets(root),
      };
    });
  }

  inspectInlineStyles(
    file: string,
    target: { line: number; column: number; expectedDigest: string },
  ) {
    return this.inspectSource(
      file,
      /\.(?:[jt]sx?|vue|svelte|astro|html)$/i,
      (code, digest, canonical) => {
        if (digest !== target?.expectedDigest)
          throw new SourceError('STALE_DIGEST', 'Reload the source and select the layer again.');
        const selection = selectSourceAdapter(
          canonical,
          code,
          detectProjectAdapters(this.projectRoot),
          this.options.jsxFramework,
        );
        return sourceWriterFor(canonical, selection.adapter === 'solid').inspectInlineStyles(
          code,
          target.line,
          target.column,
        );
      },
    );
  }

  private inspectEditScopes(
    code: string,
    canonical: string,
    line: number,
    column: number,
    owners: unknown,
  ): ComponentEditScopes | undefined {
    if (!Array.isArray(owners) || !owners.length) return;
    const levels = owners.slice(0, 6);
    if (
      levels.some(
        (owner) =>
          !owner ||
          typeof owner.name !== 'string' ||
          !owner.name ||
          owner.name.length > 128 ||
          typeof owner.file !== 'string' ||
          !Number.isInteger(owner.line) ||
          owner.line < 1 ||
          !Number.isInteger(owner.column) ||
          owner.column < 1 ||
          (owner.expectedDigest !== undefined && typeof owner.expectedDigest !== 'string'),
      )
    )
      return;

    const revisions = new Map<string, string>();
    const imports = new Map<string, CvaImportResolution>();
    const load = cvaSourceLoader(
      (file) => this.resolveFile(file),
      (file) => {
        if (revisions.size >= MAX_STAGED_FILES - 1 || fs.statSync(file).size > PREVIEW_SOURCE_BYTES)
          throw new Error('The cva source is too large to inspect.');
        const source = fs.readFileSync(file, 'utf8');
        if (Buffer.byteLength(source) > PREVIEW_SOURCE_BYTES)
          throw new Error('The cva source is too large to inspect.');
        revisions.set(file, contentDigest(source));
        return source;
      },
      { record: (entry) => imports.set(JSON.stringify([entry.from, entry.specifier]), entry) },
    );
    const safeLoad: typeof load = (file, specifier) => {
      try {
        return load(file, specifier);
      } catch {
        return undefined;
      }
    };
    let candidates: ReturnType<typeof inspectCvaTargets> = [];
    try {
      candidates = inspectCvaTargets(code, canonical, line, column, safeLoad);
    } catch {
      // An unsupported className attribute can still offer a Usage scope.
    }
    const targets = candidates.map(({ target, files }) => ({
      ...target,
      ...(imports.size ? { imports: [...imports.values()] } : {}),
      dependencies: files.map((file) => ({ filePath: file, expectedDigest: revisions.get(file)! })),
    }));
    const ownProps = levels[0].props;
    const props =
      ownProps && typeof ownProps === 'object' && !Array.isArray(ownProps) ? ownProps : {};
    const externalDefinitions = new Set<string>();
    const resolve = (name: string, scope: Parameters<typeof resolveExternalCva>[1]) => {
      const definition = resolveExternalCva(name, scope, canonical, safeLoad);
      if (definition) externalDefinitions.add(name);
      return definition;
    };
    const variants = activeVariants(code, line, column, props, resolve).flatMap((variant) => {
      const matches = targets.filter(
        (target) =>
          target.kind === 'variant' &&
          target.definition === variant.definition &&
          target.group === variant.group &&
          target.option === variant.option,
      );
      if (matches.length === 1) return [{ ...variant, cvaTarget: matches[0] }];
      return externalDefinitions.has(variant.definition) ? [] : [variant];
    });
    let obstruction = forwardsClassName(code, line, column, resolve) ? undefined : levels[0].name;
    const usages: ComponentEditScopes['usages'] = levels.map(
      ({ name, file, line, column, expectedDigest }, index) => {
        const reason = obstruction && `<${obstruction}> does not forward className to this layer.`;
        const location = { name, file, line, column };
        try {
          const usage = this.inspectSource(file, /\.[jt]sx?$/i, (source, digest, usageFile) => {
            if (expectedDigest !== undefined && digest !== expectedDigest)
              throw new Error('The usage source changed. Select the layer again.');
            return inspectUsage(source, line, column, (name, scope) =>
              resolveExternalCva(name, scope, usageFile, safeLoad),
            );
          });
          if (!usage.forwards) obstruction ??= levels[index + 1]?.name;
          return {
            ...location,
            file: usage.file.replaceAll('\\', '/'),
            expectedDigest: usage.digest,
            reason: reason || usage.reason,
          };
        } catch {
          obstruction ??= levels[index + 1]?.name;
          return {
            ...location,
            reason: reason || 'The usage source is unavailable or has changed.',
          };
        }
      },
    );
    return {
      component: levels[0].name,
      usages,
      variants,
      sharedBases: targets.filter(
        ({ kind, definition }) =>
          kind === 'base' &&
          targets.filter((entry) => entry.kind === 'base' && entry.definition === definition)
            .length === 1,
      ),
    };
  }

  private visitAuthorFiles(pattern: RegExp, visit: (source: string, file: string) => void) {
    const pending = [this.projectRoot];
    let budget = 16 * 1024 * 1024;
    try {
      while (pending.length) {
        const dir = pending.pop()!;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const file = path.join(dir, entry.name);
          if (
            entry.name.startsWith('.') ||
            entry.name === 'node_modules' ||
            isGeneratedStylesheet(path.relative(this.projectRoot, file) + '/source.css')
          )
            continue;
          if (entry.isSymbolicLink()) return false;
          if (entry.isDirectory()) {
            pending.push(file);
            continue;
          }
          if (!entry.isFile() || !pattern.test(file)) continue;
          budget -= fs.statSync(file).size;
          if (budget < 0) return false;
          visit(fs.readFileSync(file, 'utf8'), file);
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  private occupiedClasses(stem: string) {
    const registry = path.join(this.projectRoot, 'tenaoshi-components.json');
    const names = new Set<string>();
    const complete = this.visitAuthorFiles(
      /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html|mdx?|css|scss|less|sass|json)$/i,
      (source, file) => {
        // The generated registry can still list a removed class until its watcher catches up.
        if (file === registry || !source.includes(stem)) return;
        for (const [token] of source.matchAll(/(?<![</\w-])[\w-]+/g))
          if (token.startsWith(stem)) names.add(token);
      },
    );
    return complete ? names : undefined;
  }

  // Disabled class tokens do not appear in the live cascade. Check local
  // author styles too. An incomplete scan cannot grant the exception.
  private inactiveConflicts(names: string[]) {
    const both = ['width', 'height'];
    const blocked = new Set<string>();
    const candidate = (source: string) =>
      source.includes('\\') ||
      /\[\s*(?:[\w*-]*\|)?class\b/i.test(source) ||
      (source.includes('[') && source.includes('/*')) ||
      names.some((n) => source.includes('.' + n));
    const complete = this.visitAuthorFiles(
      /\.(?:css|scss|less|sass|vue|svelte|astro)$/i,
      (source, file) => {
        if (!candidate(source)) return;
        if (!file.endsWith('.css')) {
          if (/<style\b/i.test(source) || !componentFile.test(file))
            both.forEach((k) => blocked.add(k));
          return;
        }
        parseStylesheet(source, file).walkRules((rule) => {
          if (!candidate(rule.selector) || !usesDynamicClass(rule.selector, names)) return;
          rule.walkDecls(({ prop }) => {
            if (/^(?:all|(?:min-|max-)?(?:inline|block)-size)$/i.test(prop))
              both.forEach((k) => blocked.add(k));
            for (const k of both) if (prop.toLowerCase().endsWith(k)) blocked.add(k);
          });
        });
      },
    );
    return complete ? [...blocked] : both;
  }

  private astroSlot(file: string, code: string, line: number, column: number) {
    if (
      !/^src\/pages\/[\w-]+\.astro$/.test(
        path.relative(this.projectRoot, file).replaceAll('\\', '/'),
      )
    )
      return;
    try {
      const page = astroSlotPage(code, line, column);
      if (!page) return;
      const layout = path.resolve(path.dirname(file), page.layout);
      const checked = this.inspectSource(layout, /\.astro$/, (source) => ({
        valid: singleAstroSlot(source),
      }));
      if (checked.file !== layout || !checked.valid) return;
      return {
        layoutDigest: checked.digest,
        stylesheet: page.stylesheet && path.resolve(path.dirname(file), page.stylesheet),
      };
    } catch {
      // Unresolved, out-of-project and malformed dependencies keep the shared restriction.
      return;
    }
  }

  inspectStyleSources(
    file: string,
    target: { line: number; column: number; expectedDigest: string },
    owners?: unknown,
    rowKey?: string,
  ): StyleSources {
    const { line, column, expectedDigest } = target;
    const { digest, sources } = this.inspectSource(
      file,
      /\.(?:[jt]sx?|vue|svelte|astro|html)$/i,
      (code, digest, canonical) => {
        if (digest !== expectedDigest)
          throw new SourceError('STALE_DIGEST', 'Reload the source and select the layer again.');
        if (!Number.isInteger(line) || line < 1 || !Number.isInteger(column) || column < 1) {
          throw new Error('INVALID_TARGET: Source coordinates are missing.');
        }
        const theme = loadTailwindTheme(this.projectRoot);
        const available =
          theme.version !== null ||
          ['js', 'cjs', 'mjs', 'ts', 'cts', 'mts'].some((extension) =>
            fs
              .statSync(path.join(this.projectRoot, `tailwind.config.${extension}`), {
                throwIfNoEntry: false,
              })
              ?.isFile(),
          );
        const breakpoints = [...theme.breakpoints]
          .flatMap(([name, value]) => {
            const minWidth = lengthToPx(value);
            return minWidth !== null && Number.isFinite(minWidth) ? [{ name, minWidth }] : [];
          })
          .sort((a, b) => a.minWidth - b.minWidth);
        const project = detectProjectAdapters(this.projectRoot);
        const selection = selectSourceAdapter(canonical, code, project, this.options.jsxFramework);
        const writer = sourceWriterFor(canonical, selection.adapter === 'solid');
        const jsx = writer.syntax === 'jsx' && selection.adapter !== 'solid';
        const info = writer.inspectClasses(code, line, column);
        const { staticClasses, usedClasses: used, tag } = info;
        const stylesheets =
          writer.syntax === 'jsx' ? this.stylesheetCandidates(canonical, info.imports, used) : [];
        const modules = jsx ? cssModuleSources(code, line, column) : [];
        const moduleKeys = modules
          .filter((ref) => ref.editable && !ref.conditional)
          .map((ref) => ({
            name: ref.local,
            file: path.resolve(path.dirname(canonical), ref.importPath),
          }));
        const refusal = adapterWriteRefusal(selection, project);
        const slot =
          !refusal && writer.syntax === 'astro' && info.repeated && info.textEditable
            ? this.astroSlot(canonical, code, line, column)
            : undefined;
        let capabilities = refusal
          ? blockedSource(refusal)
          : sourceCapabilities(
              writer,
              slot ? { ...info, repeated: false } : info,
              selection.adapter === 'solid',
            );
        const child = writer.syntax !== 'jsx' && templateWriters[writer.syntax].slot;
        const owner = child ? child.owner(code, line, column) : undefined;
        if (!refusal && child && owner !== undefined) {
          capabilities = blockedSource(
            'Cannot verify a single default slot. Edit the caller in source.',
            'shared',
          );
          if (owner && !info.repeated && info.textEditable && !info.mixedText) {
            let childDigest: string | undefined;
            if (typeof owner === 'string') {
              try {
                const file = path.resolve(path.dirname(canonical), owner);
                const result = this.inspectSource(file, /\.(vue|svelte)$/, (text) => ({
                  valid: child.single(text),
                }));
                if (result.valid && result.file === file && file !== canonical)
                  childDigest = result.digest;
              } catch {
                // A missing or unverifiable child must keep its caller read-only.
              }
            }
            if (childDigest || (typeof owner === 'object' && owner.fixedText)) {
              capabilities = blockedSource('Only the caller’s fixed text is editable here.');
              delete capabilities.blocked.text;
              if (childDigest) capabilities.childDigest = childDigest;
              capabilities.literalText = info.literalText;
            }
          }
        }
        if (capabilities.dynamicColor && info.dynamicClasses?.length)
          capabilities.conflictingDimensions = this.inactiveConflicts(info.dynamicClasses);
        if (slot) {
          capabilities.astroSlot = slot;
          capabilities.blocked.style = capabilities.blocked.class =
            'Only a dedicated external CSS width is editable for this slot.';
        }
        if (
          owner === undefined &&
          writer.readRow &&
          capabilities.scope === 'shared' &&
          rowKey &&
          keyedRowFile.test(canonical)
        ) {
          const row = writer.readRow(code, line, column, rowKey);
          if (row) capabilities.row = { key: rowKey, text: row.text };
        }
        const count = Math.floor(MAX_STAGED_OPERATIONS / 2);
        const suggestedClass = suggestClass(tag, info.component, used, count);
        const occupied = this.occupiedClasses(
          suggestClass(tag, info.component, new Set()).className,
        );
        const global = suggestClass(
          tag,
          info.component,
          new Set([...used, ...(occupied ?? [])]),
          count,
        );
        const sources: Omit<StyleSources, 'digest'> = {
          capabilities,
          ...(componentFile.test(canonical) &&
            !capabilities.blocked.style && {
              componentStyle: { file: canonical, line, column, tag },
            }),
          tailwind: {
            available,
            version: theme.version,
            breakpoints,
            classes: info.classProperties(theme),
          },
          staticClasses,
          dedicatedClasses: this.dedicatedClassNames(staticClasses, moduleKeys),
          stylesheets,
          suggestedClass: {
            ...suggestedClass,
            className: global.className,
            classAlternatives: global.classAlternatives,
            ...(!occupied && { unverified: true }),
          },
          editScopes:
            jsx && available
              ? this.inspectEditScopes(code, canonical, line, column, owners)
              : undefined,
          stylex: jsx
            ? stylexSources(code, line, column).map((ref) => ({
                variable: ref.variable,
                key: ref.key,
                line: ref.createLine ?? undefined,
                order: ref.order,
                conditional: ref.conditional,
                editable: ref.editable,
                reason: ref.reason,
                dedicated: ref.dedicated,
                values: stylexPropertyValues(code, ref),
              }))
            : [],
          cssModules: modules.map(({ importPath, ...ref }) => {
            const modulePath = path.resolve(path.dirname(canonical), importPath);
            const selector = cssModuleSelector(ref.local);
            try {
              const module = this.inspectSource(
                modulePath,
                moduleStylesheet,
                (source, _digest, moduleFile) => {
                  const matches = modules.filter(
                    (item) => item.editable && !item.conditional && item.importPath === importPath,
                  );
                  const compounds =
                    matches[0]?.local !== ref.local
                      ? []
                      : listModuleCompoundSelectors(
                          source,
                          moduleFile,
                          matches.map((item) => item.local),
                        );
                  const rules = ref.editable
                    ? listCssModuleRules(source, selector, moduleFile)
                    : [];
                  return {
                    rules: [
                      ...rules,
                      ...compounds.flatMap((selector) =>
                        listCssModuleRules(source, selector, moduleFile).map((rule) => ({
                          ...rule,
                          selector,
                        })),
                      ),
                    ],
                  };
                },
              );
              return {
                ...ref,
                file: path.relative(this.projectRoot, module.file).split(path.sep).join('/'),
                selector,
                rules: module.rules,
              };
            } catch (error) {
              return {
                ...ref,
                editable: false,
                reason: error instanceof Error ? error.message : String(error),
                file: path.relative(this.projectRoot, modulePath).split(path.sep).join('/'),
                selector,
                rules: [],
              };
            }
          }),
        };
        return { sources };
      },
    );
    return { digest, ...sources };
  }

  restoreHistory(
    transactionId: string,
    history: HistoryStore,
    action: 'undo' | 'redo' | number,
    revision?: string,
    expectedEntryId?: string,
  ): Promise<MutationResult> {
    const run = this.queue.then(() => {
      const requestKey = `history:${JSON.stringify([action, revision, expectedEntryId])}`;
      const previous = this.completed.get(transactionId);
      if (previous) {
        if (previous.requestKey !== requestKey)
          throw new Error('TRANSACTION_CONFLICT: This ID belongs to another request.');
        return previous.result;
      }
      const state = history.getState();
      const target =
        typeof action === 'number'
          ? action
          : action === 'undo'
            ? state.currentIndex - 1
            : state.currentIndex + 1;
      // Undo at the start of history, or redo at its end, is a plain no-op for the user, not a history error.
      if (action === 'undo' && target < -1) throw new Error('NOTHING_TO_UNDO: Nothing to undo.');
      if (action === 'redo' && target >= state.stack.length)
        throw new Error('NOTHING_TO_REDO: Nothing to redo.');
      const plan = history.prepareRestore(target, revision, expectedEntryId);
      const operations = plan.writes.map((diff, index): MutationOperation => ({
        operationId: `${transactionId}:${index}`,
        filePath: diff.file,
        expectedDigest: contentDigest(diff.before),
        line: 1,
        column: 1,
        change: { type: 'restore' },
      }));
      return this.apply(transactionId, operations, {
        contents: plan.writes.map((diff) => diff.after),
        confirm: () => plan.confirm(this.restoreApprovals),
        requestKey,
      });
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private staleHistoryFile(file: string) {
    const relative = path.relative(this.projectRoot, file).split(path.sep).join('/');
    return new SourceError('STALE_DIGEST', `${relative} changed outside Tenaoshi.`);
  }

  draftRevisions(files: string[]) {
    return files.map((file) => {
      try {
        const resolved = this.resolveFile(file);
        if (fs.statSync(resolved).size <= PREVIEW_SOURCE_BYTES)
          return contentDigest(fs.readFileSync(resolved, 'utf8'));
      } catch {}
      return null;
    });
  }

  private resolveFile(file: string): string {
    if (/\.sass$/i.test(file)) parseStylesheet('', file);
    const resolved = this.paths.sourceFile(file);
    if (!/\.(tsx|jsx|ts|js|vue|svelte|astro|html|css|scss)$/i.test(resolved)) {
      throw new Error(
        'UNSUPPORTED_OPERATION: Tenaoshi cannot save edits to this file type yet. Edit it in source.',
      );
    }
    return resolved;
  }

  private cvaImportMatches(entry: CvaImportResolution) {
    try {
      return (
        resolveRelativeModule(entry.from, entry.specifier, (file) => this.resolveFile(file)) ===
        entry.file
      );
    } catch {
      return false;
    }
  }

  private prepareCvaEdits(
    operations: MutationOperation[],
    targets: BufferState[],
    buffers: Map<string, BufferState>,
    originals?: StagedSource['sources'],
  ) {
    const replacements = new Map<string, Map<number, ReturnType<typeof editCvaTarget>>>();
    let bytes = [...buffers.values()].reduce(
      (total, buffer) => total + Buffer.byteLength(buffer.before),
      0,
    );
    for (const [index, op] of operations.entries()) {
      const selected = op.change.cvaTarget;
      if (!selected) continue;
      if (
        !Array.isArray(selected.dependencies) ||
        selected.dependencies.length >= MAX_STAGED_FILES ||
        typeof selected.definition !== 'string' ||
        (op.authoringRepresentation ?? op.change.authoringRepresentation) !== 'tailwind'
      )
        throw new Error('INVALID_TARGET: Select an explicit cva edit scope.');
      const dependencyFiles = selected.dependencies.map(({ filePath, expectedDigest }) => {
        const captured = originals?.get(filePath);
        if (originals && !captured)
          throw new SourceError(
            'STALE_DIGEST',
            'The cva source is missing from the draft baseline.',
          );
        const file = captured?.file ?? this.resolveFile(filePath);
        let buffer = buffers.get(file);
        if (!buffer) {
          const stat = captured ? undefined : fs.statSync(file);
          if (buffers.size >= MAX_STAGED_FILES || bytes + (stat?.size ?? 0) > PREVIEW_SOURCE_BYTES)
            throw new SourceError('PREVIEW_LIMIT', 'Review fewer or smaller cva source files.');
          const before = captured?.before ?? fs.readFileSync(file, 'utf8');
          bytes += Buffer.byteLength(before);
          if (bytes > PREVIEW_SOURCE_BYTES)
            throw new SourceError('PREVIEW_LIMIT', 'Review fewer or smaller cva source files.');
          buffer = { file, before, after: before, mode: captured?.mode ?? stat!.mode };
          buffers.set(file, buffer);
        }
        if (contentDigest(buffer.before) !== expectedDigest)
          throw new SourceError('STALE_DIGEST', 'A cva source changed. Select the scope again.');
        return file;
      });
      if (!originals && selected.imports?.some((entry) => !this.cvaImportMatches(entry)))
        throw new SourceError('STALE_DIGEST', 'The cva import path changed.');
      const usage = targets[index];
      const load = cvaSourceLoader(
        (file) => this.resolveFile(file),
        (file) => {
          const buffer = dependencyFiles.includes(file) && buffers.get(file);
          if (!buffer) throw new SourceError('STALE_DIGEST', 'The cva import path changed.');
          return buffer.before;
        },
        {
          captured: originals && selected.imports,
          record: ({ from, specifier, file }) => {
            const expected = selected.imports
              ? selected.imports.find(
                  (entry) => entry.from === from && entry.specifier === specifier,
                )?.file
              : resolveRelativeModule(from, specifier, (candidate) => candidate);
            if (expected !== file)
              throw new SourceError(
                'STALE_DIGEST',
                'Select the cva scope again to capture its import path.',
              );
          },
        },
      );
      const edit = editCvaTarget(
        usage.before,
        usage.file,
        op,
        selected,
        load,
        this.options.theme?.() ?? loadTailwindTheme(this.projectRoot),
        (file, start) => replacements.get(file)?.get(start)?.after,
      );
      if (JSON.stringify(edit.dependencies) !== JSON.stringify(dependencyFiles))
        throw new SourceError('STALE_DIGEST', 'The cva import path changed.');
      const involved = new Set([usage.file, ...dependencyFiles]);
      if (
        operations.some(
          (other, position) => !other.change.cvaTarget && involved.has(targets[position].file),
        )
      )
        throw new Error(
          'UNSUPPORTED_OPERATION: Review edits to this cva definition in a separate draft.',
        );
      const entries = replacements.get(edit.file) ?? new Map();
      entries.set(edit.start, edit);
      replacements.set(edit.file, entries);
    }
    for (const [file, entries] of replacements) {
      const buffer = buffers.get(file)!;
      if (process.platform !== 'win32' && !(buffer.mode & 0o222))
        throw new Error('INVALID_TARGET: The cva definition is read-only.');
      for (const edit of [...entries.values()].sort((a, b) => b.start - a.start)) {
        if (edit.before === edit.after) continue;
        const quoted = JSON.stringify(edit.after);
        const literal =
          buffer.before[edit.start] === "'"
            ? "'" + quoted.slice(1, -1).replaceAll("'", "\\'") + "'"
            : quoted;
        buffer.after = buffer.after.slice(0, edit.start) + literal + buffer.after.slice(edit.end);
      }
    }
    return replacements;
  }

  private prepare(
    operations: MutationOperation[],
    restorationContents?: string[],
    preview = false,
    imported?: ReturnType<typeof importImage>,
    originals?: StagedSource['sources'],
    inspectFile?: string,
  ) {
    const buffers = new Map<string, BufferState>();
    let sourceBytes = 0;
    const ids = new Set<string>();
    let publicImages: Set<string> | undefined;
    const targets = operations.map((op) => {
      const kind = op.change?.type;
      const representation = op.authoringRepresentation ?? op.change?.authoringRepresentation;
      if (
        !restorationContents &&
        (kind === 'position' ||
          ((kind === 'style' || kind === 'layout') && representation !== 'tailwind') ||
          ((kind === 'class' || kind === 'multi-class') && representation === 'inline'))
      )
        inlineStyleDisabled();
      if (!op.operationId || ids.has(op.operationId))
        throw new Error('INVALID_OPERATION: Operation IDs must be unique.');
      ids.add(op.operationId);
      if (
        !Number.isInteger(op.line) ||
        op.line < 1 ||
        !Number.isInteger(op.column) ||
        op.column < 1
      ) {
        throw new Error('INVALID_TARGET: Source coordinates are missing.');
      }
      const original = originals?.get(op.filePath);
      if (originals && !original)
        throw new SourceError(
          'STALE_DIGEST',
          'The source at the start of editing is unavailable. Keep or discard the draft.',
        );
      const file = original?.file ?? this.resolveFile(op.filePath);
      if (op.change.row !== undefined && (!keyedRowFile.test(file) || operations.length !== 1))
        throw new Error('UNSUPPORTED_OPERATION: Review one keyed row in a supported file.');
      if (!original && editableStylesheet.test(file)) {
        this.assertAuthoredStylesheet(
          path.resolve(this.projectRoot, op.filePath.replaceAll('\\', '/')),
        );
        this.assertWritableStylesheet(file);
      }
      let buffer = buffers.get(file);
      if (!buffer && original) {
        buffer = { ...original };
        buffers.set(file, buffer);
      } else if (!buffer) {
        const stat = fs.statSync(file);
        if (editableStylesheet.test(file) && stat.size > PREVIEW_SOURCE_BYTES) {
          throw new SourceError('PREVIEW_LIMIT', 'The stylesheet is too large to edit.');
        }
        if (
          preview &&
          (buffers.size >= MAX_STAGED_FILES || sourceBytes + stat.size > PREVIEW_SOURCE_BYTES)
        ) {
          throw new SourceError('PREVIEW_LIMIT', 'Review fewer or smaller source files at a time.');
        }
        const before = fs.readFileSync(file, 'utf8');
        if (preview) sourceBytes += Buffer.byteLength(before);
        if (preview && sourceBytes > PREVIEW_SOURCE_BYTES) {
          throw new SourceError('PREVIEW_LIMIT', 'Review fewer or smaller source files at a time.');
        }
        buffer = { file, before, after: before, mode: stat.mode };
        buffers.set(file, buffer);
      }
      if (contentDigest(buffer.before) !== op.expectedDigest) {
        if (restorationContents && kind === 'restore') throw this.staleHistoryFile(file);
        throw new SourceError('STALE_DIGEST', `File changed before operation ${op.operationId}.`);
      }
      return buffer;
    });
    const cvaEdits = restorationContents
      ? new Map()
      : this.prepareCvaEdits(operations, targets, buffers, originals);
    const solidFiles = new Set<string>();
    // Stamps and previews can outlive a config change. Recheck the whole batch,
    // including any external cva definition, before persisting any file.
    // Undo/redo restores exact snapshots and never selects a JSX writer.
    if (!restorationContents || operations.some((op) => op.change.type === 'replace-source')) {
      let project: ReturnType<typeof detectProjectAdapters> | undefined;
      for (const buffer of buffers.values()) {
        if (editableStylesheet.test(buffer.file)) continue;
        project ??= detectProjectAdapters(this.projectRoot);
        const selection = selectSourceAdapter(
          buffer.file,
          buffer.before,
          project,
          this.options.jsxFramework,
        );
        const refusal = adapterWriteRefusal(selection, project);
        if (refusal) throw new Error('UNSUPPORTED_OPERATION: ' + refusal);
        if (selection.adapter === 'solid') solidFiles.add(buffer.file);
        if (
          selection.adapter === 'solid' &&
          (cvaEdits.has(buffer.file) ||
            operations.some((op, index) => targets[index] === buffer && !supportsSolidEdit(op)))
        ) {
          throw new Error(
            'UNSUPPORTED_OPERATION: Solid JSX supports static text, class edits and single in-flow structure actions.',
          );
        }
      }
    }
    const selectionRemaps: MutationResult['selectionRemaps'] = [];
    const deletedSourceIds: string[] = [];
    for (const file of cvaEdits.keys()) {
      const buffer = buffers.get(file)!;
      if (buffer.before === buffer.after || (preview && file !== inspectFile)) continue;
      const digest = contentDigest(buffer.after);
      const aliases = new Set(
        [
          file,
          ...operations.filter((_, index) => targets[index].file === file).map((op) => op.filePath),
        ].map((alias) => alias.replaceAll('\\', '/')),
      );
      for (const { old, next } of remapCvaSource(file, buffer.before, buffer.after)) {
        for (const alias of aliases) {
          selectionRemaps.push({
            oldSourceId: `${alias}:${old.line}:${old.column}`,
            oldHash: old.hash,
            newHash: next.hash,
            newDigest: digest,
            newCoordinates: { line: next.line, column: next.column },
          });
        }
      }
    }
    const verifyStyleTargets: (() => void)[] = [];
    if (!restorationContents) {
      for (const { change } of operations) {
        if (
          change.type !== 'append-class' ||
          typeof change.value !== 'string' ||
          !operations.some(
            ({ change: rule }) =>
              rule.type === 'css-rule' &&
              rule.value?.createBase &&
              (rule.value.selector === '.' + change.value ||
                rule.value.selector?.startsWith('.' + change.value + ':')),
          )
        )
          continue;
        // prepare runs again on apply, before either half of the pair is written.
        const names = this.occupiedClasses(change.value);
        if (!names || names.has(change.value))
          throw Error('STALE_DIGEST: Cannot verify a unique class. Choose another destination.');
      }
    }
    const structuralRules = new Map<
      string,
      (CssRuleTarget & { property: string; value: string; createBase: boolean })[]
    >();
    for (const buffer of buffers.values()) {
      const styleSheet = editableStylesheet.test(buffer.file);
      if (restorationContents) {
        buffer.after = restorationContents[targets.indexOf(buffer)];
        if (styleSheet) parseStylesheet(buffer.after, buffer.file);
        else if (sourceWriterFor(buffer.file).syntax === 'jsx')
          parse(buffer.after, { sourceType: 'module', plugins: ['jsx', 'typescript'] });
        continue;
      }
      const edits = operations.filter(
        (op, index) => targets[index] === buffer && !op.change.cvaTarget,
      );
      if (!edits.length) continue;
      if (edits[0]?.change.type === 'motion-definition') {
        const { entry, settings } = edits[0].change.value;
        const target = this.inspectTailwindMotion(entry);
        if (
          operations.length !== 2 ||
          edits.length !== 1 ||
          this.resolveFile(target.file) !== buffer.file ||
          !target.motion.available.includes(settings.name) ||
          !operations.some(
            (op) =>
              op.change.type === 'motion-class' &&
              op.change.value === motionUtility(settings, target.motion.existing),
          )
        )
          throw Error('Invalid animation destination or utility.');
        buffer.after = writeTailwindMotion(buffer.before, target.motion.version, settings);
        if (Buffer.byteLength(buffer.after) > PREVIEW_SOURCE_BYTES)
          throw Error('The animation definition exceeds the source limit.');
        continue;
      }
      const rules = componentFile.test(buffer.file)
        ? edits.filter((edit) => edit.change.type === 'css-rule')
        : [];
      const markup = rules.length ? edits.filter((edit) => edit.change.type !== 'css-rule') : edits;
      if (rules.length) {
        if (
          markup.length > 1 ||
          markup.some(
            ({ change }) =>
              change.type !== 'text' ||
              change.row ||
              change.childDigest ||
              change.astroLayoutDigest ||
              change.renderedText !== undefined,
          )
        )
          throw new Error('UNSUPPORTED_OPERATION: Review only one literal with component styles.');
      }
      if (styleSheet) {
        if (edits.some((edit) => edit.change?.value?.componentStyle !== undefined))
          throw new Error('INVALID_TARGET: Component rules require a component file.');
        if (!edits.length) continue;
        if (edits.length === 1 && edits[0].change?.type === 'css-motion') {
          this.assertWritableStylesheet(buffer.file);
          buffer.after = writeMotion(buffer.before, buffer.file, edits[0].change.value);
          continue;
        }
        if (edits.some((edit) => edit.change?.type !== 'css-rule')) {
          throw new Error('UNSUPPORTED_OPERATION: A stylesheet requires a rule edit.');
        }
        for (const edit of edits) {
          const change = edit.change.value;
          if (change?.dynamicColor === undefined && change?.astroSlot === undefined) continue;
          if (operations.length !== 1)
            throw new Error('UNSUPPORTED_OPERATION: Review this dimension separately.');
          const verify = () =>
            verifyExternalWidthRule(change, buffer.before, buffer.file, (file, target) =>
              this.inspectStyleSources(file, target),
            );
          verify();
          verifyStyleTargets.push(verify);
        }
        buffer.after = transformCssRules(
          buffer.before,
          edits.map((edit) => edit.change.value),
          buffer.file,
        );
        continue;
      }
      for (const edit of edits) {
        const change = edit.change;
        if (!change || typeof change.type !== 'string')
          throw new Error('INVALID_OPERATION: A change kind is required.');
        if (
          change.type === 'image' &&
          (!change.src ||
            (imported
              ? change.src !== imported.src || !imported.verify()
              : !(publicImages ??= new Set(scanImages(this.paths).images)).has(change.src)))
        )
          throw new Error('INVALID_TARGET: Choose an existing image from public/.');
        const refs = [
          change.source,
          change.parentId,
          change.siblingId,
          ...(change.sources || []),
        ].filter(Boolean);
        for (const ref of refs) {
          if (typeof ref !== 'string') throw new Error('INVALID_TARGET: Invalid source reference.');
          if (/^line:[1-9]\d*:col:\d+(?::[a-fA-F0-9]+)?$/.test(ref)) continue;
          const match = ref.match(/^(.*?):\d+:\d+(?::[a-fA-F0-9]+)?$/);
          if (!match)
            throw new Error(
              'INVALID_TARGET: Select an authored source element. A canvas selector is not a source reference.',
            );
          // Windows paths may differ only in drive-letter/case spelling. Compare
          // resolved filesystem identities rather than their displayed strings.
          if (path.relative(this.resolveFile(match[1]), buffer.file) !== '')
            throw new Error('INVALID_TARGET: Structural references must belong to the same file.');
        }
      }
      const theme = this.options.theme?.() ?? loadTailwindTheme(this.projectRoot);
      const slotText = edits.find(
        (edit) =>
          edit.change.astroLayoutDigest !== undefined || edit.change.childDigest !== undefined,
      );
      if (slotText) {
        if (
          operations.length !== 1 ||
          slotText.change.type !== 'text' ||
          !(slotText.change.astroLayoutDigest || slotText.change.childDigest)
        )
          throw new Error('UNSUPPORTED_OPERATION: Review the slot text separately.');
        const verify = () => {
          const current = this.inspectStyleSources(buffer.file, slotText);
          if (
            current.capabilities?.astroSlot?.layoutDigest !== slotText.change.astroLayoutDigest ||
            current.capabilities?.childDigest !== slotText.change.childDigest
          )
            throw new SourceError(
              'STALE_DIGEST',
              'The slot source changed. Select the layer again.',
            );
        };
        verify();
        verifyStyleTargets.push(verify);
      }
      const writer = sourceWriterFor(buffer.file, solidFiles.has(buffer.file), slotText);
      const structureStyles: SourceWriterOptions['structureStyles'] = (
        op,
        tag,
        styles,
        existing,
      ) => {
        let destination = op.change.styleTarget;
        if (destination?.kind === 'next-page') {
          const { bundle } = destination;
          const resolve = () =>
            nextPageStylesheet(this.paths, bundle, buffer.file, PREVIEW_SOURCE_BYTES);
          const file = resolve();
          verifyStyleTargets.push(() => {
            if (resolve() !== file)
              throw new SourceError('STALE_DIGEST', 'The page stylesheet changed.');
          });
          destination = { kind: 'stylesheet', file };
        }
        if (!destination) return inlineStyleDisabled();
        if (destination.kind === 'tailwind') {
          const className = Object.entries(styles).reduce(
            (classes, [property, value]) =>
              updateClassString(classes, property, value, undefined, undefined, theme),
            '',
          );
          return { className };
        }
        if (destination.kind !== 'stylesheet' || typeof destination.file !== 'string') {
          throw new Error('INVALID_TARGET: Choose a stylesheet for the structural styles.');
        }
        const file = this.resolveFile(destination.file);
        this.assertAuthoredStylesheet(
          path.resolve(this.projectRoot, destination.file.replaceAll('\\', '/')),
        );
        if (!editableStylesheet.test(file))
          throw new Error('INVALID_TARGET: Choose a CSS or SCSS stylesheet.');
        this.assertWritableStylesheet(file);
        const candidateFile = path.relative(this.projectRoot, file).split(path.sep).join('/');
        const info = writer.inspectClasses(buffer.before, op.line, op.column);
        const candidates = this.stylesheetCandidates(buffer.file, info.imports, info.usedClasses);
        const candidate = candidates.find((item) => item.file === candidateFile);
        const module = candidate?.module || moduleStylesheet.test(file);
        if (module && !candidate?.binding)
          throw new Error('INVALID_TARGET: The CSS Module must be imported with a binding.');
        if (!buffers.has(file)) {
          const stat = fs.statSync(file);
          if (stat.size > PREVIEW_SOURCE_BYTES)
            throw new SourceError('PREVIEW_LIMIT', 'The stylesheet is too large to edit.');
          const before = fs.readFileSync(file, 'utf8');
          buffers.set(file, { file, before, after: before, mode: stat.mode });
        }
        const css = buffers.get(file)!;
        const root = parseStylesheet(css.after, file);
        for (const name of stylesheetClassNames(root, file)) info.usedClasses.add(name);
        const rules = structuralRules.get(file) ?? [];
        for (const selector of [
          ...rules.map((rule) => rule.selector),
          ...operations
            .filter(
              (edit, index) => targets[index].file === file && edit.change.type === 'css-rule',
            )
            .map((edit) => edit.change.value.selector),
        ])
          for (const [, name] of selector.matchAll(/\.([\w-]+)/g)) info.usedClasses.add(name);
        const parentNames = !existing
          ? []
          : module
            ? cssModuleSources(buffer.before, op.line, op.column)
                .filter(
                  (ref) =>
                    ref.editable &&
                    !ref.conditional &&
                    path.resolve(path.dirname(buffer.file), ref.importPath) === file,
                )
                .map((ref) => ref.local)
            : info.staticClasses.filter((name) => /^[a-z_][\w-]*$/i.test(name));
        const matched = parentNames.filter((name) =>
          listCssModuleRules(css.after, cssModuleSelector(name), file).some(
            (rule) => rule.media === null,
          ),
        );
        const { className, moduleKey } = suggestClass(tag, info.component, info.usedClasses);
        const name = module ? moduleKey : className;
        const dedicated = (
          module
            ? this.dedicatedClassNames(
                [],
                matched.map((name) => ({ name, file })),
              )
            : this.dedicatedClassNames(matched)
        ).at(-1);
        const qualifier = matched.at(-1);
        const selector = dedicated
          ? cssModuleSelector(dedicated)
          : '.' + name + (qualifier ? cssModuleSelector(qualifier) : '');
        rules.push(
          ...Object.entries(styles).map(([property, value], index) => ({
            selector,
            media: null,
            property: camelToKebab(property),
            value,
            createBase: !dedicated && index === 0,
          })),
        );
        structuralRules.set(file, rules);
        if (dedicated) return;
        return module ? { binding: candidate!.binding!, key: moduleKey } : { className };
      };
      let transformed = writer.transform(buffer.before, markup, {
        theme,
        structureStyles,
        refuseInline: inlineStyleDisabled,
      });
      if (rules.length) {
        const code = transformComponentRules(
          buffer.file,
          buffer.before,
          edits[0].expectedDigest,
          rules.map((edit) => edit.change.value),
          transformed.code,
        );
        transformed = componentRemaps(buffer.file, buffer.before, code);
      }
      buffer.after = transformed.code;
      if (preview && buffer.file !== inspectFile) continue;
      const newDigest = contentDigest(buffer.after);
      const aliases = new Set(
        [buffer.file, ...edits.map((edit) => edit.filePath)].map((file) =>
          file.replace(/\\/g, '/'),
        ),
      );
      for (const file of aliases) {
        deletedSourceIds.push(
          ...transformed.removed.map((node) => `${file}:${node.line}:${node.column}`),
        );
        selectionRemaps.push(
          ...transformed.remaps.map((remap) => ({
            oldSourceId: `${file}:${remap.oldLine}:${remap.oldColumn}`,
            oldHash: remap.oldHash,
            newHash: remap.newHash,
            newDigest,
            newCoordinates: remap.newCoordinates,
          })),
        );
      }
    }
    for (const [file, rules] of structuralRules) {
      const buffer = buffers.get(file)!;
      buffer.after = transformCssRules(buffer.after, rules, file);
    }
    return { buffers, selectionRemaps, deletedSourceIds, cvaEdits, verifyStyleTargets };
  }

  private apply(
    transactionId: string,
    operations: MutationOperation[],
    restoration?: {
      contents: string[];
      confirm?: () => void;
      annotationIds?: readonly string[];
      requestKey: string;
    },
    reviewed?: ReviewedStagedSource | null,
  ): MutationResult {
    const failure = ({ error, code }: ErrorReply): MutationResult => ({
      transactionId,
      success: false,
      error,
      ...(code && { code }),
      changedFiles: [],
      selectionRemaps: [],
      operationResults: operations.map((op) => ({ operationId: op.operationId, ok: false, error })),
    });
    let buffers = new Map<string, BufferState>();
    let imported: ReturnType<typeof importImage> | undefined;
    const written: BufferState[] = [];
    const rename = retryBusy(this.options.rename ?? fs.renameSync);
    try {
      if (!transactionId || !operations.length)
        throw new Error('INVALID_TRANSACTION: A transaction needs an ID and operations.');
      const requestKey = restoration?.requestKey || contentDigest(JSON.stringify(operations));
      const previous = this.completed.get(transactionId);
      if (previous) {
        if (previous.requestKey !== requestKey)
          throw new Error('TRANSACTION_CONFLICT: This ID belongs to another request.');
        return previous.result;
      }
      const checkCheckout = () => {
        if (reviewed && gitCheckout(this.projectRoot) !== reviewed.checkout)
          throw new SourceError(
            'STALE_DIGEST',
            'The Git checkout changed. Review the draft again.',
          );
      };
      if (reviewed === null)
        throw new SourceError(
          'STALE_DIGEST',
          'The source review has expired. Review the draft again.',
        );
      checkCheckout();
      if (
        operations.some((op) => op.change.row !== undefined) &&
        (!reviewed || operations.length !== 1 || !keyedRowFile.test(operations[0].filePath))
      )
        throw new Error('UNSUPPORTED_OPERATION: Review and approve one keyed row at a time.');
      if (!reviewed && operations.some((op) => op.change.childDigest !== undefined))
        throw new Error('UNSUPPORTED_OPERATION: Review the caller text before applying it.');
      if (!reviewed && operations.some((op) => op.change.cvaTarget))
        throw new SourceError(
          'STALE_DIGEST',
          'Review and approve the cva edit before applying it.',
        );
      const operation = operations[0];
      const change = operation.change;
      if (
        !restoration &&
        operations.length === 1 &&
        change?.type === 'image' &&
        typeof change.src === 'string' &&
        change.src.startsWith('upload:')
      ) {
        const upload = this.uploads.get(change.src);
        if (!upload) throw Error('Image upload expired. Choose the image again.');
        this.uploads.delete(change.src);
        if (change.embed === true) {
          // Staging has verified both the signature and filename. Keep pasted
          // bytes in the JSX transaction so Undo never needs to delete a file.
          if (upload.data.length > 512 * 1024)
            throw Error('Clipboard images must be at most 512 KiB.');
          const format = upload.name.split('.').pop()!.toLowerCase().replace(/^jpg$/, 'jpeg');
          imported = {
            src: 'data:image/' + format + ';base64,' + upload.data.toString('base64'),
            verify: () => true,
            rollback: () => {},
          };
        } else imported = importImage(this.paths, upload.name, upload.data);
        operations = [{ ...operation, change: { ...change, src: imported.src } }];
      }
      const prepared = this.prepare(operations, restoration?.contents, false, imported);
      if (
        reviewed &&
        (reviewed.output.size !== prepared.buffers.size ||
          [...prepared.buffers].some(([file, { after }]) => reviewed.output.get(file) !== after))
      )
        throw new SourceError(
          'STALE_DIGEST',
          'The proposed output changed. Review the draft again.',
        );
      if (
        imported &&
        change.embed === true &&
        Array.from(prepared.buffers.values()).some(
          (buffer) => Buffer.byteLength(buffer.after) > PREVIEW_SOURCE_BYTES,
        )
      )
        throw Error(
          'Embedding this image would exceed the 512 KiB source limit. Upload the image as a file instead.',
        );
      if (
        imported &&
        !Array.from(prepared.buffers.values()).some((buffer) => buffer.before !== buffer.after)
      )
        throw Error('No image placement was saved.');
      const { selectionRemaps, deletedSourceIds } = prepared;
      buffers = prepared.buffers;
      for (const buffer of buffers.values()) {
        if (buffer.after !== buffer.before) {
          buffer.temporary = path.join(path.dirname(buffer.file), `.tenaoshi-${randomUUID()}.tmp`);
          fs.writeFileSync(buffer.temporary, buffer.after, {
            encoding: 'utf8',
            flag: 'wx',
            mode: buffer.mode,
          });
        }
      }
      const check = (buffer: BufferState) => {
        if (editableStylesheet.test(buffer.file)) this.assertWritableStylesheet(buffer.file);
        if (
          this.resolveFile(buffer.file) !== buffer.file ||
          fs.readFileSync(buffer.file, 'utf8') !== buffer.before
        ) {
          if (restoration?.confirm) throw this.staleHistoryFile(buffer.file);
          throw new SourceError('STALE_DIGEST', 'File changed before persistence.');
        }
      };
      for (const buffer of buffers.values()) check(buffer);
      for (const buffer of buffers.values()) {
        if (!buffer.temporary) continue;
        checkCheckout();
        for (const verify of prepared.verifyStyleTargets) verify();
        if (prepared.cvaEdits.has(buffer.file)) {
          if (
            operations.some((op) =>
              op.change.cvaTarget?.imports?.some((entry) => !this.cvaImportMatches(entry)),
            )
          )
            throw new SourceError('STALE_DIGEST', 'The cva import path changed.');
          for (const dependency of buffers.values()) {
            if (dependency.after === dependency.before) check(dependency);
          }
        }
        check(buffer);
        rename(buffer.temporary, buffer.file);
        buffer.temporary = undefined;
        written.push(buffer);
      }
      let historyReceipt;
      if (restoration?.confirm) restoration.confirm();
      else if (written.length)
        historyReceipt = this.options.onPersist?.(
          written.map(({ file, before, after }) => ({ file, before, after })),
          operations,
          restoration?.annotationIds,
          reviewed?.guided,
        );
      const result: MutationResult = {
        transactionId,
        success: true,
        changedFiles: written.map((buffer) => ({
          path: buffer.file,
          newDigest: contentDigest(buffer.after),
          revisionId: randomUUID(),
        })),
        operationResults: operations.map((op) => ({ operationId: op.operationId, ok: true })),
        selectionRemaps,
        deletedSourceIds,
        ...(reviewed?.guided && historyReceipt && { historyReceipt }),
      };
      this.completed.set(transactionId, { requestKey, result });
      // Results are kept only so a retried request gets the same answer; drop the oldest in a long session.
      if (this.completed.size > 200) this.completed.delete(this.completed.keys().next().value!);
      return result;
    } catch (error) {
      const reply = errorReply(error);
      for (const buffer of written.reverse()) {
        try {
          if (fs.readFileSync(buffer.file, 'utf8') !== buffer.after) {
            throw new SourceError('RECOVERY_CONFLICT', 'An external edit prevents rollback.');
          }
          const recovery = path.join(path.dirname(buffer.file), `.tenaoshi-${randomUUID()}.tmp`);
          fs.writeFileSync(recovery, buffer.before, {
            encoding: 'utf8',
            flag: 'wx',
            mode: buffer.mode,
          });
          retryBusy(fs.renameSync)(recovery, buffer.file);
        } catch (rollbackError) {
          reply.error += ` ${String(rollbackError)}`;
          // A file that could not be put back matters more than what stopped the write.
          if (hasErrorCode(rollbackError, 'RECOVERY_CONFLICT')) reply.code = 'RECOVERY_CONFLICT';
        }
      }
      if (imported) {
        try {
          imported.rollback();
        } catch {
          reply.error += ' Check public/assets for the imported image.';
        }
      }
      return failure(reply);
    } finally {
      for (const buffer of buffers.values()) {
        if (buffer.temporary && fs.existsSync(buffer.temporary)) fs.unlinkSync(buffer.temporary);
      }
    }
  }
}
