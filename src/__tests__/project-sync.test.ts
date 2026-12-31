import { expect, test } from 'vite-plus/test';
import { organizeTokens, type DraftToken } from '../../packages/token-discovery/src/index.js';
import { syncTokenProjects } from '../../packages/token-discovery/src/project-sync.js';
import { exportProject } from '../../packages/token-discovery/src/project.js';

const plan = organizeTokens([]);
const color = (id: string, name: string, hex = '#112233'): DraftToken => ({
  name,
  id,
  level: 'primitive',
  light: 'custom:color:' + hex,
});
const accent = color('a', '--accent');
const extra = color('b', '--extra');
const alias: DraftToken = { name: '--link', id: 'link', level: 'semantic', light: 'a' };
const draft = (...tokens: DraftToken[]) => ({ tokens, policy: null });
const file = (...tokens: DraftToken[]) => exportProject(plan, tokens).content;

test('independent edits merge by public name, preserve local IDs and rewrite both alias modes', () => {
  const base = file(accent);
  const local = draft({ ...accent, id: 'other' }, extra);
  const incoming = file({ ...accent, light: 'custom:color:#ffffff' }, color('b', '--other'), {
    ...alias,
    dark: 'b',
  });
  const { merged, conflicts } = syncTokenProjects(plan, local, base, incoming);
  expect(conflicts).toEqual([]);
  expect(merged?.tokens[0]).toMatchObject({ id: 'other', light: 'custom:color:#ffffff' });
  expect(merged?.tokens[1]).toEqual(extra);
  expect(merged?.tokens[2].id).not.toBe('b');
  expect(merged?.tokens[3]).toMatchObject({ light: 'other', dark: merged?.tokens[2].id });
  expect(local.tokens).toHaveLength(2);
  expect(syncTokenProjects(plan, merged!, base, incoming).merged).toEqual(merged);
});
test('conflicting edits and deletions require explicit choices and reject dangling aliases', () => {
  const base = file(accent, extra);
  const local = draft({ ...accent, dark: 'custom:color:#123456' }, extra, alias);
  const incoming = file(extra);
  const review = syncTokenProjects(plan, local, base, incoming);
  expect(review.conflicts.map((c) => c.name)).toEqual(['--accent']);
  expect(review.merged).toBeUndefined();
  expect(
    syncTokenProjects(plan, local, base, incoming, { '--accent': 'incoming' }).error,
  ).toContain('Invalid token reference');
  expect(
    syncTokenProjects(plan, local, base, incoming, { '--accent': 'draft' }).merged?.tokens,
  ).toEqual(local.tokens);
});
test('retain inactive brands and reject incompatible projects', () => {
  const brands = { active: 'Ocean', others: [{ name: 'Sun', ...draft(extra) }] };
  const current = { ...draft(accent), brands };
  const base = exportProject(plan, current.tokens, null, brands).content;
  const incoming = exportProject(plan, [accent, extra], null, { ...brands, others: [] }).content;
  expect(syncTokenProjects(plan, current, base, incoming).merged?.brands).toEqual(brands);
  expect(() => syncTokenProjects(plan, current, base, file(accent))).toThrow(/active brand/);
  expect(() => syncTokenProjects(plan, current, base, '{}')).toThrow();
});
test('conflicting additions allow selecting the incoming token while preserving the local id', () => {
  const local = draft(accent, extra);
  const remote = color('c', '--extra', '#ff0000');
  const base = file(accent),
    incoming = file(accent, remote);
  expect(syncTokenProjects(plan, local, base, incoming).merged).toBeUndefined();
  expect(
    syncTokenProjects(plan, local, base, incoming, { '--extra': 'incoming' }).merged?.tokens[1],
  ).toEqual({ ...remote, id: 'b' });
});

test('policy comparison ignores field order but rejects a changed rule', () => {
  const policy = { naming: 'any' as const, deprecated: {}, exceptions: [] };
  const project = { tokens: [accent], policy };
  const base = exportProject(plan, [accent], policy).content;
  const incoming = exportProject(plan, [accent], {
    exceptions: [],
    deprecated: {},
    naming: 'any',
  }).content;
  expect(syncTokenProjects(plan, project, base, incoming).merged?.policy).toEqual(policy);
  expect(() => syncTokenProjects(plan, project, base, file(accent))).toThrow(/token policy/);
});
