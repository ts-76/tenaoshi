import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// Entries are [suite, script, CI shard, optional execution mode].
// Start the longest checks early so a single slow script is less likely to
// leave the other slot idle. All scripts require the completed build.
const checks = [
  ['hosted', 'hosted', 'consumer'],
  ['consumer', 'consumer', 'consumer'],
  ['hosted', 'editor-improvements', 'editor'],
  ['hosted', 'annotation', 'preview'],
  // Next configures exact remote origins before starting the CLI. Project
  // Health closes its dev server and must reopen the same port afterwards.
  ['next', 'next', 'editing', 'serial'],
  ['consumer', 'first-edit', 'consumer'],
  ['hosted', 'astro', 'editing'],
  ['ci', 'grid-clipping', 'editing'],
  ['ci', 'combined-editing', 'editing'],
  ['ci', 'canvas-parity', 'editing'],
  ['ci', 'watch-ast', 'editing'],
  ['ci', 'whats-new', 'editing'],
  ['hosted', 'template', 'editing'],
  ['hosted', 'workspace-layout', 'editing'],
  ['hosted', 'cascade', 'preview'],
  ['hosted', 'mixed-styles', 'preview'],
  ['ci', 'inspector-scope', 'editing'],
  ['hosted', 'edit-recovery', 'editing'],
  // Recovery restarts both the editor and Vite on their original ports.
  ['hosted', 'preview-recovery', 'preview', 'serial'],
  ['hosted', 'draft-recovery', 'editing'],
  ['hosted', 'live-preview', 'preview'],
  ['hosted', 'project-health', 'consumer', 'serial'],
  ['hosted', 'tailwind-motion', 'preview'],
  ['hosted', 'component-library', 'editing'],
  ['consumer', 'init', 'consumer'],
  // Playground asserts its port is closed after reset or shutdown.
  ['consumer', 'playground', 'consumer', 'serial'],
];

// Derive the Actions matrix from the same entries used by local and release runs.
const shards = [...new Set(checks.map(([, , shard]) => shard))];
if (shards.some((shard) => !shard)) throw new Error('Missing CI shard for acceptance check');
const suite = process.argv[2];
if (suite === '--matrix') {
  console.log(JSON.stringify(shards));
  process.exit(0);
}

const shard = process.env.TENAOSHI_ACCEPTANCE_SHARD;
if (shard !== undefined && (suite !== 'ci' || !shards.includes(shard))) {
  throw new Error('Expected a CI acceptance shard: ' + shards.join(', '));
}
const jobs = process.env.TENAOSHI_ACCEPTANCE_JOBS ?? '2';
if (!['ci', 'consumer', 'hosted', 'next'].includes(suite) || !['1', '2'].includes(jobs)) {
  console.error(
    'Usage: node scripts/run-acceptance.mjs <ci|consumer|hosted|next> (TENAOSHI_ACCEPTANCE_JOBS=1 or 2)',
  );
  process.exit(2);
}

const selected = checks.filter(
  ([group, , assigned]) =>
    (suite === 'ci' || group === suite) && (shard === undefined || assigned === shard),
);
const parallel = selected.filter(([, , , mode]) => mode !== 'serial');
const serial = selected.filter(([, , , mode]) => mode === 'serial');
const started = performance.now();
const secondsSince = (start) => ((performance.now() - start) / 1000).toFixed(1) + 's';
const failures = [];
let next = 0;

async function runCheck(check) {
  const script = check + '-acceptance.mjs';
  const start = performance.now();
  console.log(`[${script}] START`);
  const child = spawn(process.execPath, [fileURLToPath(new URL(script, import.meta.url))], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  createInterface({ input: child.stdout }).on('line', (line) => console.log(`[${script}] ${line}`));
  createInterface({ input: child.stderr }).on('line', (line) =>
    console.error(`[${script}] ${line}`),
  );
  child.once('error', (error) => console.error(`[${script}] ${error.message}`));
  const { code, signal } = await new Promise((resolve) =>
    child.once('close', (code, signal) => resolve({ code, signal })),
  );
  if (code === 0) {
    console.log(`[${script}] PASS (${secondsSince(start)})`);
  } else {
    failures.push(script);
    console.error(`[${script}] FAIL (${secondsSince(start)}, ${signal ?? 'exit ' + code})`);
  }
}

async function runParallelChecks() {
  while (next < parallel.length) {
    await runCheck(parallel[next++][1]);
  }
}

const workers = Math.min(Number(jobs), parallel.length);
await Promise.all(Array.from({ length: workers }, runParallelChecks));
for (const [, check] of serial) {
  await runCheck(check);
}
console.log(
  `Acceptance: ${selected.length - failures.length}/${selected.length} passed in ${secondsSince(started)} (${Math.max(1, workers)} workers, ${serial.length} serial checks)`,
);
if (failures.length > 0) {
  console.error('Failed scripts: ' + failures.join(', '));
  process.exitCode = 1;
}
