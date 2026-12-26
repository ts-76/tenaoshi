import { serve } from '@hono/node-server';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { runMcp } from '../../packages/cli/src/mcp.js';
import { createAnnotationRoutes } from '../../packages/server/src/annotation-routes.js';
import { AnnotationStore } from '../../packages/server/src/annotation-store.js';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';

const editorUrl = 'http://127.0.0.1:7777/__tenaoshi/';
const endpoint = 'http://127.0.0.1:7777/__tenaoshi/mcp';
const token = 'mcp-fixture-token';
const legacyHeader = 'existing-fixture-secret';
let home: string;
let directory: string;
let output: string[];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'tenaoshi-mcp-install-'));
  directory = join(home, 'project');
  mkdirSync(directory);
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubEnv('CODEX_HOME', join(home, 'custom-codex'));
  vi.stubEnv('COPILOT_HOME', join(home, 'custom-copilot'));
  vi.stubEnv('TENAOSHI_MCP_TOKEN', token);
  output = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

function run(args: string[], approve = vi.fn(async () => true)) {
  return runMcp(args, { approve, directory, print: (message) => output.push(message) });
}

const cases = [
  ['claude', 'project', 'project/.mcp.json', '${TENAOSHI_MCP_TOKEN}'],
  ['claude', 'user', '.claude.json', '${TENAOSHI_MCP_TOKEN}'],
  ['codex', 'project', 'project/.codex/config.toml', 'bearer_token_env_var = "TENAOSHI_MCP_TOKEN"'],
  ['codex', 'user', 'custom-codex/config.toml', 'bearer_token_env_var = "TENAOSHI_MCP_TOKEN"'],
  ['cursor', 'project', 'project/.cursor/mcp.json', '${env:TENAOSHI_MCP_TOKEN}'],
  ['cursor', 'user', '.cursor/mcp.json', '${env:TENAOSHI_MCP_TOKEN}'],
  ['vscode', 'project', 'project/.mcp.json', '${TENAOSHI_MCP_TOKEN}'],
  ['vscode', 'user', 'custom-copilot/mcp-config.json', '${TENAOSHI_MCP_TOKEN}'],
] as const;

test.each([
  ['wrapped', '{\n  "mcpServers": {\n    // shared\n    "other": {"command": "test"},\n  },\n}\n'],
  ['bare', '{\n  // shared\n  "other": {"command": "test"},\n}\n'],
])('Copilot preserves a %s shared project configuration', async (format, source) => {
  const shared = join(directory, '.github/mcp.json');
  mkdirSync(dirname(shared));
  writeFileSync(shared, source);
  const flags = ['--client', 'vscode', '--scope', 'project'];
  const url = ['--url', editorUrl];
  expect(await run(['install', ...flags, ...url])).toBe(true);
  const installed = readFileSync(shared, 'utf8');
  expect(installed).toContain('// shared');
  expect(installed).toContain('"other": {"command": "test"},');
  expect(installed).toContain('"tenaoshi"');
  expect(installed.includes('"mcpServers"')).toBe(format === 'wrapped');
  expect(existsSync(join(directory, '.mcp.json'))).toBe(false);

  vi.stubEnv('TENAOSHI_MCP_TOKEN', '');
  output.length = 0;
  expect(await run(['doctor', ...flags, ...url])).toBe(false);
  expect(output.join('\n')).toContain('Configuration: ' + shared);
  expect(output.join('\n')).toContain('Configuration: expected entry found.');
  expect(await run(['remove', ...flags])).toBe(true);
  expect(readFileSync(shared, 'utf8')).toBe(source);
});

test('Copilot prefers the local file and rechecks that choice after approval', async () => {
  const local = join(directory, '.mcp.json');
  const shared = join(directory, '.github/mcp.json');
  mkdirSync(dirname(shared));
  const original = '{"shared":{"command":"test"}}';
  writeFileSync(shared, original);
  const flags = ['--client', 'vscode', '--scope', 'project'];
  const install = ['install', ...flags, '--url', editorUrl];
  const addLocal = vi.fn(async () => {
    writeFileSync(local, '{"local":{"command":"test"}}');
    return true;
  });
  expect(await run(install, addLocal)).toBe(false);
  expect(output.join('\n')).toContain('active configuration file changed after preview');
  expect(readFileSync(shared, 'utf8')).toBe(original);
  expect(await run(install)).toBe(true);
  expect(readFileSync(local, 'utf8')).toContain('"tenaoshi"');
  expect(readFileSync(shared, 'utf8')).toBe(original);
});

test('Copilot removes the recorded shared entry after a local config takes precedence', async () => {
  const local = join(directory, '.mcp.json');
  const shared = join(directory, '.github/mcp.json');
  mkdirSync(dirname(shared));
  const original = '{"mcpServers":{"shared":{"command":"test"}}}';
  writeFileSync(shared, original);
  const flags = ['--client', 'vscode', '--scope', 'project'];
  expect(await run(['install', ...flags, '--url', editorUrl])).toBe(true);
  const installed = readFileSync(shared, 'utf8');
  const localConfig = '{"mcpServers":{"tenaoshi":{"command":"manual"},"local":{"command":"test"}}}';
  writeFileSync(local, localConfig);
  const remove = ['remove', ...flags];

  output.length = 0;
  const approved = vi.fn(async () => true);
  expect(await run([...remove, '--dry-run'], approved)).toBe(true);
  expect(approved).not.toHaveBeenCalled();
  expect(output.join('\n')).toContain('Configuration: ' + shared);
  expect(output.join('\n')).toContain('- mcpServers.tenaoshi');
  expect(
    await run(
      remove,
      vi.fn(async () => false),
    ),
  ).toBe(true);
  expect(readFileSync(shared, 'utf8')).toBe(installed);
  expect(readFileSync(local, 'utf8')).toBe(localConfig);

  const updateShared = vi.fn(async () => {
    writeFileSync(shared, installed.replace('"shared":', '"later":{"command":"new"},"shared":'));
    return true;
  });
  expect(await run(remove, updateShared)).toBe(false);
  expect(output.join('\n')).toContain('changed after preview');
  expect(await run(remove)).toBe(true);
  expect(readFileSync(local, 'utf8')).toBe(localConfig);
  expect(JSON.parse(readFileSync(shared, 'utf8'))).toEqual({
    mcpServers: { later: { command: 'new' }, shared: { command: 'test' } },
  });
});

test.each(cases)(
  '%s %s reviews, installs once and restores configuration',
  async (client, scope, relative, auth) => {
    const path = join(home, relative);
    mkdirSync(dirname(path), { recursive: true });
    const original =
      client === 'codex'
        ? `# Existing config\r\n[mcp_servers.other]\r\ncommand = "${legacyHeader}"`
        : client === 'cursor'
          ? `{\n  // existing config\n  "mcpServers": { "other": {"command": "${legacyHeader}"}, },\n}\n`
          : `{"mcpServers":{"other":{"command":"${legacyHeader}"}},"unrelated":true}\n`;
    writeFileSync(path, original, { mode: 0o640 });
    const flags = ['--client', client, '--scope', scope];
    const install = ['install', ...flags, '--url', editorUrl];
    const remove = ['remove', ...flags];
    const declined = vi.fn(async () => false);
    expect(await run([...install, '--dry-run'], declined)).toBe(true);
    expect(declined).not.toHaveBeenCalled();
    expect(await run(install, declined)).toBe(true);
    expect(declined).toHaveBeenCalledOnce();
    expect(readFileSync(path, 'utf8')).toBe(original);
    expect(existsSync(join(home, '.tenaoshi'))).toBe(false);

    expect(await run(install)).toBe(true);
    const installed = readFileSync(path, 'utf8');
    expect(installed).toContain(legacyHeader);
    expect(installed).toContain(endpoint);
    expect(installed).toContain(auth);
    expect(installed).not.toContain(token);
    expect(statSync(path).mode & 0o777).toBe(0o640);
    const transcript = output.join('\n');
    expect(transcript).toContain(path);
    expect(transcript).toContain('Scope: ' + scope);
    expect(transcript).toContain('Proposed configuration diff:');
    expect(transcript).not.toContain(legacyHeader);
    expect(transcript).not.toContain(token);

    const approve = vi.fn(async () => true);
    expect(await run(install, approve)).toBe(true);
    expect(approve).not.toHaveBeenCalled();
    expect(readFileSync(path, 'utf8')).toBe(installed);
    expect(await run(remove, declined)).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe(installed);
    expect(await run(remove)).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe(original);

    rmSync(path);
    expect(await run(install)).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(await run(remove)).toBe(true);
    expect(existsSync(path)).toBe(false);
  },
);

test.each(['codex', 'cursor'])('removal preserves unrelated edits to %s', async (client) => {
  const flags = ['--client', client, '--scope', 'user'];
  const path = join(home, client === 'codex' ? 'custom-codex/config.toml' : '.cursor/mcp.json');
  expect(await run(['install', ...flags, '--url', editorUrl])).toBe(true);
  const initial = readFileSync(path, 'utf8');
  const updated =
    client === 'codex'
      ? initial + '\n[mcp_servers.other]\ncommand = "test"\n'
      : initial.replace(
          '"tenaoshi":',
          '// preserve this comment\n    "other": {"command":"test"},\n    "tenaoshi":',
        );
  writeFileSync(path, updated);
  expect(await run(['remove', ...flags])).toBe(true);
  const restored = readFileSync(path, 'utf8');
  expect(restored).toContain('other');
  expect(restored).toContain('command');
  if (client === 'cursor') expect(restored).toContain('// preserve this comment');
  expect(restored).not.toContain(endpoint);
});

test('Cursor removal preserves a leading comment on the next server after unrelated edits', async () => {
  const flags = ['--client', 'cursor', '--scope', 'project'];
  const path = join(directory, '.cursor/mcp.json');
  mkdirSync(dirname(path));
  const original =
    '{\n  "mcpServers": {\n    // keep with other\n    "other": {"command": "test"},\n  },\n}\n';
  writeFileSync(path, original);
  expect(await run(['install', ...flags, '--url', editorUrl])).toBe(true);
  const installed = readFileSync(path, 'utf8');
  writeFileSync(path, installed.replace('"mcpServers"', '"newSetting": true,\n  "mcpServers"'));
  expect(await run(['remove', ...flags])).toBe(true);
  const next = readFileSync(path, 'utf8');
  expect(next).toContain('"newSetting": true,');
  expect(next).toContain('// keep with other\n    "other": {"command": "test"},');
  expect(next).not.toContain('"tenaoshi"');
});

test('removal recognizes a JSON entry after key reordering', async () => {
  const flags = ['--client', 'claude', '--scope', 'user'];
  const path = join(home, '.claude.json');
  const install = ['install', ...flags, '--url', editorUrl];
  expect(await run(install)).toBe(true);
  const { type, url, headers } = JSON.parse(readFileSync(path, 'utf8')).mcpServers.tenaoshi;
  writeFileSync(
    path,
    JSON.stringify({
      mcpServers: { other: { command: 'test' }, tenaoshi: { headers, url, type } },
    }),
  );
  const approve = vi.fn(async () => true);
  expect(await run(install, approve)).toBe(true);
  expect(approve).not.toHaveBeenCalled();
  expect(await run(['remove', ...flags])).toBe(true);
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
    mcpServers: { other: { command: 'test' } },
  });
});

test('refuses to replace or remove an edited entry', async () => {
  const flags = ['--client', 'claude', '--scope', 'user'];
  const path = join(home, '.claude.json');
  const install = ['install', ...flags, '--url', editorUrl];
  expect(await run(install)).toBe(true);
  const changed = readFileSync(path, 'utf8').replace(
    endpoint,
    'https://different.example/__tenaoshi/mcp',
  );
  writeFileSync(path, changed);
  expect(await run(['remove', ...flags])).toBe(false);
  expect(await run(install)).toBe(false);
  expect(readFileSync(path, 'utf8')).toBe(changed);
});

test('an identical manually installed entry does not gain a removal record', async () => {
  const flags = ['--client', 'claude', '--scope', 'user'];
  const path = join(home, '.claude.json');
  const original = JSON.stringify({
    mcpServers: {
      tenaoshi: {
        type: 'http',
        url: endpoint,
        headers: { Authorization: 'Bearer ${TENAOSHI_MCP_TOKEN}' },
      },
    },
  });
  writeFileSync(path, original);
  const approve = vi.fn(async () => true);
  expect(await run(['install', ...flags, '--url', editorUrl], approve)).toBe(true);
  expect(await run(['remove', ...flags], approve)).toBe(false);
  expect(approve).not.toHaveBeenCalled();
  expect(readFileSync(path, 'utf8')).toBe(original);
});

test('approval is invalidated by concurrent changes on install and remove', async () => {
  const flags = ['--client', 'claude', '--scope', 'user'];
  const path = join(home, '.claude.json');
  const install = ['install', ...flags, '--url', editorUrl];
  const other = '{"fromOtherProcess":true}';
  const changeFile = vi.fn(async () => {
    writeFileSync(path, other);
    return true;
  });
  expect(await run(install, changeFile)).toBe(false);
  expect(readFileSync(path, 'utf8')).toBe(other);
  expect(output.join('\n')).toContain('changed after preview');
  expect(await run(install)).toBe(true);
  expect(await run(['remove', ...flags], changeFile)).toBe(false);
  expect(readFileSync(path, 'utf8')).toBe(other);
});

test.each([
  '{"mcpServers": false}',
  '{"mcpServers": {}, "mcpServers": {}}',
  '{"mcpServers": {},}',
  '{"mcpServers": ',
])('unsupported Claude configuration %s gets manual steps without a write', async (source) => {
  const path = join(home, '.claude.json');
  writeFileSync(path, source);
  const approve = vi.fn(async () => true);
  expect(
    await run(['install', '--client', 'claude', '--scope', 'user', '--url', editorUrl], approve),
  ).toBe(false);
  expect(approve).not.toHaveBeenCalled();
  expect(output.join('\n')).toContain('configuration editor');
  expect(readFileSync(path, 'utf8')).toBe(source);
});

test('manual setup prints the endpoint and token variable, and rejects a credential in a URL', async () => {
  const approve = vi.fn(async () => true);
  const flags = ['install', '--client', 'manual', '--scope', 'user', '--url'];
  expect(await run([...flags, editorUrl], approve)).toBe(true);
  expect(approve).not.toHaveBeenCalled();
  expect(output.join('\n')).toContain('Streamable HTTP');
  expect(output.join('\n')).toContain(endpoint);
  expect(output.join('\n')).not.toContain(token);
  expect(existsSync(join(home, '.tenaoshi'))).toBe(false);
  const url = 'https://user:credential@example.com/__tenaoshi/mcp';
  expect(await run([...flags, url])).toBe(false);
  expect(output.join('\n')).not.toContain(url);
});

test.each(['codex', 'vscode'])(
  '%s doctor lists catalogs from a real authenticated Tenaoshi endpoint',
  async (client) => {
    const store = new AnnotationStore(directory, new MutationService(directory));
    const app = createAnnotationRoutes({ store, editorToken: 'editor-fixture', mcpToken: token });
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
    try {
      const port = await new Promise<number>((resolve, reject) => {
        server.once('listening', () => {
          const address = server.address();
          if (address && typeof address !== 'string') resolve(address.port);
          else reject(Error('No TCP address'));
        });
        server.once('error', reject);
      });
      const args = ['--client', client, '--scope', 'user', '--url', 'http://127.0.0.1:' + port];
      expect(await run(['install', ...args])).toBe(true);
      expect(await run(['doctor', ...args])).toBe(true);
      expect(output.join('\n')).toContain('Configuration: expected entry found.');
      for (const catalog of ['Tools', 'Resources', 'Prompts'])
        expect(output.join('\n')).toMatch(new RegExp(catalog + ': listed \\([1-9]'));
      expect(output.join('\n')).toContain('Elicitation observed: unverified.');
      expect(output.join('\n')).toContain('Elicitation documentation:');
      if (client === 'vscode') {
        expect(output.join('\n')).toContain('ask Copilot to call get_editor_context');
        expect(output.join('\n')).toContain('Use the Resources and Prompts results above');
        expect(output.join('\n')).not.toContain('check Tools, Resources and Prompts there');
      }
      expect(output.join('\n')).toContain('ask in chat');

      const code = `import './app.css';
export const App = () => <>
<button className="action">Save</button><button className="action">Delete</button>
</>;
`;
      writeFileSync(join(directory, 'App.jsx'), code);
      writeFileSync(join(directory, 'app.css'), '.action { color: red }');
      const note = store.create(
        'Restyle the Save button',
        { url: '/', x: 0, y: 0, viewportWidth: 800, viewportHeight: 600, source: 'App.jsx:3:1' },
        contentDigest(code),
      );
      const { batchId } = store.submit([note.id]);
      const name = 'confirm_edit_scope';
      const supportsForm = client === 'codex';
      async function call(id: number, continuation = {}) {
        const response = await fetch('http://127.0.0.1:' + port + '/__tenaoshi/mcp', {
          method: 'POST',
          headers: {
            authorization: 'Bearer ' + token,
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
            'Mcp-Protocol-Version': '2026-07-28',
            'Mcp-Method': 'tools/call',
            'Mcp-Name': name,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: {
              name,
              arguments: {
                batchId,
                annotationId: note.id,
                file: 'app.css',
                selector: '.action',
                media: null,
              },
              _meta: {
                'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                'io.modelcontextprotocol/clientCapabilities': supportsForm
                  ? { elicitation: { form: {} } }
                  : {},
              },
              ...continuation,
            },
          }),
        });
        return (await response.json()).result;
      }
      const initial = await call(1);
      const result = supportsForm
        ? await call(2, {
            requestState: initial.requestState,
            inputResponses: { choice: { action: 'accept', content: { scope: 'selected' } } },
          })
        : initial;
      const { elicitationCheck } = result.structuredContent;
      output.length = 0;
      expect(await run(['doctor', ...args, '--elicitation-check', elicitationCheck])).toBe(true);
      expect(output.join('\n')).toContain(
        supportsForm
          ? 'Elicitation observed: the server received a form response (accept).'
          : 'Elicitation observed: the tool asked the client to confirm the edit scope in chat.',
      );
      expect(output.join('\n')).not.toContain('Elicitation observed: unverified.');
      output.length = 0;
      expect(
        await run([
          'doctor',
          ...args,
          '--elicitation-check',
          '6fecede4-bc30-4dd6-95e4-07f4c5bfaa6b',
        ]),
      ).toBe(true);
      expect(output.join('\n')).toContain('Elicitation observed: unverified.');

      vi.stubEnv('TENAOSHI_MCP_TOKEN', 'wrong-fixture-token');
      output.length = 0;
      expect(await run(['doctor', ...args])).toBe(false);
      expect(output.join('\n')).toContain('authentication rejected');
      expect(output.join('\n')).not.toContain('wrong-fixture-token');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
