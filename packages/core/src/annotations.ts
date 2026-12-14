export interface AnnotationAnchor {
  url: string;
  x: number;
  y: number;
  viewportWidth: number;
  viewportHeight: number;
  source?: string;
  label?: string;
  kind?: 'source';
}

export interface InlineStyleReference {
  file: string;
  line: number;
  column: number;
  digest: string;
  issue?: number;
}

export interface InlineStyleFinding extends InlineStyleReference {
  element: string;
  preview: string;
  issues: Array<
    | { kind: 'color' | 'spacing' | 'duplicate'; property: string; value: string }
    | { kind: 'repeated'; property: string; values: string[] }
  >;
}

export interface InlineStyleScan {
  items: InlineStyleFinding[];
  skipped: number;
  limited: boolean;
}

export type AnnotationViewport = Pick<AnnotationAnchor, 'url' | 'viewportWidth' | 'viewportHeight'>;

export type AnnotationStatus = 'draft' | 'queued' | 'running' | 'done' | 'needs_review' | 'applied';

export interface Annotation {
  id: string;
  text: string;
  anchor: AnnotationAnchor;
  status: AnnotationStatus;
  batchId?: string;
  message?: string;
  hasProposal?: boolean;
  cssApproval?: { applied: number; total: number; rejected: number };
  sourceDigest?: string;
}

export interface AnnotationReviewGroup {
  cssPart?: { label: string; owner: string; canReject: boolean };
  together?: string;
  canReject?: boolean;
  previewReason?: 'jsx' | 'css' | 'files';
  jsx?: {
    source: string;
    nextStamp: string;
    viteStampDigest: string;
    tag: string;
    className: string | null;
    self: boolean;
    items: {
      index: number;
      tag: string;
      className: string | null;
      before: string;
      after: string;
    }[];
  };
  css?: {
    file: string;
    selector: string;
    property: string;
    before: string;
    after: string;
    important: boolean;
  };
  id: string;
  files: import('./staged-edits.js').SourcePreviewFile[];
  error?: string;
}

export interface AnnotationFileChange {
  /** Only for changes independent of all other annotations. */
  annotationId?: string;
  file: string;
  expectedDigest: string;
  content: string;
}

export interface AnnotationResult {
  id: string;
  status: 'done' | 'needs_review';
  message: string;
}

export interface AnnotationBatch {
  id: string;
  createdAt: string;
  annotations: Annotation[];
  changes?: AnnotationFileChange[];
}
