import assert from 'node:assert/strict';
import test from 'node:test';
import { planRelease } from './design-system-release.mjs';

const name = '@tenaoshi/design-system';
const metadata = {
  name,
  'dist-tags': { latest: '0.9.0' },
  versions: { '0.9.0': { version: '0.9.0' }, '0.9.1': { version: '0.9.1' } },
};
const plan = (version, requested = version, changes = {}, registry = metadata) =>
  planRelease(
    { name, version, publishConfig: { access: 'public' }, ...changes },
    requested,
    registry,
  );

test('allow a new stable release and skip previously uploaded versions', () => {
  assert.equal(plan('0.10.0'), true);
  assert.equal(plan('1.0.0'), true);
  assert.equal(plan('0.9.0'), false);
  assert.equal(plan('0.9.1'), false);
});

test('reject stale, prerelease, mismatched and unverified releases', () => {
  for (const version of ['0.8.9', '0.10.0-beta', 'v1.0.0', '1.0.01', ''])
    assert.throws(() => plan(version));
  assert.throws(() => plan('1.0.0', '1.0.1'));
  assert.throws(() => plan('1.0.0', undefined, { name: 'tenaoshi' }));
  assert.throws(() => plan('1.0.0', undefined, { publishConfig: { access: 'restricted' } }));
  assert.throws(() => plan('1.0.0', undefined, {}, { ...metadata, versions: {} }));
});
