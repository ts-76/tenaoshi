#!/usr/bin/env node
// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import packageInfo from '../../../package.json' with { type: 'json' };
const VERSION = packageInfo.version;

export {
  promptOrInstallSkills,
  installSkills,
  detectAIEnvironments,
  getSkillsSourceDir,
} from './installer.js';
export type { AIEnvironmentInfo, InstallOptions, InstallResult } from './installer.js';

const args = process.argv.slice(2);
if (args[0] === 'mcp' && !args.includes('--version') && !args.includes('-v')) {
  const { runMcp } = await import('./mcp.js');
  if (!(await runMcp(args.slice(1)))) process.exitCode = 1;
} else if (args.includes('--help') || args.includes('-h')) {
  console.log(`Tenaoshi ${VERSION} — Code-native visual editor

Usage: tenaoshi [target-port]            Start the editor for the dev server on that port.
                                      With no port, Tenaoshi looks for the dev server.
       tenaoshi doctor [app-directory]   Check local setup without starting a server.
       tenaoshi init [app-directory]     Review dependencies and configure a supported app interactively.
       tenaoshi playground               Try editing in a temporary sample project.
       tenaoshi update [app-directory] [--check | --dry-run [--to <version>] | --to <version> | --rollback <id>]
       tenaoshi setup [--apply <hash>]   Preview a Vite or Astro config change or apply the reviewed diff.
       tenaoshi install-skills [options] Copy the Tenaoshi skills for AI coding agents into this project.
       tenaoshi mcp --help              Install, remove or diagnose an AI client's MCP connection.

Options:
  -h, --help        Show this help and exit
  -v, --version     Show the package version and exit
  --agent <name>    With install-skills: agents (.agents/skills), claude (.claude/skills) or all.
                    Default: .agents/skills, and .claude/skills when the project uses Claude Code.
  --no-skills       Do not print the skills tip at start

PORT sets the editor port. Project settings are read from tenaoshi.config.json.`);
} else if (args.includes('--version') || args.includes('-v')) {
  console.log(VERSION);
} else if (args[0] === 'init') {
  if (args.length > 2 || args[1]?.startsWith('-')) {
    console.error('Usage: tenaoshi init [app-directory]');
    process.exitCode = 1;
  } else {
    const { init } = await import('./init.js');
    if (!(await init(args[1] ?? process.cwd(), VERSION))) process.exitCode = 1;
  }
} else if (args[0] === 'playground') {
  if (args.length !== 1) {
    console.error('Usage: tenaoshi playground');
    process.exitCode = 1;
  } else {
    const { playground } = await import('./playground.js');
    await playground();
  }
} else if (args[0] === 'update') {
  const { update } = await import('./update.js');
  if (!(await update(args.slice(1)))) process.exitCode = 1;
} else if (args[0] === 'setup') {
  const { setup } = await import('./setup.js');
  if (args.length !== 1 && (args.length !== 3 || args[1] !== '--apply' || !args[2])) {
    console.error('Usage: tenaoshi setup [--apply <hash>]');
    process.exitCode = 1;
  } else {
    const { ok, message } = setup(process.cwd(), args[2]);
    console.log(message);
    if (!ok) process.exitCode = 1;
  }
} else if (args[0] === 'doctor') {
  const { diagnose } = await import('./doctor.js');
  const { status, message } = diagnose(args[1] ?? process.cwd());
  console.log(`[Tenaoshi] ${status}: ${message}`);
  if (status !== 'configured') process.exitCode = 1;
} else {
  await import('./start.js');
}
