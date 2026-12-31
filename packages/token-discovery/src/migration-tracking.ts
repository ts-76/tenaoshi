import { parseComponentRules, type ComponentRules } from './component-rules.js';
import type { DesignMigrationTask } from './migration-planner.js';

type TrackedTask = DesignMigrationTask & { reviewed: boolean };
export type SavedMigrationPlan = {
  kind: 'tenaoshi-migration-plan';
  version: 1;
  rules?: ComponentRules;
  total: number;
  limited: boolean;
  tasks: TrackedTask[];
};
function invalid(): never {
  throw Error('Invalid migration plan.');
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function word(value: unknown) {
  if (typeof value !== 'string' || !value.length || value.length > 4096) invalid();
  return value;
}
function count(value: unknown, min = 0) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) invalid();
  return value;
}
function site(value: unknown) {
  if (!record(value)) invalid();
  return { file: word(value.file), line: count(value.line, 1), column: count(value.column, 1) };
}
function definition(value: unknown) {
  if (!record(value)) invalid();
  return { name: word(value.name), ...site(value) };
}
function task(value: unknown): TrackedTask {
  if (!record(value) || typeof value.reviewed !== 'boolean') invalid();
  const base = { count: count(value.count), reviewed: value.reviewed };
  const { kind, priority } = value;
  if (kind === 'organize' && priority === 2) return { ...base, kind, priority };
  if (kind === 'tokens' && priority === 2)
    return { ...base, kind, priority, file: word(value.file) };
  if (kind === 'replace' && priority === 1)
    return {
      ...base,
      kind,
      priority,
      component: definition(value.component),
      replacement: word(value.replacement),
      firstUse: site(value.firstUse),
    };
  if (
    kind === 'consolidate' &&
    priority === 3 &&
    typeof value.partialApi === 'boolean' &&
    typeof value.identicalBody === 'boolean'
  )
    return {
      ...base,
      kind,
      priority,
      left: definition(value.left),
      right: definition(value.right),
      partialApi: value.partialApi,
      identicalBody: value.identicalBody,
    };
  invalid();
}
function key(item: DesignMigrationTask) {
  switch (item.kind) {
    case 'organize':
      return item.kind;
    case 'tokens':
      return JSON.stringify([item.kind, item.file]);
    case 'replace':
      return JSON.stringify([item.kind, item.component.file, item.component.name]);
    case 'consolidate':
      return JSON.stringify([
        item.kind,
        item.left.file,
        item.left.name,
        item.right.file,
        item.right.name,
      ]);
  }
}

/** Import the original v1 download as well as v1 plans saved with component rules. */
export function parseMigrationPlan(input: unknown): SavedMigrationPlan {
  if (
    !record(input) ||
    input.kind !== 'tenaoshi-migration-plan' ||
    input.version !== 1 ||
    typeof input.limited !== 'boolean' ||
    !Array.isArray(input.tasks) ||
    input.tasks.length > 100
  )
    invalid();
  const total = count(input.total);
  const tasks = input.tasks.map(task);
  if (
    tasks.length !== Math.min(100, total) ||
    (!input.limited && total > 100) ||
    new Set(tasks.map(key)).size !== tasks.length
  )
    invalid();
  const rules = input.rules === undefined ? undefined : parseComponentRules(input.rules);
  return {
    kind: input.kind,
    version: input.version,
    limited: input.limited,
    total,
    tasks,
    ...(rules && { rules }),
  };
}

/** Retain review marks only when the evidence still matches. Never infer resolution from omitted or filtered results. */
export function compareMigrationPlans(previous: SavedMigrationPlan, current: SavedMigrationPlan) {
  const remaining = new Map(previous.tasks.map((t) => [key(t), t]));
  const added: TrackedTask[] = [],
    changed: TrackedTask[] = [],
    reviewed: TrackedTask[] = [],
    resolved: TrackedTask[] = [],
    unverified: TrackedTask[] = [];
  const comparable =
    previous.rules !== undefined &&
    JSON.stringify(previous.rules) === JSON.stringify(current.rules);
  for (const item of current.tasks) {
    const old = remaining.get(key(item));
    remaining.delete(key(item));
    if (!old) added.push(item);
    else if (
      JSON.stringify(task({ ...old, reviewed: false })) !==
      JSON.stringify(task({ ...item, reviewed: false }))
    )
      changed.push(item);
    else if (old.reviewed) reviewed.push(item);
  }
  for (const old of remaining.values()) {
    const modeChanged =
      (old.kind === 'organize' && current.tasks.some((t) => t.kind === 'tokens')) ||
      (old.kind === 'tokens' && current.tasks.some((t) => t.kind === 'organize'));
    if (
      current.limited ||
      previous.limited ||
      !comparable ||
      modeChanged ||
      (old.kind === 'consolidate' && old.partialApi)
    )
      unverified.push(old);
    else resolved.push(old);
  }
  return { added, changed, reviewed, resolved, unverified };
}
