import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  linkSync,
  lstatSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';

export interface InitFile {
  path: string;
  exists: boolean;
  bytes: Buffer;
  mode: number;
  dev?: number;
  ino?: number;
}

export function readInitFile(path: string): InitFile {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return { path, exists: false, bytes: Buffer.alloc(0), mode: 0o644 };
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 32 * 1024 * 1024)
    throw new Error('Expected a regular project file: ' + path);
  return {
    path,
    exists: true,
    bytes: readFileSync(path),
    mode: stat.mode,
    dev: stat.dev,
    ino: stat.ino,
  };
}

export function unchangedInitFile(expected: InitFile) {
  const actual = readInitFile(expected.path);
  return (
    actual.exists === expected.exists &&
    actual.mode === expected.mode &&
    actual.dev === expected.dev &&
    actual.ino === expected.ino &&
    actual.bytes.equals(expected.bytes)
  );
}

function replace(expected: InitFile, bytes: Buffer | undefined, mode = expected.mode) {
  if (!unchangedInitFile(expected)) throw new Error('Project file changed: ' + expected.path);
  if (bytes === undefined) {
    unlinkSync(expected.path);
    return;
  }
  const temporary = expected.path + '.' + randomUUID() + '.tmp';
  writeFileSync(temporary, bytes, { flag: 'wx', mode });
  try {
    if (expected.exists) chmodSync(temporary, mode & 0o777);
    if (!unchangedInitFile(expected)) throw new Error('Project file changed: ' + expected.path);
    if (expected.exists) renameSync(temporary, expected.path);
    else linkSync(temporary, expected.path);
  } finally {
    if (lstatSync(temporary, { throwIfNoEntry: false })) unlinkSync(temporary);
  }
}

export function writeInitFiles(changes: { before: InitFile; bytes: Buffer }[], verify: () => void) {
  const written: { before: InitFile; after: InitFile }[] = [];
  function rollback(error: unknown): never {
    const preserved: string[] = [];
    for (const { before, after } of written.reverse()) {
      try {
        replace(after, before.exists ? before.bytes : undefined, before.mode);
      } catch {
        preserved.push(before.path);
      }
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      preserved.length
        ? message + '\nReview files left in place: ' + preserved.join(', ')
        : message,
    );
  }

  function check() {
    for (const { after } of written) {
      if (!unchangedInitFile(after))
        throw new Error('Project file changed during installation: ' + after.path);
    }
  }
  try {
    verify();
    for (const { before } of changes)
      if (!unchangedInitFile(before)) throw new Error('Project file changed: ' + before.path);
    for (const { before, bytes } of changes) {
      if (before.exists && before.bytes.equals(bytes)) continue;
      replace(before, bytes);
      written.push({ before, after: readInitFile(before.path) });
    }

    check();
    return { check, rollback };
  } catch (error) {
    return rollback(error);
  }
}

export async function applyInitFiles(
  changes: { before: InitFile; bytes: Buffer }[],
  verify: () => void,
  install: () => Promise<void>,
) {
  const transaction = writeInitFiles(changes, verify);
  try {
    await install();
    transaction.check();
  } catch (error) {
    transaction.rollback(error);
  }
}
