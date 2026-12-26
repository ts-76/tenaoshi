import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { tokenVariable, type Client as ClientName } from './mcp-config.js';

type Print = (message: string) => void;

export async function checkEndpoint(url: URL, print: Print) {
  const token = process.env[tokenVariable];
  if (!token) {
    print('Endpoint: set ' + tokenVariable + ' in the diagnostic process environment first.');
    return false;
  }
  const deadline = AbortSignal.timeout(8000);
  let authenticationRejected = false;
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
    fetch: async (input, init) => {
      const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
      const response = await fetch(input, { ...init, redirect: 'error', signal });
      if (response.status === 401 || response.status === 403) authenticationRejected = true;
      return response;
    },
  });
  const client = new Client({ name: 'tenaoshi-doctor', version: '1.0.0' });
  try {
    await client.connect(transport, { timeout: 8000 });
    print('Endpoint: connected using the Tenaoshi diagnostic client.');
    const checks = [
      ['Tools', async () => (await client.listTools()).tools.length],
      ['Resources', async () => (await client.listResources()).resources.length],
      ['Prompts', async () => (await client.listPrompts()).prompts.length],
    ] as const;
    const results = await Promise.allSettled(checks.map(([, list]) => list()));
    results.forEach((result, index) => {
      const [label] = checks[index];
      print(
        label +
          (result.status === 'fulfilled'
            ? ': listed (' + result.value + ').'
            : ': listing failed.'),
      );
    });
    return results.every((result) => result.status === 'fulfilled');
  } catch {
    print(
      authenticationRejected
        ? 'Endpoint: authentication rejected. Check that both processes use the same ' +
            tokenVariable +
            '.'
        : 'Endpoint: could not connect. Check the editor URL and that Tenaoshi is running.',
    );
    return false;
  } finally {
    await client.close();
  }
}

const docs: Record<ClientName, string> = {
  claude:
    'Claude Code documents form support: https://code.claude.com/docs/en/mcp#respond-to-mcp-elicitation-requests',
  codex:
    'Codex documents form support in its App Server; the front end must handle it: https://learn.chatgpt.com/docs/app-server#mcp-server-elicitation-requests',
  cursor: 'Cursor documents elicitation support: https://cursor.com/changelog/page/15',
  vscode:
    'VS Code Copilot documents form support during an active turn: https://code.visualstudio.com/api/extension-guides/ai/mcp#elicitation',
  manual: 'Form support depends on the selected client.',
};

async function observedStatus(url: URL, check: string | undefined) {
  const token = process.env[tokenVariable];
  if (!token || !check || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(check))
    return null;
  const statusUrl = new URL(url.href);
  statusUrl.pathname += '/elicitation';
  statusUrl.searchParams.set('check', check);
  try {
    const response = await fetch(statusUrl, {
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { status?: unknown } | null;
    const status = body?.status;
    return status === 'manual' || status === 'accept' || status === 'decline' || status === 'cancel'
      ? status
      : null;
  } catch {
    return null;
  }
}

export async function printClientCheck(
  name: ClientName,
  url: URL,
  check: string | undefined,
  print: Print,
) {
  print('Elicitation documentation: ' + docs[name]);
  const status = await observedStatus(url, check);
  if (status === 'manual')
    print('Elicitation observed: that tool call used chat fallback (protocol or form capability).');
  else if (status)
    print('Elicitation observed: the server received a form response (' + status + ').');
  else
    print(
      check === undefined
        ? 'Elicitation observed: unverified. Supply the elicitationCheck from your client’s tool result.'
        : 'Elicitation observed: unverified. No matching result is available from this server.',
    );
  if (name === 'vscode') {
    print(
      'Client configuration loading: check in your Copilot session. Open the tool picker, enable tenaoshi, and ask Copilot to call get_editor_context.',
    );
    print(
      'Use the Resources and Prompts results above to check the endpoint catalogs. Copilot sessions do not show the MCP prompt picker or automatically list native resources in the editor resource browser.',
    );
  } else {
    print(
      'Client configuration loading: reload its MCP configuration and check Tools, Resources and Prompts there.',
    );
  }
  print(
    'For a queued annotation with an ambiguous CSS rule, call confirm_edit_scope in the client with the exact rule from read_annotation_styles. Check for a form in the client, then rerun doctor with --elicitation-check and the elicitationCheck from that tool result. Tenaoshi requires MCP 2026-07-28 and form capability.',
  );
  print(
    'If the form is unavailable, ask in chat whether to edit only the selected element or all matches of the rule and wait for an answer. On refusal or cancellation, report needs_review with a reason and no changes for that annotation.',
  );
}
