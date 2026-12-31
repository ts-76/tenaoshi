// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
/**
 * @tenaoshi/core — Shared types, utilities, and framework detection.
 */

export * from './types.js';
export * from './mutation-scope.js';
export { classBindingKeys, independentClassTokens } from './dynamic-classes.js';
export * from './tailwind-tokens.js';
export { loadTailwindTheme, tailwindPackage } from './tailwind-theme.js';
export {
  computeNodeHash,
  hasTagAttribute,
  stampHTMLTemplate,
  formattingWhitespace,
} from './utils.js';
export {
  literalArrayRow,
  templateConstRow,
  createRowWriter,
  inlineJsonRow,
  type RowReader,
} from './keyed-row.js';
export { indexSourceLines } from './source-lines.js';
export { detectProjectMeta, detectProjectAdapters, type ProjectAdapters } from './detect.js';
export {
  isKitServerSource,
  sourceSyntax,
  sourceAdapters,
  type JsxFramework,
  type SourceAdapterId,
  type SourceSyntax,
} from './source-adapters.js';
export {
  selectSourceAdapter,
  adapterWriteRefusal,
  type AdapterSelection,
} from './select-adapter.js';
export { buildComponentTree, getNestingPath } from './tree.js';
export { DEFAULT_CONFIG, resolveConfig } from './config.js';
export type {
  TenaoshiConfig,
  TenaoshiEditorTheme,
  TenaoshiViewport,
  DeepPartial,
} from './config.js';
export { loadConfigFromDisk } from './config-loader.js';
export {
  buildRegistry,
  watchRegistry,
  collectSourceFiles,
  scanSourceFile,
  scanJsxSource,
} from './component-registry.js';
export type {
  ComponentRegistry,
  ComponentBucket,
  RegistryElement,
  RegistryOptions,
} from './component-registry.js';
export { camelToKebab, kebabToCamel, parseInlineStyle, mergeInlineStyle } from './style-utils.js';
export * from './staged-edits.js';
export * from './source-error.js';
export type * from './watch-source.js';
export type * from './watch-dependencies.js';
export { maxDependencyPath } from './watch-dependencies.js';

export {
  editorShortcut,
  isPreviewAutoLayoutWrapper,
  previewSizing,
  trustedWindowMessage,
  type EditorShortcut,
  type PreviewSizing,
} from './window-messages.js';
export { createFrameQueries } from './frame-queries.js';
export { createElementInstances } from './element-instances.js';

export { createWorkbenchDrag, type WorkbenchDrag } from './workbench-drag.js';
export {
  canvasLandings,
  canvasAbsoluteBasis,
  type CanvasBox,
  type CanvasLanding,
  type CanvasAbsoluteBasis,
  type CanvasPlacement,
} from './canvas-placement.js';

export { componentSelector, inspectorRules, type InspectorRule } from './inspector-rules.js';

export type {
  Annotation,
  AnnotationAnchor,
  AnnotationStatus,
  AnnotationBatch,
  AnnotationFileChange,
  AnnotationResult,
  AnnotationReviewGroup,
  AnnotationViewport,
  InlineStyleReference,
  InlineStyleFinding,
  InlineStyleScan,
} from './annotations.js';
export { getAnnotationPoint } from './annotation-anchor.js';
export * from './canvas-gestures.js';
export { buildBridgeScript } from './preview-bridge.js';
export type { SelectionVisualSamples } from './mcp-visual-diagnostics.js';
export { livePreviewFrameName } from './live-preview-bridge.js';
export { canContainImage, sectioningTags, textTags, forbiddenFrameAncestor } from './html-tags.js';
export * from './style-sources.js';
export * from './svg-geometry.js';

export type { DeclarationTrace, TraceDeclaration } from './declaration-trace.js';
export { clipboardMarkup, type ClipboardNode } from './clipboard-markup.js';
export { assetPaste, markLayerCopy } from './window-messages.js';
export { motionUtility } from './motion-utility.js';
export {
  diagnose as diagnoseProject,
  inspectConfig,
  readProjectManifest,
  type ViteTarget,
} from './project-doctor.js';
export type { ProjectHealthReport } from './project-health.js';
export type {
  BuildIdentity,
  CheckResult,
  InstalledBuild,
  MainVersion,
  ProjectTechnology,
  PublishedVersion,
  Release,
  ReleaseCategory,
  ReleaseNote,
  UpdateReport,
} from './update-report.js';
