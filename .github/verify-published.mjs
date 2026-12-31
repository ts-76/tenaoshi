import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const { PACKAGE, VERSION, DIGEST, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SHA } = process.env;
assert.match(DIGEST, /^[a-f0-9]{128}$/);
const registry = 'https://registry.npmjs.org';
const invocation = `https://github.com/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/attempts/`;
const deadline = Date.now() + 600000;
let lastLatest = 'not observed';

async function read(path, format = 'json') {
  const url = new URL(path, registry);
  assert.equal(url.origin, registry);
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(Math.max(1, Math.min(15000, deadline - Date.now()))),
  });
  if ([404, 408, 429].includes(response.status) || response.status >= 500) return null;
  assert.ok(response.ok, `Unexpected registry status ${response.status}`);
  return response[format]();
}

async function verify() {
  const metadata = await read('/' + encodeURIComponent(PACKAGE));
  if (metadata) lastLatest = metadata['dist-tags']?.latest ?? 'missing';
  const record = metadata?.versions?.[VERSION];
  if (!record) return false;
  assert.equal(record.name, PACKAGE);
  assert.equal(record.version, VERSION);
  const { integrity, tarball, attestations } = record.dist;
  assert.equal(integrity, 'sha512-' + Buffer.from(DIGEST, 'hex').toString('base64'));
  if (lastLatest !== VERSION || !attestations?.url) return false;
  const proof = await read(attestations.url);
  const provenance = proof?.attestations.find(
    (a) => a.predicateType === 'https://slsa.dev/provenance/v1',
  );
  if (!provenance) return false;
  const { subject, predicate } = JSON.parse(
    Buffer.from(provenance.bundle.dsseEnvelope.payload, 'base64').toString(),
  );
  assert.ok(
    subject.some(
      (s) =>
        s.name === `pkg:npm/${PACKAGE.replace(/^@/, '%40')}@${VERSION}` &&
        s.digest.sha512 === DIGEST,
    ),
  );
  assert.ok(predicate.runDetails.metadata.invocationId.startsWith(invocation));
  assert.ok(
    predicate.buildDefinition.resolvedDependencies.some((d) => d.digest.gitCommit === GITHUB_SHA),
  );
  const archive = await read(tarball, 'arrayBuffer');
  if (!archive) return false;
  assert.equal(createHash('sha512').update(new Uint8Array(archive)).digest('hex'), DIGEST);
  return true;
}

for (let wait = 5000; ; wait = Math.min(30000, wait * 2)) {
  try {
    if (await verify()) {
      console.log(
        `Verified ${PACKAGE}@${VERSION} latest, archive and provenance metadata for ${GITHUB_SHA}`,
      );
      break;
    }
  } catch (error) {
    if (error.name !== 'TimeoutError' && !(error instanceof TypeError && error.cause)) throw error;
    console.warn(error.message);
  }
  const remaining = deadline - Date.now();
  if (remaining <= 0)
    throw new Error(
      `Registry verification timed out for ${PACKAGE}. Expected latest: ${VERSION}. Last observed latest: ${lastLatest}. Check the tag before retrying only the failed verification job.`,
    );
  console.log('Waiting for registry metadata, attestations or archive');
  await delay(Math.min(wait, remaining));
}
