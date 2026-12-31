import { expect, test } from 'vite-plus/test';
import {
  createVersion,
  releaseNotes,
  designSystemChangelog,
  migrationGuide,
} from '../../packages/token-discovery/src/versioning.js';
import { organizeTokens, type DraftToken } from '../../packages/token-discovery/src/index.js';
import { restoreProject } from '../../packages/token-discovery/src/project.js';
const plan = organizeTokens([]);
const tokens: DraftToken[] = [
  { id: 'a', name: '--red', level: 'primitive', light: 'custom:color:#ff0000' },
];
const draft = { tokens, policy: null };
test('stable versions increase numerically and reject malformed and duplicate versions', () => {
  const first = createVersion(plan, draft, '1.9.0');
  const second = createVersion(plan, draft, '1.10.0', first);
  expect(second.version).toBe('1.10.0');
  for (const version of [
    '1.9.0',
    '1.10.0',
    '1.09.1',
    '1.20',
    'v1.10.1',
    '2.0.0-alpha',
    '2.0.0+foo',
    '1.12.0/../../x',
    ' 2.0.0',
  ])
    expect(() => createVersion(plan, draft, version, second)).toThrow();
  expect(() => releaseNotes(first, second)).toThrow();
});
test('snapshots detach draft tokens, policies and inactive brands and restore via project API', () => {
  const rows = structuredClone(tokens);
  const policy = { naming: 'any' as const, deprecated: {}, exceptions: [] };
  const brands = { active: 'Ocean', others: [{ name: 'Lake', tokens: rows, policy }] };
  const first = createVersion(plan, { tokens: rows, policy, brands }, '0.1.0');
  rows[0].name = '--other';
  brands.others[0].name = 'Changed';
  const restored = restoreProject(plan, JSON.stringify(first.project));
  expect(restored).toMatchObject({
    tokens,
    version: 2,
    policy,
    brands: { active: 'Ocean', others: [{ name: 'Lake', tokens, policy }] },
  });
  expect(() =>
    createVersion(plan, { ...draft, brands: { ...brands, active: 'Changed' } }, '0.2.0', first),
  ).toThrow();
});
test('notes show removed names before new values, escape project text and omit policy details', () => {
  const version = createVersion(plan, draft, '1.0.0');
  const renamed = createVersion(
    plan,
    { tokens: [{ ...tokens[0], name: '--primary' }], policy: null },
    '2.0.0',
    version,
  );
  const notes = releaseNotes(renamed, version);
  expect(notes.name).toBe('release-2.0.0.md');
  expect(notes.content).toContain('1 breaking');
  expect(notes.content.indexOf('--red')).toBeLessThan(notes.content.indexOf('--primary'));
  const dangerous = createVersion(
    plan,
    {
      ...draft,
      brands: { active: '<img src="bad">', others: [] },
      policy: { naming: 'kebab-case', deprecated: {}, exceptions: [] },
    },
    '3.0.0',
  );
  const text = releaseNotes(dangerous).content;
  expect(text).toContain('    <img');
  expect(text).not.toContain('kebab-case');
  expect(text).not.toMatch(/^<img/m);
});
test('reject broken draft references before creating snapshot', () => {
  expect(() =>
    createVersion(plan, { ...draft, tokens: [{ ...tokens[0], level: 'semantic' }] }, '0.1.0'),
  ).toThrow();
});
test('changelog compares adjacent snapshots newest first and checks every version', () => {
  const one = createVersion(plan, draft, '1.0.0');
  const two = createVersion(
    plan,
    { tokens: [{ ...tokens[0], name: '--success' }], policy: null },
    '1.1.0',
  );
  const three = createVersion(plan, draft, '2.0.0');
  const snapshots = [one, two, three];
  const log = designSystemChangelog(snapshots);
  expect(log.name).toBe('CHANGELOG.md');
  expect(log.content.match(/^## .+$/gm)).toEqual(['## 2.0.0', '## 1.1.0', '## 1.0.0']);
  expect(log.content.match(/1 breaking/g)).toHaveLength(2);
  expect(log.content).toContain('Compared with 1.1.0');
  expect(designSystemChangelog([one]).content).toContain('Earliest included snapshot');
  expect(snapshots[0]).toBe(one);
  expect(() => designSystemChangelog([])).toThrow();
  expect(() => designSystemChangelog([two, one, three])).toThrow();
  expect(() => designSystemChangelog([one, one])).toThrow();
  expect(migrationGuide(three, one).content).toContain('No project changes detected');
  expect(() => migrationGuide(two, three)).toThrow();
});
test('guide prioritizes removed tokens and brands and omits private policy details', () => {
  const one = createVersion(
    plan,
    { ...draft, brands: { active: 'Default', others: [{ name: '<img src=bad>', ...draft }] } },
    '1.0.0',
  );
  const two = createVersion(
    plan,
    {
      tokens: [
        { ...tokens[0], name: '--action' },
        { ...tokens[0], id: 'b', name: '--primary', light: 'custom:color:#ff00ff' },
      ],
      policy: {
        naming: 'any',
        deprecated: { '--action': '--primary' },
        exceptions: [
          {
            file: 'private.css',
            property: 'color',
            expires: '2099-01-01',
            reason: 'internal reason',
            token: '--action',
          },
        ],
      },
    },
    '2.0.0',
  );
  const guide = migrationGuide(two, one);
  expect(guide.name).toBe('migration-1.0.0-to-2.0.0.md');
  expect(guide.content).toContain('Replace references to this removed token');
  expect(guide.content).toContain('Switch consumers of the removed brand');
  expect(guide.content).toContain('Regenerate token exports');
  expect(guide.content).toContain('Replace --action → --primary');
  expect(guide.content.indexOf('--red')).toBeLessThan(guide.content.indexOf('--action'));
  for (const content of [guide.content, designSystemChangelog([one, two]).content]) {
    expect(content).not.toMatch(/internal reason|private\.css|^<img/m);
    expect(content).toContain('    <img');
  }
});
