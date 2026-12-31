import { diffProjects } from './project-diff.js';
import { restoreProject, type DesignSystemProject } from './project.js';
import type { TokenPlan } from './organize.js';
import type { TokenFile } from './export.js';

export type RegisteredSystem = { name: string; project: DesignSystemProject };
export function registryKey(name: string) {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name !== name.trim() ||
    name.length > 64 ||
    /\p{Cc}/u.test(name)
  )
    throw Error('Invalid registry name.');
  return name.normalize('NFKC').toLowerCase();
}

export const registryByteLimit = 2 * 1024 * 1024;
function invalid(): never {
  throw Error('Invalid design system registry.');
}

/** Validate every entry against the receiving plan before making any available. */
export function restoreRegistry(plan: TokenPlan, content: string): RegisteredSystem[] {
  if (
    content.length > registryByteLimit ||
    new TextEncoder().encode(content).length > registryByteLimit
  )
    invalid();
  let data;
  try {
    data = JSON.parse(content);
  } catch {
    invalid();
  }
  if (
    data?.kind !== 'tenaoshi-design-registry' ||
    data.version !== 1 ||
    Object.keys(data).length !== 3 ||
    !Array.isArray(data.systems) ||
    !data.systems.length ||
    data.systems.length > 20
  )
    invalid();
  const seen = new Set<string>();
  return data.systems.map((row: RegisteredSystem) => {
    if (!row?.project || Object.keys(row).length !== 2) invalid();
    const key = registryKey(row.name);
    if (seen.has(key)) throw Error('Choose another registry name.');
    seen.add(key);
    return { name: row.name, project: restoreProject(plan, JSON.stringify(row.project)) };
  });
}

export function exportRegistry(plan: TokenPlan, systems: readonly RegisteredSystem[]): TokenFile {
  const envelope = { kind: 'tenaoshi-design-registry', version: 1, systems };
  const checked = restoreRegistry(plan, JSON.stringify(envelope));
  return {
    name: 'design-registry.json',
    content: JSON.stringify({ ...envelope, systems: checked }) + '\n',
  };
}

/** Compare validated registrations by normalized name. Local-only systems stay untouched. */
export function compareRegistry(
  local: readonly RegisteredSystem[],
  incoming: readonly RegisteredSystem[],
) {
  const index = new Map<string, RegisteredSystem>();
  for (const row of local) {
    const key = registryKey(row.name);
    if (index.has(key)) throw Error('Choose another registry name.');
    index.set(key, row);
  }
  const seen = new Set<string>();
  return incoming.map((row) => {
    const key = registryKey(row.name);
    if (seen.has(key)) throw Error('Choose another registry name.');
    seen.add(key);
    const previous = index.get(key);
    const changes = previous ? diffProjects(previous.project, row.project) : [];
    const status = !previous ? 'new' : changes.length ? 'update' : 'unchanged';
    return { ...row, previous, changes, status } as const;
  });
}
