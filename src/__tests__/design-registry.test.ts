import { expect, test } from 'vite-plus/test';
import { editRegistry } from '../../packages/overlay/src/react-editor/registry.js';
const entry = { name: 'Ocean', savedAt: '2026-12-30T00:00:00Z', content: '{}' };
test('prevent registration collisions and enforce per-workspace bounds without evicting systems', () => {
  const saved = editRegistry([], { add: entry });
  for (const name of ['', ' ocean', 'ocean', 'Ｏｃｅａｎ', 'x'.repeat(65), 'A\nB'])
    expect(() => editRegistry(saved, { add: { ...entry, name } })).toThrow();
  expect(() => editRegistry([], { add: { ...entry, content: '界'.repeat(180000) } })).toThrow();
  expect(() =>
    editRegistry(
      Array.from({ length: 20 }, (_, i) => ({ ...entry, name: String(i) })),
      { add: entry },
    ),
  ).toThrow();
  expect(saved).toEqual([entry]);
});
test('remove only the reviewed registration even after another tab changes the collection', () => {
  const newer = { ...entry, savedAt: '2026-12-31T00:00:00Z' };
  const other = { ...entry, name: 'Sun' };
  expect(() => editRegistry([newer], { remove: entry })).toThrow();
  expect(() => editRegistry([{ ...entry, content: 'different' }], { remove: entry })).toThrow();
  expect(editRegistry([entry, other], { remove: entry })).toEqual([other]);
});

import {
  exportRegistry,
  restoreRegistry,
  organizeTokens,
  restoreProject,
  exportProject,
} from '../../packages/token-discovery/src/index.js';
const plan = organizeTokens([]);
const project = restoreProject(
  plan,
  exportProject(
    plan,
    [{ id: 'primary', level: 'primitive', name: '--main', light: 'custom:color:#ff0000' }],
    null,
    { active: 'Sun', others: [] },
  ).content,
);
test('transfer named projects with brands and reject incomplete, duplicate or oversized registries', () => {
  const systems = [
    { name: 'Ocean', project },
    { name: 'Sky', project },
  ];
  const file = exportRegistry(plan, systems);
  expect(restoreRegistry(plan, file.content)).toEqual(systems);
  const envelope = JSON.parse(file.content);
  for (const invalid of [
    { ...envelope, version: 2 },
    { ...envelope, systems: [] },
    { ...envelope, systems: [...systems, { name: 'ＳＫＹ', project }] },
    { ...envelope, systems: [...systems, { name: 'Invalid', project: {} }] },
    { ...envelope, systems: Array.from({ length: 21 }, (_, i) => ({ name: String(i), project })) },
  ]) {
    expect(() => restoreRegistry(plan, JSON.stringify(invalid))).toThrow();
  }
  expect(() => restoreRegistry(plan, ' '.repeat(2097152) + file.content)).toThrow();
});
test('commit imported registrations atomically and reject collisions with concurrent registrations', () => {
  const additions = ['Sun', 'Sky'].map((name) => ({ ...entry, name }));
  const current = [entry];
  expect(editRegistry(current, { imported: additions })).toEqual([...additions, entry]);
  expect(() => editRegistry(current, { imported: [entry, ...additions] })).toThrow();
  expect(current).toEqual([entry]);
});

import { compareRegistry } from '../../packages/token-discovery/src/index.js';
test('sync matches normalized names, distinguishes breaking changes and keeps local-only systems', () => {
  const original = { name: 'Ocean', project };
  const updated = structuredClone(project);
  updated.tokens[0].name = '--new-name';
  const local = [original, { name: 'Local', project }];
  const incoming = [
    { name: 'ＯＣＥＡＮ', project: updated },
    { name: 'Sun', project },
  ];
  const changes = compareRegistry(local, incoming);
  expect(changes.map((c) => c.status)).toEqual(['update', 'new']);
  expect(changes[0].previous).toBe(original);
  expect(changes[0].changes[0].breaking).toBe(true);
  expect(compareRegistry(incoming, incoming).map((c) => c.status)).toEqual([
    'unchanged',
    'unchanged',
  ]);
  expect(() => compareRegistry(local, [original, ...incoming])).toThrow();
  expect(() => compareRegistry([...local, ...incoming], incoming)).toThrow();
});
test('update at capacity preserves unrelated registrations and refuses a stale replacement', () => {
  const other = Array.from({ length: 19 }, (_, i) => ({ ...entry, name: 's' + i }));
  const changed = { ...entry, content: 'new' };
  const action = { imported: [changed], replace: [entry] };
  expect(editRegistry([...other, entry], action)).toEqual([changed, ...other]);
  expect(() => editRegistry([...other, { ...entry, savedAt: 'later' }], action)).toThrow(
    'Registry changed',
  );
  expect(() => editRegistry(other, action)).toThrow('Registry changed');
  expect(() => editRegistry([entry], { ...action, imported: [] })).toThrow('Registry changed');
});
