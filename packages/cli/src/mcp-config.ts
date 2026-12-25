import { lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  applyEdits,
  createScanner,
  findNodeAtLocation,
  parseTree,
  SyntaxKind,
  type Node,
  type ParseError,
} from 'jsonc-parser';
import { parse as parseToml } from 'smol-toml';

export const tokenVariable = 'TENAOSHI_MCP_TOKEN';
export const clients = ['claude', 'codex', 'cursor', 'vscode', 'manual'] as const;
export type Client = (typeof clients)[number];
export type Scope = 'project' | 'user';

export class McpConfigError extends Error {}

export function endpoint(value: string): URL {
  const invalid = new McpConfigError(
    'Use the editor URL or MCP endpoint, with HTTPS or loopback HTTP and without credentials, query or fragment.',
  );
  // Check the input too: URL normalizes away empty credentials, query and fragment markers.
  if (!/^https?:\/\/[^/@?#\\\s]+(?:\/[^@?#\\\s]*)?$/i.test(value)) throw invalid;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid;
  }
  if (
    (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) ||
    !['/', '/__tenaoshi', '/__tenaoshi/', '/__tenaoshi/mcp'].includes(url.pathname)
  )
    throw invalid;
  return new URL('/__tenaoshi/mcp', url);
}

export function target(client: Exclude<Client, 'manual'>, scope: Scope, directory: string) {
  const home = homedir();
  const project = scope === 'project';
  const copilotProject = client === 'vscode' && project;
  const files = {
    claude: project ? resolve(directory, '.mcp.json') : resolve(home, '.claude.json'),
    codex: resolve(
      project ? resolve(directory, '.codex') : process.env.CODEX_HOME || resolve(home, '.codex'),
      'config.toml',
    ),
    cursor: resolve(project ? directory : home, '.cursor/mcp.json'),
    vscode: project
      ? resolve(directory, '.mcp.json')
      : resolve(process.env.COPILOT_HOME || resolve(home, '.copilot'), 'mcp-config.json'),
  };
  const preferred = files[client];
  const shared = resolve(directory, '.github/mcp.json');
  const useShared =
    copilotProject &&
    !lstatSync(preferred, { throwIfNoEntry: false }) &&
    lstatSync(shared, { throwIfNoEntry: false });
  return {
    path: useShared ? shared : preferred,
    alternatePath: copilotProject ? (useShared ? preferred : shared) : undefined,
    client,
    toml: client === 'codex',
    jsonc: client === 'cursor' || copilotProject,
    copilotProject,
  };
}

type Target = ReturnType<typeof target>;

export function entry(client: Client, url: URL) {
  if (client === 'codex') return { url: url.href, bearer_token_env_var: tokenVariable };
  const headers = {
    Authorization: 'Bearer ${' + (client === 'cursor' ? 'env:' : '') + tokenVariable + '}',
  };
  if (client === 'cursor') return { url: url.href, headers };
  return { type: 'http', url: url.href, headers };
}

function tomlBlock(value: object, newline: string) {
  return [
    '[mcp_servers.tenaoshi]',
    ...Object.entries(value).map(([key, field]) => `${key} = ${JSON.stringify(field)}`),
    '',
  ].join(newline);
}

export function snippet(config: Target, value: object) {
  if (config.toml) return tomlBlock(value, '\n').trimEnd();
  return JSON.stringify({ mcpServers: { tenaoshi: value } }, null, 2);
}

type ConfigObject = Record<string, unknown>;
function object(value: unknown): value is ConfigObject {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

function validateKeys(node: Node) {
  if (node.type === 'object') {
    const keys = new Set<string>();
    for (const property of node.children ?? []) {
      const [key, value] = property.children!;
      if (keys.has(key.value))
        throw new McpConfigError('The configuration has duplicate JSON keys.');
      keys.add(key.value);
      validateKeys(value);
    }
  } else if (node.type === 'array') {
    for (const child of node.children ?? []) validateKeys(child);
  }
}

function parseConfig(config: Target, source: string) {
  const key = config.toml ? 'mcp_servers' : 'mcpServers';
  let tree: Node | undefined;
  let data: unknown;
  try {
    if (config.toml) {
      data = parseToml(source);
    } else {
      const errors: ParseError[] = [];
      tree = parseTree(source, errors, {
        allowTrailingComma: config.jsonc,
        disallowComments: !config.jsonc,
      });
      if (errors.length || tree?.type !== 'object') throw Error();
      validateKeys(tree);
      // Read the selected entry from the tree below to avoid interpreting object keys as prototypes.
      data = undefined;
    }
  } catch {
    throw new McpConfigError(
      'The configuration has unsupported syntax. Check the format and use manual setup.',
    );
  }

  if (tree) {
    const wrapper = findNodeAtLocation(tree, [key]);
    const bare = config.copilotProject && !wrapper && Boolean(tree.children?.length);
    const servers = bare ? tree : wrapper;
    if (servers && servers.type !== 'object')
      throw new McpConfigError('The MCP server map must be an object.');
    const existing = servers && findNodeAtLocation(servers, ['tenaoshi']);
    return { tree, servers, existing, value: existing && jsonValue(existing) };
  }

  if (!object(data)) throw new McpConfigError('The configuration must be a TOML document.');
  const servers = data[key];
  if (servers !== undefined && !object(servers))
    throw new McpConfigError('The MCP server map must be a table.');
  const value = servers?.tenaoshi;
  return { data, value: object(value) ? { ...value } : value };
}

function jsonValue(node: Node): unknown {
  if (node.type === 'object')
    return Object.fromEntries(
      (node.children ?? []).map((property) => {
        const [key, value] = property.children!;
        return [key.value, jsonValue(value)];
      }),
    );
  if (node.type === 'array') return (node.children ?? []).map(jsonValue);
  return node.value;
}

export function configuredEntry(config: Target, source: string | null) {
  return source === null ? undefined : parseConfig(config, source).value;
}

function bareEntry(config: Target, source: string | null) {
  if (!config.copilotProject || source === null) return false;
  const { tree, servers } = parseConfig(config, source);
  return tree === servers;
}

export function entryLabel(config: Target, source: string | null) {
  if (config.toml) return '[mcp_servers.tenaoshi]';
  return bareEntry(config, source) ? 'tenaoshi' : 'mcpServers.tenaoshi';
}

export function insertEntry(config: Target, source: string | null, value: object) {
  const newline = source?.includes('\r\n') ? '\r\n' : '\n';
  if (config.toml) {
    const text = source ?? '';
    const prefix = text && !text.endsWith(newline) ? newline : '';
    return { offset: text.length, text: prefix + tomlBlock(value, newline) };
  }
  if (source === null) return { offset: 0, text: snippet(config, value) + newline };
  const { tree, servers } = parseConfig(config, source);
  const container = servers ?? tree!;
  const property = servers
    ? JSON.stringify({ tenaoshi: value }, null, 2).slice(2, -2)
    : snippet(config, value).slice(2, -2);
  const indentation = servers && servers !== tree ? '  ' : '';
  const text =
    newline +
    property
      .split('\n')
      .map((line) => indentation + line)
      .join(newline) +
    (container.children?.length ? ',' : '') +
    newline;
  return { offset: container.offset + 1, text };
}

export function deleteEntry(config: Target, source: string, value: object) {
  if (!config.toml) {
    const { existing, servers } = parseConfig(config, source);
    const property = existing?.parent;
    if (!property || !servers?.children)
      throw new McpConfigError('The installed JSON property could not be located.');

    const edits = [{ offset: property.offset, length: property.length, content: '' }];
    const scanner = createScanner(source, true);
    scanner.setPosition(property.offset + property.length);
    let separator = scanner.scan();
    if (separator !== SyntaxKind.CommaToken) {
      const previous = servers.children[servers.children.indexOf(property) - 1];
      if (previous) {
        scanner.setPosition(previous.offset + previous.length);
        separator = scanner.scan();
      }
    }
    if (separator === SyntaxKind.CommaToken)
      edits.push({ offset: scanner.getTokenOffset(), length: 1, content: '' });
    return applyEdits(source, edits);
  }
  // Remove an intact TOML block, then check that only this server disappeared. The
  // same text could also appear in an unrelated multiline string.
  const parsed = parseConfig(config, source).data!;
  const servers = parsed.mcp_servers as ConfigObject;
  delete servers.tenaoshi;
  for (const newline of ['\n', '\r\n']) {
    const block = tomlBlock(value, newline);
    const offset = source.lastIndexOf(block);
    if (offset < 0 || (offset > 0 && source[offset - 1] !== '\n')) continue;
    const next = source.slice(0, offset) + source.slice(offset + block.length);
    try {
      const remaining = parseToml(next);
      if (!Object.keys(servers).length && remaining.mcp_servers === undefined)
        delete parsed.mcp_servers;
      if (isDeepStrictEqual(parsed, remaining)) return next;
    } catch {
      // This occurrence was not a removable table.
    }
  }
  throw new McpConfigError(
    'The installed TOML block could not be removed safely. Review it manually.',
  );
}
