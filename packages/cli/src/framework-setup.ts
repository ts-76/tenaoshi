import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { lstatSync, realpathSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { readProjectManifest } from '@tenaoshi/core';
import { readInitFile, type InitFile } from './init-files.js';
import { solidStartSetup } from './setup-solidstart.js';
import { kitSetup } from './setup-kit.js';
import { nuxtSetup } from './setup-nuxt.js';
import { nextSetup } from './setup-next.js';

type Change = { before: InitFile; bytes: Buffer };
import { requireStatic } from './static-config.js';
export function projectFiles(root: string) {
  const inputs = new Map<string, InitFile>();
  const changes: Change[] = [];
  function pathFor(file: string) {
    const path = resolve(root, file);
    requireStatic(path.startsWith(root + sep));
    for (let dir = dirname(path); dir !== root; dir = dirname(dir)) {
      const entry = lstatSync(dir, { throwIfNoEntry: false });
      requireStatic(!entry || entry.isDirectory());
    }
    return path;
  }
  function read(file: string) {
    const path = pathFor(file);
    const before = inputs.get(file) ?? readInitFile(path);
    inputs.set(file, before);
    const source = before.bytes.toString();
    requireStatic(
      before.bytes.equals(Buffer.from(source)) &&
        !source.includes('\0') &&
        !source.includes('\x1b') &&
        !/[\u202a-\u202e\u2066-\u2069]/.test(source),
    );
    return source;
  }
  function only(files: string[]) {
    const found = files.filter((file) => {
      read(file);
      return inputs.get(file)!.exists;
    });
    requireStatic(found.length === 1);
    return found[0];
  }
  function write(file: string, next: string) {
    const source = read(file);
    const before = inputs.get(file)!;
    requireStatic(realpathSync(dirname(before.path)) === dirname(before.path));
    if (next !== source) changes.push({ before, bytes: Buffer.from(next) });
  }
  return { read, write, only, inputs, changes };
}
export type SetupFiles = ReturnType<typeof projectFiles>;

function diff(root: string, { before, bytes }: Change) {
  const file = relative(root, before.path);
  const old = before.bytes.toString().split('\n');
  const next = bytes.toString().split('\n');
  let start = 0;
  while (start < old.length && old[start] === next[start]) start++;
  while (old.length > start && next.length > start && old.at(-1) === next.at(-1)) {
    old.pop();
    next.pop();
  }
  return [
    '--- ' + (before.exists ? 'a/' + file : '/dev/null'),
    '+++ b/' + file,
    '@@ line ' + (start + 1) + ' @@',
    ...old.slice(start).map((line) => '-' + line),
    ...next.slice(start).map((line) => '+' + line),
  ].join('\n');
}

export function frameworkPlan(directory: string) {
  const root = realpathSync(directory);
  const files = projectFiles(root);
  files.read('package.json');
  const { dependencies: deps } = readProjectManifest(join(root, 'package.json'));
  const targets = [
    ['next', nextSetup] as const,
    ['nuxt', nuxtSetup] as const,
    ['@sveltejs/kit', kitSetup] as const,
    ['@solidjs/start', solidStartSetup] as const,
  ].filter(([name]) => deps[name]);
  if (!targets.length) return;
  requireStatic(targets.length === 1);
  if (targets[0][0] === '@solidjs/start')
    requireStatic(/^[~^]?2\./.test(String(deps['@solidjs/start'])));
  targets[0][1](files);
  const { inputs, changes } = files;
  const hash = createHash('sha256')
    .update(
      JSON.stringify([
        root,
        [...inputs].map(([file, f]) => [file, f.exists, f.bytes.toString(), f.mode, f.dev, f.ino]),
        changes.map(({ before, bytes }) => [before.path, bytes.toString()]),
      ]),
    )
    .digest('hex');
  return {
    hash,
    entry: deps.next ? 'tenaoshi/next-loader' : 'tenaoshi/vite-plugin',
    changes,
    inputs: [...inputs.values()],
    message: changes.length
      ? stripVTControlCharacters(changes.map((c) => diff(root, c)).join('\n'))
      : 'Framework setup already present. Run tenaoshi doctor to review your app.',
  };
}
