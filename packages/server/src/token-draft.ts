import { z } from 'zod';

const key = z.string().min(1).max(512);
export const draftRows = z
  .array(
    z.strictObject({
      id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
      name: z.string().regex(/^--[A-Za-z_][\w-]{0,61}$/),
      level: z.enum(['primitive', 'semantic', 'component']),
      light: key,
      dark: key.optional(),
      merge: z.array(key).max(100).optional(),
    }),
  )
  .max(200);
export const tokenRevision = z.string().regex(/^[a-f0-9]{64}$/);
export const draftInput = z.strictObject({ revision: tokenRevision, tokens: draftRows });
export const planOutput = z.object({
  revision: tokenRevision,
  draft: draftRows,
  pending: z.boolean(),
  usage: z.number().nullable(),
  step: z.number().nullable(),
  limited: z.boolean(),
  skipped: z.number(),
  total: z.number(),
  entries: z.array(
    z.object({
      key: z.string(),
      category: z.string(),
      value: z.string(),
      suggested: z.string(),
      existing: z.array(z.string()),
      count: z.number(),
      example: z.string(),
      group: z.string().optional(),
      roles: z
        .array(z.object({ name: z.string(), count: z.number(), example: z.string() }))
        .optional(),
    }),
  ),
});

const count = z.int().nonnegative();
export const tokenHistory = z
  .array(
    z.strictObject({
      recordedAt: z.iso.datetime(),
      adoption: z
        .strictObject({ uses: count, candidates: count, templates: z.literal(true).optional() })
        .nullable()
        .optional(),
      health: z.int().min(0).max(100).nullable().optional(),
      tokens: count,
      findings: count.nullable(),
      covered: count.nullable(),
      total: count,
      variables: count,
    }),
  )
  .max(100);

const coverage = z.object({ covered: count, total: count, percent: z.number().nullable() });
const scanState = { limited: z.boolean(), skipped: count };
const location = { file: z.string(), line: count };
export const systemAuditOutput = z.object({
  ...scanState,
  revision: tokenRevision,
  usage: coverage,
  coverage: coverage.nullable(),
  health: z.number().nullable(),
  error: z.string().nullable(),
  accessibility: z.object({
    ...scanState,
    checked: count,
    unresolved: count,
    unresolvedSites: z
      .array(
        z.object({
          site: z.object({
            ...location,
            column: count,
            selector: z.string(),
            property: z.string(),
          }),
          reason: z.enum(['foreground', 'background', 'missing-background', 'background-image']),
        }),
      )
      .max(25),
    total: count,
    findings: z.array(
      z.object({
        site: z.object({
          ...location,
          column: count,
          selector: z.string(),
          property: z.string(),
          value: z.string(),
        }),
        issue: z.enum(['contrast', 'small-text']),
        actual: z.number(),
        threshold: z.number(),
      }),
    ),
  }),
});
export const designComponentsOutput = z.object({
  ...scanState,
  total: count,
  components: z.array(
    z.object({
      ...location,
      name: z.string(),
      uses: count,
      adoption: z
        .object({
          uses: count,
          candidates: count,
          percent: z.number().min(0).max(100).nullable(),
          limited: z.boolean(),
        })
        .optional(),
      duplicates: z.array(z.string()),
      fields: z.array(
        z.object({
          property: z.string(),
          prop: z.string().optional(),
          values: z.array(
            z.object({ label: z.string(), value: z.union([z.string(), z.number()]) }),
          ),
        }),
      ),
    }),
  ),
});

export const policyInput = z
  .strictObject({
    naming: z.enum(['any', 'kebab-case']),
    deprecated: z.record(z.string(), z.string()),
    exceptions: z.array(
      z.strictObject({
        token: z.string(),
        file: z.string(),
        property: z.string(),
        expires: z.string(),
        reason: z.string(),
      }),
    ),
  })
  .nullable()
  .optional();

export const brandsInput = z
  .strictObject({
    active: z.string().min(1).max(48),
    others: z
      .array(
        z.strictObject({
          name: z.string().min(1).max(48),
          tokens: draftRows,
          policy: policyInput.unwrap(),
        }),
      )
      .max(11),
  })
  .nullable()
  .optional();
