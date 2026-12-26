import { execFile } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname } from 'node:path';
import { diagnoseProject, type ProjectHealthReport } from '@tenaoshi/core';
import type { ProjectPaths } from './project-paths.js';
import { runningBuild } from './build-identity.js';

export function previewListening(port: number) {
  return new Promise<boolean>((resolve) => {
    const connection = createConnection({ host: 'localhost', port });
    const finish = (listening: boolean) => {
      connection.destroy();
      resolve(listening);
    };
    connection.setTimeout(1200, () => finish(false));
    connection.once('error', () => finish(false));
    connection.once('connect', () => finish(true));
  });
}

function gitStatus(root: string) {
  return new Promise<ProjectHealthReport['git']>((resolve) => {
    execFile(
      'git',
      ['rev-parse', '--is-inside-work-tree'],
      {
        cwd: root,
        timeout: 1500,
        windowsHide: true,
        env: { ...process.env, LC_ALL: 'C' },
      },
      (error, stdout, stderr) => {
        if (!error) resolve(stdout.trim() === 'true' ? 'worktree' : 'none');
        else resolve(stderr.includes('not a git repository') ? 'none' : 'unverified');
      },
    );
  });
}

function writeAccess(paths: ProjectPaths, selected?: string): ProjectHealthReport['writable'] {
  let targets = [paths.root];
  if (selected) {
    try {
      const file = paths.sourceFile(selected);
      targets = [file, dirname(file)];
    } catch {
      return 'unverified';
    }
  }
  try {
    for (const target of targets) {
      if (process.platform !== 'win32' && !(statSync(target).mode & 0o222)) return 'no';
      accessSync(target, constants.W_OK);
    }
    return 'yes';
  } catch {
    return 'no';
  }
}

export async function projectHealth(
  paths: ProjectPaths,
  ports: { editor: number; preview: number; hosted: boolean },
  selectedFile: string | undefined,
  mcpAvailable: boolean,
): Promise<ProjectHealthReport> {
  const [listening, git] = await Promise.all([
    ports.hosted ? true : previewListening(ports.preview),
    gitStatus(paths.root),
  ]);
  return {
    doctor: diagnoseProject(paths.root),
    editorPort: ports.editor,
    previewPort: ports.preview,
    previewListening: listening,
    writable: writeAccess(paths, selectedFile),
    git,
    mcpAvailable,
    version: runningBuild?.version,
    environment: {
      mode: ports.hosted ? 'hosted' : 'proxy',
      platform: process.platform,
      nodeMajor: Number(process.versions.node.split('.')[0]),
    },
  };
}
