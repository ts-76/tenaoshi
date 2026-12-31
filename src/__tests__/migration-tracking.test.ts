import { test, expect } from 'vite-plus/test';
import {
  parseMigrationPlan,
  compareMigrationPlans,
} from '../../packages/token-discovery/src/migration-tracking.js';
const file = 'example.css';
const item = { kind: 'tokens', priority: 2, file, reviewed: true, count: 5 };
const plan = {
  kind: 'tenaoshi-migration-plan',
  version: 1,
  total: 1,
  limited: false,
  tasks: [item],
  rules: { version: 1, deprecated: { Old: 'New' } },
};
const before = parseMigrationPlan(plan);
const empty = parseMigrationPlan({ ...plan, tasks: [], total: 0 });
test('restore component rules and review marks only against matching evidence', () => {
  expect(before.rules).toEqual(plan.rules);
  expect(
    compareMigrationPlans(
      before,
      parseMigrationPlan({ ...plan, tasks: [{ ...item, reviewed: false }] }),
    ).reviewed,
  ).toHaveLength(1);
  const next = parseMigrationPlan({
    ...plan,
    total: 2,
    tasks: [
      { ...item, count: 2 },
      { ...item, file: 'other.css' },
    ],
  });
  const progress = compareMigrationPlans(before, next);
  expect(progress.changed).toEqual([next.tasks[0]]);
  expect(progress.added).toEqual([next.tasks[1]]);
  expect(progress.reviewed).toEqual([]);
  expect(compareMigrationPlans(before, empty).resolved).toEqual([item]);
});
test('missing tasks remain unverified after partial scans, changed rules, legacy imports or switching modes', () => {
  const legacy = parseMigrationPlan({ ...plan, rules: undefined });
  expect(compareMigrationPlans(legacy, empty).unverified).toEqual([item]);
  for (const current of [
    { ...empty, limited: true },
    { ...empty, rules: undefined },
    parseMigrationPlan({ ...plan, tasks: [{ ...item, kind: 'organize' }] }),
  ]) {
    const diff = compareMigrationPlans(before, current);
    expect(diff.resolved).toEqual([]);
    expect(diff.unverified).toEqual([item]);
  }
});
test('reject malformed plans and ambiguous task keys', () => {
  for (const bad of [
    null,
    {},
    { ...plan, version: 2 },
    { ...plan, total: 2 },
    { ...plan, total: 2, tasks: [item, item] },
    { ...plan, rules: {} },
    { ...plan, tasks: [{ ...item, reviewed: 'false' }] },
    { ...plan, tasks: [{ ...item, kind: 'replace' }] },
    { ...plan, tasks: Array(101).fill(item) },
  ])
    expect(() => parseMigrationPlan(bad)).toThrow();
});
