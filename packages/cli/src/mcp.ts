import { createInterface } from 'node:readline/promises';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import {
  clients,
  endpoint,
  entry,
  McpConfigError,
  snippet,
  target,
  tokenVariable,
  type Client,
} from './mcp-config.js';
import { planInstall, readInstalledEntry, removalTarget } from './mcp-install.js';

const help = `Usage:
  tenaoshi mcp install --client <name> --scope <scope> --url <editor-url> [--dry-run]
  tenaoshi mcp remove --client <name> --scope <scope> [--dry-run]
  tenaoshi mcp doctor --client <name> --scope <scope> --url <editor-url> [--elicitation-check <id>]

Clients: claude (Claude Code), codex, cursor, vscode (VS Code Copilot), manual.
Scopes: project (current directory), user (all projects for the current user).
Use an editor URL such as http://127.0.0.1:7777. The token comes from ${tokenVariable}.
Install and remove show the proposed change and require an interactive y/yes to write.
Use --dry-run to review without writing. With manual, choose the same scope in your client.`;

async function confirm() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  const abort = new AbortController();
  readline.once('close', () => abort.abort());
  readline.once('SIGINT', () => abort.abort());
  try {
    return /^y(es)?$/i.test(
      (
        await readline.question('Apply this change? [y/N] ', {
          signal: abort.signal,
        })
      ).trim(),
    );
  } catch {
    return false;
  } finally {
    readline.close();
  }
}

function manualSteps(url: URL, config: ReturnType<typeof target> | undefined, print: Print) {
  print(`In your client, register a Streamable HTTP server named tenaoshi for ${url.href}.`);
  print(
    `Set ${tokenVariable} in both the editor and client environments. Configure its Authorization header as Bearer using the client's environment reference or secret storage.`,
  );
  if (config)
    print(
      'Merge the following server definition using your client’s configuration editor:\n' +
        snippet(config, entry(config.client, url)),
    );
}

type Print = (message: string) => void;

export async function runMcp(
  args: string[],
  { print = console.log, approve = confirm, directory = process.cwd() } = {},
) {
  const [command, ...options] = args;
  if (!command || args.includes('--help') || args.includes('-h')) {
    print(help);
    return true;
  }
  let values;
  try {
    values = parseArgs({
      args: options,
      options: {
        client: { type: 'string' },
        scope: { type: 'string' },
        url: { type: 'string' },
        'dry-run': { type: 'boolean' },
        'elicitation-check': { type: 'string' },
      },
    }).values;
  } catch {
    print(help);
    return false;
  }
  const client = clients.find((item): item is Client => values.client === item);
  const scope = values.scope;
  const remove = command === 'remove';
  const doctor = command === 'doctor';
  if (
    (!remove && !doctor && command !== 'install') ||
    !client ||
    (scope !== 'project' && scope !== 'user') ||
    (remove ? values.url !== undefined : !values.url) ||
    (doctor && values['dry-run']) ||
    (!doctor && values['elicitation-check'] !== undefined)
  ) {
    print(help);
    return false;
  }

  let config: ReturnType<typeof target> | undefined;
  let url: URL | undefined;
  try {
    url = values.url === undefined ? undefined : endpoint(values.url);
    config = client === 'manual' ? undefined : target(client, scope, directory);
    if (remove && config) config = removalTarget(config);
    print(
      `Client: ${client} | Scope: ${scope} | Configuration: ${config?.path ?? 'managed in your client'}`,
    );
    if (url) print('Endpoint: ' + url.href);

    if (doctor) {
      const { checkEndpoint, printClientCheck } = await import('./mcp-doctor.js');
      let matches = true;
      if (config) {
        try {
          matches = isDeepStrictEqual(readInstalledEntry(config), entry(client, url!));
          print(
            matches
              ? 'Configuration: expected entry found.'
              : 'Configuration: expected entry not found. Review mcp install.',
          );
        } catch {
          matches = false;
          print('Configuration: could not read the selected file. Review it manually.');
          manualSteps(url!, config, print);
        }
      }
      const connected = await checkEndpoint(url!, print);
      await printClientCheck(client, url!, values['elicitation-check'], print);
      return matches && connected;
    }

    if (!config) {
      if (url) manualSteps(url, undefined, print);
      else print('Remove the tenaoshi server you added in your client’s configuration editor.');
      return true;
    }

    const plan = planInstall(config, url ? entry(client, url) : null);
    if (!plan) {
      print(
        remove
          ? 'The tenaoshi entry is already absent.'
          : 'The expected entry is already installed.',
      );
      return true;
    }

    print('Proposed configuration diff:\n' + plan.diff);
    if (values['dry-run']) return true;
    if (!(await approve())) {
      print('No changes applied. Run interactively and answer y to apply the displayed diff.');
      return true;
    }
    if (!remove && target(config.client, scope, directory).path !== config.path)
      throw new McpConfigError(
        'The active configuration file changed after preview. Run the command again to review the new diff.',
      );
    plan.apply();
    print(
      remove
        ? 'Removed the Tenaoshi entry.'
        : `Installed. Set ${tokenVariable} in the editor and client environments, then reload the client’s MCP configuration.`,
    );
    return true;
  } catch (error) {
    print(
      error instanceof McpConfigError
        ? error.message
        : 'Could not update or read the selected MCP configuration.',
    );
    if (url) manualSteps(url, config, print);
    return false;
  }
}
