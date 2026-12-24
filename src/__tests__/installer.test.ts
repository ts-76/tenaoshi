// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { describe, it, expect, beforeEach, afterEach } from 'vite-plus/test';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  detectAIEnvironments,
  getSkillsSourceDir,
  installSkills,
  promptOrInstallSkills,
} from '../../packages/cli/src/installer';

describe('Tenaoshi AI Skill Installer', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-install-test-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error on windows
    }
  });

  it('should locate valid skills source directory', () => {
    const srcDir = getSkillsSourceDir();
    expect(fs.existsSync(srcDir)).toBe(true);
    expect(fs.existsSync(path.join(srcDir, 'tenaoshi', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(srcDir, 'tenaoshi-component-segregator', 'SKILL.md'))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(srcDir, 'tenaoshi-setup', 'SKILL.md'))).toBe(true);
  });

  it('should detect various AI environments accurately', () => {
    const emptyDetect = detectAIEnvironments(tempDir);
    expect(emptyDetect.antigravity).toBe(false);
    expect(emptyDetect.claude).toBe(false);
    expect(emptyDetect.cursor).toBe(false);
    expect(emptyDetect.windsurf).toBe(false);
    expect(emptyDetect.copilot).toBe(false);

    // Create marker files
    fs.mkdirSync(path.join(tempDir, '.agents'), { recursive: true });
    fs.writeFileSync(path.join(tempDir, 'CLAUDE.md'), '# Claude Config');
    fs.writeFileSync(path.join(tempDir, '.cursorrules'), '# Cursor rules');
    fs.writeFileSync(path.join(tempDir, '.windsurfrules'), '# Windsurf rules');
    fs.mkdirSync(path.join(tempDir, '.github'), { recursive: true });
    fs.writeFileSync(path.join(tempDir, '.github', 'copilot-instructions.md'), '# Copilot');

    const detected = detectAIEnvironments(tempDir);
    expect(detected.antigravity).toBe(true);
    expect(detected.claude).toBe(true);
    expect(detected.cursor).toBe(true);
    expect(detected.windsurf).toBe(true);
    expect(detected.copilot).toBe(true);
  });

  it('should install all skills into .agents/skills/ in target project', () => {
    const res = installSkills(tempDir, { silent: true });
    expect(res.success).toBe(true);
    expect(res.installed.length).toBeGreaterThanOrEqual(3);

    const targetDir = path.join(tempDir, '.agents', 'skills');
    expect(fs.existsSync(path.join(targetDir, 'tenaoshi', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'tenaoshi-component-segregator', 'SKILL.md'))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(targetDir, 'tenaoshi-setup', 'SKILL.md'))).toBe(true);

    // Verify bundled progressive disclosure references and scripts
    expect(fs.existsSync(path.join(targetDir, 'tenaoshi', 'references', 'architecture.md'))).toBe(
      true,
    );
    expect(
      fs.existsSync(path.join(targetDir, 'tenaoshi', 'references', 'framework-adapters.md')),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(targetDir, 'tenaoshi', 'references', 'tailwind-rewriting.md')),
    ).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'tenaoshi', 'references', 'staged-edits.md'))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(targetDir, 'tenaoshi', 'scripts', 'query-components.mjs'))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(targetDir, 'tenaoshi', 'scripts', 'verify-setup.mjs'))).toBe(
      true,
    );
    // Test cases are for the skill's authors; they are not instructions for an agent.
    expect(fs.existsSync(path.join(targetDir, 'tenaoshi', 'evals'))).toBe(false);

    // Verify content of installed skill
    const content = fs.readFileSync(path.join(targetDir, 'tenaoshi', 'SKILL.md'), 'utf-8');
    expect(content).toContain('name: tenaoshi');
    expect(content).toContain('What Tenaoshi can save');
    expect(content).not.toContain('LWW');
  });

  it('should skip already installed skills unless force is true', () => {
    installSkills(tempDir, { silent: true });
    const res2 = installSkills(tempDir, { force: false, silent: true });
    expect(res2.installed.length).toBe(0);
    expect(res2.skipped.length).toBeGreaterThanOrEqual(3);

    const resForce = installSkills(tempDir, { force: true, silent: true });
    expect(resForce.installed.length).toBeGreaterThanOrEqual(3);
  });

  it('should install Cursor rule when Cursor environment is detected', () => {
    fs.writeFileSync(path.join(tempDir, '.cursorrules'), '# Cursor config');
    const res = installSkills(tempDir, { silent: true });
    expect(res.harnesses).toContain('Cursor');
    expect(fs.existsSync(path.join(tempDir, '.cursor', 'rules', 'tenaoshi.mdc'))).toBe(true);
  });

  it('should respect --no-skills flag in promptOrInstallSkills', async () => {
    const result = await promptOrInstallSkills(tempDir, ['node', 'cli.js', '--no-skills']);
    expect(result).toBe(false);
    expect(fs.existsSync(path.join(tempDir, '.agents', 'skills', 'tenaoshi', 'SKILL.md'))).toBe(
      false,
    );
  });

  it('should install immediately when --install-skills is provided', async () => {
    const result = await promptOrInstallSkills(tempDir, ['node', 'cli.js', '--install-skills']);
    expect(result).toBe(true);
    expect(fs.existsSync(path.join(tempDir, '.agents', 'skills', 'tenaoshi', 'SKILL.md'))).toBe(
      true,
    );
  });

  it('starting the editor never installs skills by itself; it only says how', async () => {
    const result = await promptOrInstallSkills(tempDir, ['node', 'cli.js', '5173']);
    expect(result).toBe(false);
    expect(fs.existsSync(path.join(tempDir, '.agents'))).toBe(false);
    expect(fs.existsSync(path.join(tempDir, '.claude'))).toBe(false);
  });

  it('installs into .claude/skills too when the project uses Claude Code, or on request', async () => {
    const plain = installSkills(tempDir, { silent: true });
    expect(
      plain.skillsDirs.map((dir) => path.relative(tempDir, dir).split(path.sep).join('/')),
    ).toEqual(['.agents/skills']);
    expect(fs.existsSync(path.join(tempDir, '.claude'))).toBe(false);

    await promptOrInstallSkills(tempDir, ['node', 'cli.js', 'install-skills', '--agent', 'claude']);
    expect(fs.existsSync(path.join(tempDir, '.claude', 'skills', 'tenaoshi', 'SKILL.md'))).toBe(
      true,
    );
    expect(
      fs.existsSync(
        path.join(tempDir, '.claude', 'skills', 'tenaoshi', 'scripts', 'query-components.mjs'),
      ),
    ).toBe(true);

    // With a Claude Code marker in the project, a plain install covers both folders.
    const detected = installSkills(tempDir, { silent: true, force: true });
    expect(detected.skillsDirs.length).toBe(2);
    expect(() => installSkills(tempDir, { silent: true, agent: 'nope' })).toThrow('Unknown agent');
  });

  it('a forced install replaces the folder, so files from an older version do not stay', () => {
    installSkills(tempDir, { silent: true });
    const stale = path.join(
      tempDir,
      '.agents',
      'skills',
      'tenaoshi',
      'scripts',
      'query-components.js',
    );
    fs.writeFileSync(stale, '// old version');
    installSkills(tempDir, { silent: true, force: true });
    expect(fs.existsSync(stale)).toBe(false);
  });

  it('every skill has a name that matches its folder and a description that says when to use it', () => {
    const srcDir = getSkillsSourceDir();
    for (const skill of ['tenaoshi', 'tenaoshi-component-segregator', 'tenaoshi-setup']) {
      const text = fs.readFileSync(path.join(srcDir, skill, 'SKILL.md'), 'utf-8');
      const frontmatter = text.split('---')[1];
      expect(frontmatter).toMatch(new RegExp('name: ' + skill + '\n'));
      expect(frontmatter).toMatch(/Use this skill when/);
      expect(text.split(/\r?\n/).length).toBeLessThan(500);
      // Links to bundled files must resolve.
      for (const link of text.matchAll(/\]\((references\/[^)]+)\)/g)) {
        expect(fs.existsSync(path.join(srcDir, skill, link[1]))).toBe(true);
      }
    }
  });

  it('should validate YAML frontmatter in all skill files', () => {
    const srcDir = getSkillsSourceDir();
    const skills = ['tenaoshi', 'tenaoshi-component-segregator', 'tenaoshi-setup'];

    for (const skill of skills) {
      const filePath = path.join(srcDir, skill, 'SKILL.md');
      const text = fs.readFileSync(filePath, 'utf-8');
      expect(text.startsWith('---')).toBe(true);
      expect(text).toMatch(/name:\s*[\w-]+/);
      expect(text).toMatch(/description:/);
    }
  });
});
