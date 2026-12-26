// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
/**
 * Staged Edits Buffer types for Tenaoshi Design Mode.
 * Enables in-memory style overrides with instant DOM preview,
 * before-and-after visual diffing, and batch disk commits.
 */
import type { ErrorReply } from './source-error.js';

export interface StagedPatch {
  sourceId: string;
  property: string;
  value: string;
  previousValue?: string;
  timestamp: number;
}

export interface StagedEditSet {
  patches: Map<string, StagedPatch[]>;
  createdAt: number;
}

export interface PreviewStyleMessage {
  type: 'tenaoshi:preview-style';
  sourceId: string;
  styles: Record<string, string>;
}

export interface ClearPreviewMessage {
  type: 'tenaoshi:clear-preview';
  sourceId?: string;
}

export interface BatchEditItem {
  file: string;
  line: number;
  column: number;
  hash?: string;
  selector?: string | null;
  change: {
    type: string;
    property?: string;
    value: any;
    batchSquashKey?: string;
    batchDescription?: string;
  };
}

export interface BatchEditMessage {
  type: 'batch-edit';
  batchId?: string;
  edits: BatchEditItem[];
}

export const MAX_STAGED_OPERATIONS = 40;
export const MAX_STAGED_FILES = 8;

export interface SourcePreviewFile {
  impact?: import('./annotations.js').AnnotationReviewGroup['css'];
  file: string;
  hunks: {
    beforeStart: number;
    afterStart: number;
    lines: { kind: 'context' | 'remove' | 'add'; text: string }[];
  }[];
}

export interface StagedConflict {
  draft: SourcePreviewFile[];
  external: SourcePreviewFile[];
  externalOmitted?: boolean;
  reason?: 'branch' | 'missing' | 'overlap' | 'unmatched' | 'dependency';
  file?: string;
}

export type SourcePreviewResult =
  | {
      success: true;
      files: SourcePreviewFile[];
      reviewId?: string;
      revisions?: { file: string; digest: string }[];
      conflict?: StagedConflict;
    }
  | ({ success: false } & ErrorReply);

export type SourcePreviewMessage = SourcePreviewResult & {
  type: 'source-preview';
  requestId: string;
};

/** Serialized into both preview bridges. A draft and a live drag own separate overrides. */
export function createPreviewOverrides() {
  type Value = { value: string; priority: string };
  const overrides = new WeakMap<
    { style?: CSSStyleDeclaration } | Element,
    Map<string, Map<string, { before: Value; applied: Value }>>
  >();
  const read = (style: CSSStyleDeclaration, property: string): Value => ({
    value: style.getPropertyValue(property),
    priority: style.getPropertyPriority(property),
  });
  const same = (a: Value, b: Value) => a.value === b.value && a.priority === b.priority;

  function applyStyle(
    element: { style: CSSStyleDeclaration },
    styles: Record<string, string>,
    channel = 'transient',
    preservePriority = false,
  ) {
    if (!element.style) return;
    const groups = overrides.get(element) ?? new Map();
    const properties = groups.get(channel) ?? new Map();
    overrides.set(element, groups);
    groups.set(channel, properties);
    for (const [name, value] of Object.entries(styles)) {
      const property = name.startsWith('--')
        ? name
        : name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
      const current = read(element.style, property);
      const previous = properties.get(property);
      // Hot reload or application code may have changed the declaration since our last preview.
      const before = previous && same(current, previous.applied) ? previous.before : current;
      const priority = preservePriority ? before.priority : '';
      if (current.value !== value || current.priority !== priority)
        element.style.setProperty(property, value, priority);
      properties.set(property, { before, applied: read(element.style, property) });
    }
  }

  function clearStyle(
    element: Element | { style: CSSStyleDeclaration },
    channel = 'transient',
    keep = false,
  ) {
    const groups = overrides.get(element);
    const properties = groups?.get(channel);
    if (!groups || !properties) return;
    const style = (element as HTMLElement | SVGElement).style;
    if (!keep)
      for (const [property, { before, applied }] of [...properties].reverse()) {
        if (same(read(style, property), applied))
          style.setProperty(property, before.value, before.priority);
      }
    groups.delete(channel);
    if (!groups.size) overrides.delete(element);
  }

  const texts = new Map<Element, { before: string; applied: string }>();

  function textInput(element: Element) {
    const tag = element.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea'
      ? (element as HTMLInputElement | HTMLTextAreaElement)
      : null;
  }

  function readText(element: Element) {
    return textInput(element)?.value ?? element.textContent ?? '';
  }

  function writeText(element: Element, value: string) {
    const input = textInput(element);
    if (input) input.value = value;
    else if (element.children.length === 0 && element.textContent !== value) {
      if (element.childNodes.length === 1 && element.firstChild?.nodeType === 3)
        element.firstChild.nodeValue = value;
      else element.textContent = value;
    }
  }

  function previewText(element: Element, value: string, previousValue?: string) {
    if (element.children.length) return;
    for (const target of texts.keys()) if (!target.isConnected) texts.delete(target);
    const current = previousValue ?? readText(element);
    const old = texts.get(element);
    const before = old && old.applied === current ? old.before : current;
    writeText(element, value);
    texts.set(element, { before, applied: readText(element) });
  }

  function clearText(keep = false) {
    if (!keep)
      for (const [element, { before, applied }] of texts) {
        if (element.isConnected && readText(element) === applied) writeText(element, before);
      }
    texts.clear();
  }

  return { applyStyle, clearStyle, writeText, previewText, clearText };
}
