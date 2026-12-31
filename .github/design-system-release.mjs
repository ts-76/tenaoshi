import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const name = '@tenaoshi/design-system';

function stable(version) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  return version.split('.').map(BigInt);
}

export function planRelease(manifest, requested, metadata) {
  assert.equal(manifest.name, name);
  assert.equal(manifest.publishConfig.access, 'public');
  assert.equal(manifest.version, requested, 'Release version must match package.json');
  const next = stable(requested);
  assert.equal(metadata.name, name);
  const latest = metadata['dist-tags'].latest;
  const current = stable(latest);
  assert.equal(metadata.versions[latest].version, latest);
  if (Object.hasOwn(metadata.versions, requested)) return false;
  const first = next.findIndex((part, i) => part !== current[i]);
  assert.ok(first >= 0 && next[first] > current[first], 'Cannot move latest backwards');
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const manifest = JSON.parse(readFileSync('packages/token-discovery/package.json', 'utf8'));
  const requested = process.argv[2];
  const response = await fetch('https://registry.npmjs.org/@tenaoshi%2fdesign-system', {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  assert.ok(response.ok, 'Registry lookup failed: ' + response.status);
  const publish = planRelease(manifest, requested, await response.json());
  console.log(publish ? 'publish' : 'already-published');
}
