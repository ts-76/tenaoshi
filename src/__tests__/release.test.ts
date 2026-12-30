import {
  createVersion,
  componentSnapshot,
  componentCatalog,
  organizeTokens,
} from '../../packages/token-discovery/src/index.js';
import { expect, test } from 'vite-plus/test';
import { suggestRelease, releaseBundle } from '../../packages/token-discovery/src/release.js';
import type { DesignSystemVersion } from '../../packages/token-discovery/src/versioning.js';

const token = {
  id: 'ink',
  name: '--ink',
  level: 'primitive' as const,
  light: 'custom:color:#123456',
};
const draft = { tokens: [token], policy: null };
const latest: DesignSystemVersion = {
  version: '1.2.3',
  createdAt: '2026-01-01T00:00:00Z',
  project: { kind: 'tenaoshi-design-system', version: 1, ...draft },
};
const changed = { ...draft, tokens: [{ ...token, name: '--accent' }] };
test('suggest versions from the public changes and prefer breaking changes over additions', () => {
  expect(suggestRelease(draft)).toEqual({
    version: '1.0.0',
    bump: 'initial',
    breaking: 0,
    additions: 1,
    other: 0,
  });
  expect(suggestRelease(changed, latest)).toEqual({
    version: '2.0.0',
    bump: 'major',
    breaking: 1,
    additions: 1,
    other: 0,
  });
  expect(
    suggestRelease(
      { ...draft, tokens: [token, { ...token, id: 'ink2', name: '--second' }] },
      latest,
    ),
  ).toMatchObject({ version: '1.3.0', bump: 'minor' });
  expect(
    suggestRelease({ ...draft, tokens: [{ ...token, dark: 'custom:color:#ffffff' }] }, latest),
  ).toMatchObject({ version: '1.2.4', bump: 'patch', other: 1 });
  expect(suggestRelease({ ...draft, tokens: [{ ...token, id: 'new' }] }, latest)).toMatchObject({
    version: null,
    bump: 'none',
  });
});
test('handle large stable versions and avoid proposing invalid values', () => {
  expect(suggestRelease(changed, { ...latest, version: '9007199254740992.2.3' }).version).toBe(
    '9007199254740993.0.0',
  );
  expect(
    suggestRelease(changed, { ...latest, version: '9'.repeat(44) + '.0.0' }).version,
  ).toBeNull();
  expect(() => suggestRelease(changed, { ...latest, version: '1.0.0-alpha' })).toThrow();
});
test('release files preserve the project and use the selected comparison without truncating history', () => {
  const middle = { ...latest, version: '1.4.0' };
  const current = { ...latest, version: '2.0.0', project: { ...latest.project, ...changed } };
  const history = [latest, middle, current];
  const [file, notes, log, guide] = releaseBundle(history, '1.2.3');
  expect(JSON.parse(file.content)).toEqual(current.project);
  expect(notes.content).toContain('Compared with 1.2.3');
  expect(log.content).toContain('Compared with 1.4.0');
  expect(guide.name).toBe('migration-1.2.3-to-2.0.0.md');
  expect(releaseBundle(history)[3].name).toBe('migration-1.4.0-to-2.0.0.md');
  expect(releaseBundle([latest]).map((f) => f.name)).toEqual([
    'design-system.json',
    'release-1.2.3.md',
    'CHANGELOG.md',
  ]);
  expect(() => releaseBundle(history, current.version)).toThrow();
  expect(() => releaseBundle([current, middle])).toThrow();
  expect(() => releaseBundle([])).toThrow();
});

test('component API breaks raise the recommendation even with unchanged tokens', () => {
  const snapshot = (values: string[]) => ({
    kind: 'tenaoshi-component-api' as const,
    version: 1 as const,
    components: [
      {
        file: 'Badge.tsx',
        component: 'Badge',
        props: [{ name: 'tone', type: 'string' as const, required: false, values }],
      },
      { file: 'Unknown.jsx', component: 'Unknown', props: null },
    ],
  });
  const baseline = snapshot(['danger', 'info']);
  const current = snapshot(['info']);
  expect(suggestRelease(draft, latest, { baseline, current })).toMatchObject({
    bump: 'major',
    version: '2.0.0',
    breaking: 1,
    other: 0,
    additions: 0,
    compatibility: {
      uncheckedProps: 1,
      changes: [{ reason: 'removed-variant', prop: 'tone', values: ['danger'] }],
    },
  });
  expect(suggestRelease(changed, latest, { baseline, current })).toMatchObject({
    breaking: 2,
    additions: 1,
    other: 0,
  });
  expect(suggestRelease(draft, latest, { baseline, current: baseline })).toMatchObject({
    bump: 'none',
    breaking: 0,
  });
  expect(() => suggestRelease(draft, latest, { baseline: {}, current })).toThrow(
    /Invalid component API/,
  );
  expect(() => suggestRelease(draft, undefined, { baseline, current })).toThrow(/released version/);
});

test('release snapshots retain independent public contracts and compare only recorded baselines', () => {
  const api = componentSnapshot(
    componentCatalog([
      {
        file: 'Chip.tsx',
        code: 'export function Chip(p:{tone:"hot"|"cold"}){return <i>Private</i>}',
      },
    ]),
  );
  const plan = organizeTokens([]);
  const first = createVersion(plan, draft, '1.3.0', latest, api);
  api.components[0].props![0].values.pop();
  const second = createVersion(plan, draft, '2.0.0', first, api);
  const files = releaseBundle([latest, first, second]);
  expect(JSON.parse(files.find((f) => f.name === 'component-api.json')!.content)).toEqual(api);
  expect(JSON.parse(files.find((f) => f.name === 'component-changes.json')!.content)).toMatchObject(
    { changes: [{ reason: 'removed-variant', values: ['hot'] }] },
  );
  expect(JSON.stringify(files)).not.toContain('Private');
  expect(
    releaseBundle([latest, first, second], latest.version).some(
      (f) => f.name === 'component-changes.json',
    ),
  ).toBe(false);
});
