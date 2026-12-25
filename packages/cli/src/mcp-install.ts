import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  constants,
  fstatSync,
  closeSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  configuredEntry,
  deleteEntry,
  entryLabel,
  insertEntry,
  McpConfigError,
  snippet,
  type target,
} from './mcp-config.js';

type Target = ReturnType<typeof target>;
type Snapshot = { source: string | null; mode: number };
type Receipt = {
  before: string;
  after: string;
  entry: string;
  offset: number;
  length: number;
  created: boolean;
  complete: boolean;
};

function sortObjectKeys(_key: string, value: unknown) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, (value as Record<string, unknown>)[key]]),
  );
}

function digest(value: unknown, orderKeys = false) {
  return createHash('sha256')
    .update(JSON.stringify(value, orderKeys ? sortObjectKeys : undefined))
    .digest('hex');
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function snapshot(path: string): Snapshot {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (missing(error)) return { source: null, mode: 0o600 };
    throw error;
  }
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile()) throw new McpConfigError('The configuration must be a regular file.');
    const bytes = readFileSync(fd);
    if (!isUtf8(bytes)) throw new McpConfigError('The configuration must be UTF-8.');
    return { source: bytes.toString(), mode: stats.mode & 0o777 };
  } finally {
    closeSync(fd);
  }
}

function checkSnapshot(path: string, previous: Snapshot) {
  if (!isDeepStrictEqual(snapshot(path), previous))
    throw new McpConfigError(
      'The file changed after preview. Run the command again to review the new diff.',
    );
}

function replace(path: string, previous: Snapshot, source: string | null) {
  if (source === null) {
    checkSnapshot(path, previous);
    unlinkSync(path);
    return;
  }
  const temporary = mkdtempSync(join(dirname(path), '.tenaoshi-mcp-'));
  const file = join(temporary, 'config');
  try {
    writeFileSync(file, source, { mode: 0o600, flag: 'wx' });
    chmodSync(file, previous.mode);
    checkSnapshot(path, previous);
    if (previous.source === null) linkSync(file, path);
    else renameSync(file, path);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function loadReceipt(source: string | null): Receipt | null {
  if (source === null) return null;
  const receipt = JSON.parse(source) as Receipt;
  if (
    !receipt ||
    ![receipt.before, receipt.after, receipt.entry].every(
      (value) => typeof value === 'string' && /^[\da-f]{64}$/.test(value),
    ) ||
    ![receipt.offset, receipt.length].every((value) => Number.isSafeInteger(value) && value >= 0) ||
    typeof receipt.created !== 'boolean' ||
    typeof receipt.complete !== 'boolean'
  )
    throw new McpConfigError('The Tenaoshi installation record is invalid.');
  return receipt;
}

function withLock(path: string, apply: () => void) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const lock = path + '.tenaoshi-lock';
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new McpConfigError('Another Tenaoshi command holds the configuration lock: ' + lock);
    throw error;
  }
  try {
    apply();
  } finally {
    rmdirSync(lock);
  }
}

function receiptPathFor(path: string) {
  return join(homedir(), '.tenaoshi', 'mcp-installs', digest(path) + '.json');
}

export function removalTarget(config: Target): Target {
  if (!config.alternatePath) return config;
  const recordedPath = [config.path, config.alternatePath].find((path) => {
    if (snapshot(receiptPathFor(path)).source === null) return false;
    return configuredEntry(config, snapshot(path).source) !== undefined;
  });
  return recordedPath ? { ...config, path: recordedPath } : config;
}

export function planInstall(config: Target, desired: object | null) {
  const previous = snapshot(config.path);
  const current = configuredEntry(config, previous.source);
  const receiptPath = receiptPathFor(config.path);

  if (desired !== null) {
    if (isDeepStrictEqual(current, desired)) return null;
    if (current !== undefined)
      throw new McpConfigError(
        'A different server named tenaoshi already exists. Review it manually.',
      );
    const { offset, text } = insertEntry(config, previous.source, desired);
    const source = previous.source ?? '';
    const next = source.slice(0, offset) + text + source.slice(offset);
    if (!isDeepStrictEqual(configuredEntry(config, next), desired))
      throw new McpConfigError('The proposed configuration could not be verified.');
    const receipt: Receipt = {
      before: digest(previous.source),
      after: digest(next),
      entry: digest(desired, !config.toml),
      offset,
      length: text.length,
      created: previous.source === null,
      complete: false,
    };
    return {
      diff: (config.toml
        ? snippet(config, desired)
        : entryLabel(config, previous.source) + ' = ' + JSON.stringify(desired, null, 2)
      )
        .split('\n')
        .map((line) => '+ ' + line)
        .join('\n'),
      apply() {
        withLock(config.path, () => {
          checkSnapshot(config.path, previous);
          mkdirSync(dirname(receiptPath), { recursive: true, mode: 0o700 });
          const old = snapshot(receiptPath);
          const pending = JSON.stringify(receipt);
          replace(receiptPath, old, pending);
          try {
            replace(config.path, previous, next);
          } catch (error) {
            if (snapshot(config.path).source !== next)
              replace(receiptPath, snapshot(receiptPath), old.source);
            throw error;
          }
          replace(
            receiptPath,
            snapshot(receiptPath),
            JSON.stringify({ ...receipt, complete: true }),
          );
        });
      },
    };
  }

  if (current === undefined || previous.source === null) return null;
  const record = snapshot(receiptPath);
  const receipt = loadReceipt(record.source);
  const exact = receipt?.after === digest(previous.source);
  if (
    !receipt ||
    (receipt.entry !== digest(current, !config.toml) && receipt.entry !== digest(current)) ||
    (!receipt.complete && !exact)
  )
    throw new McpConfigError(
      'This entry was not added by Tenaoshi or has changed. Review it manually.',
    );

  const source = previous.source;
  const next = exact
    ? receipt.created
      ? null
      : source.slice(0, receipt.offset) + source.slice(receipt.offset + receipt.length)
    : deleteEntry(config, source, current as object);
  if ((exact && digest(next) !== receipt.before) || configuredEntry(config, next) !== undefined)
    throw new McpConfigError('Restoring the configuration could not be verified.');
  return {
    diff:
      '- ' +
      entryLabel(config, source) +
      (next === null ? '\n- Remove the configuration file created by Tenaoshi.' : ''),
    apply() {
      withLock(config.path, () => {
        checkSnapshot(receiptPath, record);
        replace(config.path, previous, next);
        unlinkSync(receiptPath);
      });
    },
  };
}

export function readInstalledEntry(config: Target) {
  return configuredEntry(config, snapshot(config.path).source);
}
