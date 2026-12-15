import { randomUUID } from 'node:crypto';
import { inputRequired, type McpServer } from '@modelcontextprotocol/server';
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
const output = z.object({
  status: z.enum(['manual', 'accept', 'decline', 'cancel']),
  scope: scope.nullable(),
  message: z.string(),
  expectedDigest: z.string(),
});
function result(value: z.infer<typeof output>) {
  return {
    structuredContent: value,
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  };
}

// The HTTP transport constructs a new MCP server on every request. Keep
// bounded, single-use handles in the project route, never in client input.
export function createScopePrompt(store: AnnotationStore) {
  const pending = new Map<string, { key: string; expires: number }>();
  return (server: McpServer) =>
    server.registerTool(
      'confirm_edit_scope',
      {
        description:
          'Ask which scope to propose for a CSS rule from read_annotation_styles. Pass the exact file, selector and media (null for base). Never authorizes application.',
        annotations: { readOnlyHint: true, openWorldHint: false },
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
          'Choose a proposal scope for ' +
          JSON.stringify({ file, selector, media, layers: rule.layers }) +
          (rule.sharedSelector ? ' This rule also contains other selectors.' : '') +
          ' Impact is unverified. “selected” means isolate this element. “shared” means all matches of the entire rule. Application still requires editor approval.';
        const supported = form.safeParse(req.envelope).success;
        if (state !== undefined || req.inputResponses || req.droppedInputResponseKeys?.length) {
          if (!supported || !challenge || challenge.key !== key || Date.now() >= challenge.expires)
            throw Error('Invalid or stale scope request. Ask again.');
          const { choice } = z.strictObject({ choice: answer }).parse(req.inputResponses);
          return result({
            status: choice.action,
            expectedDigest,
            scope: choice.action === 'accept' ? choice.content.scope : null,
            message:
              choice.action === 'accept'
                ? 'Proposal only. If the scope cannot be isolated, report needs_review. Submit the diff for editor approval.'
                : 'Stop. Do not propose or apply this edit.',
          });
        }
        if (!supported)
          return result({
            status: 'manual',
            scope: null,
            expectedDigest,
            message: 'Ask the user in chat and wait for their choice. ' + question,
          });
        const requestState = randomUUID();
        if (pending.size >= 128) pending.delete(pending.keys().next().value!);
        pending.set(requestState, { key, expires: Date.now() + 600000 });
        return inputRequired({
          requestState,
          inputRequests: {
            choice: inputRequired.elicit({
              message: question,
              requestedSchema: z.object({ scope }),
            }),
          },
        });
      },
    );
}
