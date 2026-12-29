import type { ComponentOwner, InspectorRule, PreviewSizing } from '@tenaoshi/core';
import type { SizeAxis } from './sizing.js';
import { insertCommandBlock } from './editor-command-availability.js';

/** Editor state and layer types shared by the session and the panels, with pure helpers over them. */

export const styleProperties = [
  'width',
  'height',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'display',
  'flexDirection',
  'flexWrap',
  'justifyContent',
  'alignItems',
  'rowGap',
  'columnGap',
  'flexGrow',
  'flexShrink',
  'flexBasis',
  'gridTemplateColumns',
  'gridTemplateRows',
  'gridAutoFlow',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'alignSelf',
  'overflow',
  'borderColor',
  'borderWidth',
  'borderStyle',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
  'boxShadow',
  'backgroundImage',
  'fontFamily',
  'letterSpacing',
  'fontStyle',
  'textDecorationLine',
  'translate',
  'position',
  'top',
  'right',
  'bottom',
  'left',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'textAlign',
  'color',
  'backgroundColor',
  'borderRadius',
  'opacity',
] as const;
export type StyleProperty = (typeof styleProperties)[number];

export interface Layer {
  id: string;
  instanceId: string;
  name: string;
  text?: string;
  className?: string;
  autoLayout?: boolean;
  children: Layer[];
  canvasDescendants?: (Pick<Layer, 'id' | 'instanceId'> & { parentId: string; label?: string })[];
}

export function layerDisplayName(layer: Layer) {
  return layer.autoLayout
    ? 'Auto layout'
    : layer.text || layer.className?.split(' ')[0] || layer.name;
}

export interface Selection {
  svg?: {
    needsPaint: boolean;
    resetFillOpacity: boolean;
    transparentColor: boolean;
    bounds: number[];
    attrs: Record<string, string>;
  };
  plainImage?: boolean;
  instanceId: string;
  source: string;
  previewSource: string;
  previewDigest?: string;
  liveStates?: string;
  owners?: ComponentOwner[];
  styles: Partial<
    Record<
      | StyleProperty
      | 'writingMode'
      | 'direction'
      | 'alignContent'
      | 'transform'
      | 'gridScrollLeft'
      | 'gridScrollTop'
      | 'gridClipLeft'
      | 'gridClipTop'
      | 'gridClientWidth'
      | 'gridClientHeight'
      | 'gridTransformed',
      string
    >
  >;
  inlineStyle?: string;
  sizing: PreviewSizing;
  size: Record<SizeAxis, number>;
  rect: { x: number; y: number; width: number; height: number } | null;
  tag: string;
  text?: string;
  textEditable: boolean;
  applicationText?: boolean;
  rowKey?: string;
  sharedInstances: number;
}

export function canRecoverText(selection: Selection) {
  return !selection.applicationText && !/^(input|textarea|select)$/i.test(selection.tag);
}

export interface EditorSnapshot {
  protection: ReturnType<typeof import('./layer-protection.js').layerProtection>;
  selectionLocked: boolean;
  insertTool: InsertTool | null;
  frameTag: string;
  canvasParent?: string;
  contextMenu: { x: number; y: number; instanceId?: string } | null;
  connection: 'connecting' | 'ready' | 'disconnected';
  reconnecting?: boolean;
  previewIssue?: 'connection' | 'build' | 'timeout';
  previewRetrying?: boolean;
  previewReload?: { revision: number; url: string };
  reconcilingPreview?: boolean;
  layers: Layer[];
  selection: Selection | null;
  sourceCapabilities?: import('@tenaoshi/core').SourceCapabilities;
  selectedIds: string[];
  selectedStyles: Record<string, Selection['styles'] & Pick<Selection, 'inlineStyle'>>;
  hovered: string | null;
  previewReady: boolean;
  previewDocumentId?: string;
  previewPath: string;
  previewSuffix?: string;
  previewScroll: { x: number; y: number };
  /** The page is scrolling; it outlines the selection itself until it settles. */
  previewScrolling: boolean;
  styleRulesRevision: number;
  externalSourceRevision: number;
  componentScopeChoice?: { instanceId: string; previewPath: string; value: string };
  previewStylesRevision: number;
  title: string;
  interacting: boolean;
  sourceReady: boolean;
  firstEditActive?: boolean;
  removableAutoLayout: boolean;
  historyNotice?: string;
  recent?: import('@tenaoshi/core').SourcePreviewFile[] | null;
  history?: Pick<
    import('@tenaoshi/core').HistoryUpdateMessage,
    'stack' | 'revision' | 'currentIndex'
  >;
  direct?: { expires: number; label: string } | null;
  canUndo: boolean;
  canRedo: boolean;
  saving: boolean;
  stagedMode: boolean;
  hasDraft: boolean;
  error: string | null;
  actionError: string | null;
}

export const structureActions = [
  'delete',
  'duplicate',
  'group',
  'ungroup',
  'copy',
  'paste',
] as const;
export const insertTools = ['frame', 'rectangle', 'text'] as const;
export type StructureAction = (typeof structureActions)[number];
export type InsertTool = (typeof insertTools)[number];

export function canInsert(snapshot: EditorSnapshot) {
  return !insertCommandBlock(snapshot);
}

export interface InspectorSource {
  componentStyle?: InspectorRule['componentStyle'];
  file: string;
  digest: string;
  declarations: Record<string, string>;
  important?: string[];
  readOnly?: Record<string, string>;
  textEditable?: boolean;
  staticClasses?: string[];
  classNames?: string[];
  ruleOffset?: number;
  ruleLine?: number;
  insertionOffsets?: { base: number; media: { condition: string; offset: number }[] };
}

export interface CssDestination {
  rule: InspectorRule;
  source: InspectorSource;
}

export type InlineMigrationDestination =
  | { kind: 'existing'; rule: InspectorRule }
  | { kind: 'new'; file: string; selector?: string };

export type LayerDropPosition = 'before' | 'after' | 'inside';

export interface LayerMove {
  id: string;
  source: string;
  layers: Layer[];
  revision: Promise<string | undefined>;
}

export function canEditCanvasSelection(
  snapshot: EditorSnapshot,
  target: Selection | null,
): target is Selection {
  return (
    !!target &&
    !snapshot.selectionLocked &&
    snapshot.previewReady &&
    snapshot.connection === 'ready' &&
    snapshot.sourceReady &&
    !snapshot.saving &&
    !snapshot.interacting &&
    snapshot.selectedIds.length === 1 &&
    snapshot.selection?.sharedInstances === 1 &&
    snapshot.selection.instanceId === target.instanceId &&
    snapshot.selection.source === target.source
  );
}

export function layerPath(layers: Layer[], id: string): Layer[] | null {
  for (const layer of layers) {
    if (layer.instanceId === id) return [layer];
    const branch = layerPath(layer.children, id);
    if (branch) return [layer, ...branch];
  }
  return null;
}

/** The tag tree of a layer list: changes when a structural edit has rendered. */
export function layerShape(layers: Layer[]): string {
  return layers.map((layer) => layer.name + '(' + layerShape(layer.children) + ')').join(',');
}
