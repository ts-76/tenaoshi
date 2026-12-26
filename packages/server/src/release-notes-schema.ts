import { valid } from 'semver';
import { z } from 'zod';

const category = z.enum(['security', 'breaking', 'features', 'improvements', 'fixes']);
const text = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^\r\n]+$/);
const translation = z.strictObject({ en: text, ja: text });
const note = translation.extend({
  prs: z.array(z.number().int().positive()),
  feature: z.string().min(1).optional(),
  targets: z
    .array(z.enum(['vite', 'astro', 'next', 'tailwind', 'mcp']))
    .min(1)
    .optional(),
  migration: z.literal(true).optional(),
});
export const releaseVersions = z
  .array(
    z.strictObject({
      version: z.string().refine((version) => valid(version) === version),
      date: z.iso.date(),
      notes: z.partialRecord(category, z.array(note)),
    }),
  )
  .min(1)
  .superRefine((entries, context) => {
    const seen = new Set<string>();
    for (const entry of entries) {
      if (seen.has(entry.version)) {
        context.addIssue({ code: 'custom', message: `Duplicate release v${entry.version}.` });
      }
      if (!Object.values(entry.notes).some((items) => items.length > 0)) {
        context.addIssue({ code: 'custom', message: `Release v${entry.version} has no notes.` });
      }
      seen.add(entry.version);
    }
  });

export const releaseData = z.strictObject({
  headings: z.record(category, translation),
  releases: releaseVersions,
});
