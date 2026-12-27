import { randomUUID } from 'node:crypto';
import type { inputRequired, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { AnnotationStore } from './annotation-store.js';

const target = z.strictObject({
  batchId: z.uuid(),
  annotationId: z.uuid(),
  file: z
    .string()
    .min(1)
    .max(2048)
    .regex(/\.css$/i),
  selector: z.string().min(1).max(512),
  media: z.string().max(512).nullable(),
});
const form = z.looseObject({
  'io.modelcontextprotocol/protocolVersion': z.literal('2026-07-28'),
  'io.modelcontextprotocol/clientCapabilities': z.looseObject({
    elicitation: z.looseObject({ form: z.object({}) }),
  }),
});
const scope = z.enum(['selected', 'shared']);
const fields = z.strictObject({ scope });
const answer = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('accept'), content: fields }),
  z.strictObject({ action: z.literal('decline') }),
  z.strictObject({ action: z.literal('cancel') }),
]);
const status = z.enum(['manual', 'accept', 'decline', 'cancel']);
const output = z.object({
  status,
  scope: scope.nullable(),
  message: z.string(),
  expectedDigest: z.string(),
  elicitationCheck: z.uuid(),
});

// The HTTP transport constructs a new MCP server on every request. Keep
// bounded, single-use handles in the project route, never in client input.
export function createScopePrompt(store: AnnotationStore) {
  const pending = new Map<string, { key: string; expires: number }>();
  const observations = new Map<string, { status: z.infer<typeof status>; expires: number }>();
  function result(value: Omit<z.infer<typeof output>, 'elicitationCheck'>) {
    const elicitationCheck = randomUUID();
    if (observations.size >= 128) observations.delete(observations.keys().next().value!);
    observations.set(elicitationCheck, { status: value.status, expires: Date.now() + 600000 });
    const observed = { ...value, elicitationCheck };
    return {
      structuredContent: observed,
      content: [{ type: 'text' as const, text: JSON.stringify(observed) }],
    };
  }

  const register = (server: McpServer, requireInput: typeof inputRequired) =>
    server.registerTool(
      'confirm_edit_scope',
      {
        description:
          'Ask which scope to propose for a CSS rule from read_annotation_styles. Pass the exact file, selector and media (null for base). Declining or cancelling records needs_review for this annotation only. Never authorizes application.',
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
        inputSchema: target,
        outputSchema: output,
      },
      (args, ctx) => {
        const { batchId, annotationId, file, selector, media } = args;
        const req = ctx.mcpReq;
        const state = req.requestState();
        const token = typeof state === 'string' ? state : '';
        const challenge = pending.get(token);
        if (challenge) pending.delete(token);
        const note = store.getBatch(batchId).annotations.find((n) => n.id === annotationId);
        if (!note || !['queued', 'running'].includes(note.status))
          throw Error('Select an open annotation.');
        const matches = store
          .readStyles(batchId, annotationId)
          .rules.filter((r) => r.file === file && r.selector === selector && r.media === media);
        if (matches.length !== 1)
          throw Error('Choose one unambiguous rule from read_annotation_styles.');
        const { expectedDigest } = store.readSource(batchId, file);
        const key = JSON.stringify([
          batchId,
          annotationId,
          file,
          selector,
          media,
          expectedDigest,
          note.sourceDigest,
        ]);
        const rule = matches[0];
        const question =
          'Choose a proposal scope for annotation ' +
          JSON.stringify({ id: annotationId, label: note.anchor.label, text: note.text }) +
          ' on CSS rule ' +
          JSON.stringify({ file, selector, media, layers: rule.layers }) +
          (rule.sharedSelector ? ' This rule also contains other selectors.' : '') +
          ' Impact is unverified. “selected” means isolate this element. “shared” means all matches of the entire rule. Application still requires editor approval.';
        const supported = form.safeParse(req.envelope).success;
        if (state !== undefined || req.inputResponses || req.droppedInputResponseKeys?.length) {
          if (!supported || !challenge || challenge.key !== key || Date.now() >= challenge.expires)
            throw Error('Invalid or stale scope request. Ask again.');
          const { choice } = z.strictObject({ choice: answer }).parse(req.inputResponses);
          if (choice.action !== 'accept') {
            store.report(batchId, [
              {
                id: annotationId,
                status: 'needs_review',
                message:
                  choice.action === 'decline'
                    ? 'The user declined the proposed CSS scope. No edit proposed.'
                    : 'The user cancelled the CSS scope request. No edit proposed.',
              },
            ]);
          }
          return result({
            status: choice.action,
            expectedDigest,
            scope: choice.action === 'accept' ? choice.content.scope : null,
            message:
              choice.action === 'accept'
                ? 'Proposal only. If the scope cannot be isolated, report needs_review. Submit the diff for editor approval.'
                : 'Recorded needs_review. Skip this annotation and continue with the others.',
          });
        }
        if (!supported)
          return result({
            status: 'manual',
            scope: null,
            expectedDigest,
            message:
              'Ask the user in chat and wait. On refusal or cancellation use report_annotation_results with needs_review and no changes for this annotation. ' +
              question,
          });
        const requestState = randomUUID();
        if (pending.size >= 128) pending.delete(pending.keys().next().value!);
        pending.set(requestState, { key, expires: Date.now() + 600000 });
        return requireInput({
          requestState,
          inputRequests: {
            choice: requireInput.elicit({
              message: question,
              requestedSchema: z.object({ scope }),
            }),
          },
        });
      },
    );

  return {
    register,
    observedStatus(check: string | undefined) {
      if (!check || !z.uuid().safeParse(check).success) return null;
      const observation = observations.get(check);
      return observation && Date.now() < observation.expires ? observation.status : null;
    },
  };
}
