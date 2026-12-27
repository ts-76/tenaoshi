import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
assert.match(readFileSync(cli, 'utf8'), /^#!\/usr\/bin\/env node\n/);
if (process.platform !== 'win32') accessSync(cli, constants.X_OK);
const home = mkdtempSync(join(tmpdir(), 'tenaoshi-mcp-artifact-'));
try {
  const output = execFileSync(
    process.execPath,
    [
      cli,
      'mcp',
      'install',
      '--client',
      'cursor',
      '--scope',
      'user',
      '--url',
      'http://127.0.0.1:7777',
      '--dry-run',
    ],
    { cwd: home, env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: 'utf8' },
  );
  assert.match(output, /Proposed configuration diff/);
  assert.ok(output.includes('Bearer ${env:TENAOSHI_MCP_TOKEN}'));
  assert.ok(!existsSync(join(home, '.cursor')));
  console.log('PASS: the bundled CLI previews an MCP config without writing it.');
} finally {
  rmSync(home, { recursive: true, force: true });
}
