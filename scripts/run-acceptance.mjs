import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// Start the longest checks early so a single slow script is less likely to
// leave the other slot idle. All scripts require the completed build.
const checks = [
  ['hosted', 'hosted'],
  ['consumer', 'consumer'],
  ['hosted', 'editor-improvements'],
  ['hosted', 'annotation'],
  // Next configures exact remote origins before starting the CLI. Project
  // Health closes its dev server and must reopen the same port afterwards.
  ['next', 'next', 'serial'],
  ['consumer', 'first-edit'],
  ['hosted', 'astro'],
  ['ci', 'grid-clipping'],
  ['ci', 'combined-editing'],
  ['ci', 'canvas-parity'],
  ['ci', 'watch-ast'],
  ['ci', 'whats-new'],
  ['hosted', 'template'],
  ['hosted', 'workspace-layout'],
  ['hosted', 'cascade'],
  ['hosted', 'mixed-styles'],
  ['hosted', 'edit-recovery'],
  ['hosted', 'preview-recovery'],
  ['hosted', 'draft-recovery'],
  ['hosted', 'live-preview'],
  ['hosted', 'project-health', 'serial'],
  ['hosted', 'tailwind-motion'],
  ['hosted', 'component-library'],
  ['consumer', 'init'],
  // Playground asserts its port is closed after reset or shutdown.
  ['consumer', 'playground', 'serial'],
];

const suite = process.argv[2];
const jobs = process.env.TENAOSHI_ACCEPTANCE_JOBS ?? '2';
if (!['ci', 'consumer', 'hosted', 'next'].includes(suite) || !['1', '2'].includes(jobs)) {
  console.error(
    'Usage: node scripts/run-acceptance.mjs <ci|consumer|hosted|next> (TENAOSHI_ACCEPTANCE_JOBS=1 or 2)',
  );
  process.exit(2);
}

const selected = checks.filter(([group]) => suite === 'ci' || group === suite);
const parallel = selected.filter(([, , mode]) => mode !== 'serial');
const serial = selected.filter(([, , mode]) => mode === 'serial');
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
