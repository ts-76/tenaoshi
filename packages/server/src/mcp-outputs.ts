import { z } from 'zod';

const dimensions = z.object({ width: z.number(), height: z.number() });
const frame = z.object({ revision: z.uuid(), viewport: dimensions });
const selection = frame.extend({
  selectedIds: z.array(z.string()),
  count: z.number(),
  instanceId: z.string().nullable(),
});
const inspection = frame.extend({
  instanceId: z.string(),
  tag: z.string(),
  source: z.string(),
  rect: dimensions.extend({ x: z.number(), y: z.number() }).nullable(),
  styles: z
    .object({
      display: z.string(),
      width: z.string(),
      height: z.string(),
      position: z.string(),
      fontSize: z.string(),
      fontWeight: z.string(),
      color: z.string(),
      backgroundColor: z.string(),
    })
    .partial(),
});
const pending = z.object({
  projectId: z.string(),
  batches: z.array(
    z.object({ batchId: z.string(), createdAt: z.string(), annotationCount: z.number() }),
  ),
});
const batch = z.object({
  batchId: z.string(),
  createdAt: z.string(),
  proposedFiles: z.array(z.string()),
  annotations: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      status: z.enum(['queued', 'running', 'done', 'needs_review', 'applied']),
      anchor: z.object({
        url: z.string(),
        x: z.number(),
        y: z.number(),
        viewportWidth: z.number(),
        viewportHeight: z.number(),
        source: z.string().optional(),
        label: z.string().optional(),
        kind: z.literal('source').optional(),
      }),
      batchId: z.string().optional(),
      message: z.string().optional(),
      hasProposal: z.boolean().optional(),
      sourceDigest: z.string().optional(),
      cssApproval: z
        .object({ applied: z.number(), total: z.number(), rejected: z.number() })
        .optional(),
    }),
  ),
});
const hunk = z.object({
  beforeStart: z.number(),
  afterStart: z.number(),
  lines: z.array(z.object({ kind: z.enum(['context', 'add', 'remove']), text: z.string() })),
});

const measurement = frame.extend({ baselineId: z.uuid(), instanceId: z.string() });
const searchResult = z.object({ truncated: z.boolean(), skipped: z.number() });
const location = z.object({ name: z.string(), file: z.string(), line: z.number() });
export const outputs = {
  diagnose_responsive: frame.extend({
    results: z.array(
      z.object({
        width: z.number().int(),
        measuredAtMs: z
          .number()
          .int()
          .nonnegative()
          .nullable()
          .describe(
            'Snapshot time in milliseconds since frame navigation. Later changes are not observed.',
          ),
        overflowPx: z.number().int().nonnegative().nullable(),
        reason: z.enum(['timeout', 'navigation', 'width', 'http', 'unavailable']).nullable(),
      }),
    ),
  }),
  search_design_tokens: searchResult.extend({
    items: z.array(location.extend({ value: z.string(), scope: z.string(), theme: z.boolean() })),
  }),
  search_components: searchResult.extend({
    items: z.array(
      location.extend({
        column: z.number(),
        exportType: z.enum(['named', 'default', 'local', 'anonymous', 'sfc', 'html']),
        exportName: z.string().nullable().optional(),
      }),
    ),
  }),
  measure_selection: measurement.extend({ values: z.record(z.string(), z.string()) }),
  verify_selection: measurement.extend({
    passed: z.boolean(),
    visualChanges: z.array(
      z.object({
        metric: z
          .enum(['contrastRatio', 'overflowX', 'overflowY', 'siblingOverlapArea'])
          .describe(
            'Contrast is an sRGB approximation. Clipping out-of-gamut colors can give distinct colors the same ratio. Overflow measures the visible excess of scroll extent over client size in px. Overhang outside the scroll extent, such as some negative start margins, is excluded.',
          ),
        before: z.number().nullable(),
        after: z.number().nullable(),
        delta: z.number().nullable(),
        status: z.enum(['unavailable', 'unchanged', 'improved', 'regressed']),
      }),
    ),
    reason: z.enum(['target', 'viewport', 'page']).nullable(),
    rows: z.array(
      z.object({
        property: z.string(),
        before: z.string().nullable(),
        after: z.string().nullable(),
        expected: z.string().nullable(),
        status: z.enum(['pass', 'fail', 'unavailable']),
      }),
    ),
  }),
  apply_permitted_token: z.object({ applied: z.literal(true) }),
  get_editor_context: pending.extend({
    sharing: z.enum(['off', 'shared', 'multiple']),
    preview: selection.extend({ primary: inspection.nullable() }).nullable(),
  }),
  compare_selected_styles: frame.extend({
    baselineId: z.string(),
    selectedIds: z.array(z.string()),
    properties: z.array(z.string()),
    differences: z.array(z.object({ property: z.string(), values: z.array(z.string()) })),
  }),
  get_selection: selection,
  get_tree: frame.extend({
    nodes: z.array(
      z.object({ instanceId: z.string(), parentId: z.string().nullable(), tag: z.string() }),
    ),
    truncated: z.boolean(),
  }),
  inspect_element: inspection,
  inspect_css_property: frame.extend({
    instanceId: z.string(),
    property: z.string(),
    computed: z.string(),
    uncertain: z.boolean(),
    winnerIndex: z.number().int().nonnegative().nullable(),
    candidates: z.array(
      z.object({
        property: z.string(),
        value: z.string(),
        important: z.boolean(),
        selector: z.string(),
        file: z.string(),
        inline: z.boolean(),
        conditions: z.array(z.string()),
        layer: z.string().optional(),
        status: z.enum(['Applied', 'Inactive', 'Overridden', 'Unknown']),
        reason: z.string().optional(),
        specificity: z.string().optional(),
      }),
    ),
  }),
  capture_screenshot: frame.extend({ capturedAt: z.number() }),
  list_annotation_batches: pending,
  get_annotation_batch: batch,
  begin_annotation_batch: batch,
  read_annotation_styles: z.object({
    viewportWidth: z.number(),
    truncated: z.boolean(),
    layerOrderHint: z.string().optional(),
    rules: z.array(
      z.object({
        file: z.string(),
        selector: z.string(),
        sharedSelector: z.boolean(),
        layers: z.array(z.string()).optional(),
        media: z.string().nullable(),
        declarations: z.array(z.string()),
      }),
    ),
  }),
  read_annotation_source: z.object({
    file: z.string(),
    content: z.string(),
    expectedDigest: z.string(),
  }),
  propose_jsx_edit: batch.extend({
    files: z.array(z.object({ file: z.string(), hunks: z.array(hunk) })),
  }),
  report_annotation_results: batch,
};
