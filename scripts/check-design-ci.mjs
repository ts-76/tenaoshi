import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const dir = mkdtempSync(join(tmpdir(), 'tenaoshi-design-ci-'));
const cli = resolve(process.argv[2] ?? 'packages/token-discovery/cli.mjs');
function run(status, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
  assert.equal(result.status, status, result.stderr + result.stdout);
  if (status === 2) return assert.equal(result.stdout, '');
  return args.includes('--ci') && !args.includes('--json')
    ? result.stdout
    : JSON.parse(result.stdout);
}
const write = (name, text) => writeFileSync(join(dir, name), text);
function project(name) {
  return JSON.stringify({
    kind: 'tenaoshi-design-system',
    version: 1,
    policy: null,
    tokens: [{ id: 'a', name, level: 'primitive', light: 'custom:color:#ff0000' }],
  });
}
try {
  const apiGate = ['--component-baseline', 'api.json'];
  write('Panel.tsx', 'export function Panel(p:{tone:"danger"|"info"}){return <aside/>}');
  write('api.json', JSON.stringify(run(0, '--component-snapshot')));
  run(0, ...apiGate);
  write('Panel.tsx', 'export function Panel(p:{tone:"info"; title:string}){return <aside/>}');
  assert.deepEqual(
    run(1, ...apiGate).componentBreaks.map((row) => row.reason),
    ['removed-variant', 'required-prop'],
  );
  const apiSummary = run(1, '--ci', ...apiGate);
  assert.match(apiSummary, /Component API breaks \| Fail \| total 2/);
  assert.doesNotMatch(apiSummary, /Panel|danger|title/);
  run(2, '--component-snapshot', '--ci');
  run(2, '--component-snapshot', ...apiGate);
  run(2, '--component-baseline', 'missing.json');
  rmSync(join(dir, 'Panel.tsx'));
  assert.equal(run(1, ...apiGate).componentBreaks[0].reason, 'removed-export');
  console.log(
    'PASS: component API compatibility, removed variants, new requirements and safe CI output',
  );
  const compare = ['--project', 'current.json', '--previous-project', 'old.json'];
  write('old.json', project('--old'));
  write('current.json', project('--old'));
  assert.equal(run(0, ...compare).passed, true);
  run(2, '--adoption-snapshot');
  const start = 'export const Button=()=> <button className="cta"/>;const App=()=> <><Button/>';
  write('App.tsx', start + '</>');
  const baseline = run(0, '--adoption-snapshot');
  write('adoption.json', JSON.stringify(baseline));
  write('App.tsx', start + '<button className="cta"/></>');
  run(0, '--min-adoption', '50');
  run(1, '--min-adoption', '50.01');
  write('current.json', project('--new'));
  const report = run(1, ...compare, '--adoption-baseline', 'adoption.json', '--json');
  assert.equal(report.breaking[0].token, '--old');
  assert.equal(report.adoption.regressed, true);
  assert.equal(report.adoption.percent, 50);
  run(2, '--adoption-snapshot', ...compare);
  run(2, '--project', 'current.json');
  run(2, '--min-adoption', '101');
  run(2, '--min-adoption', '0', '--rules', 'x.json');
  run(2, '--adoption-baseline', 'old.json');
  const rules = ['--component-rules', 'components.json'];
  write('components.json', JSON.stringify({ version: 1, pascalCase: true }));
  run(0, ...rules, '--min-adoption', '50');
  write('components.json', JSON.stringify({ version: 1, deprecated: { Button: 'Action' } }));
  const policy = run(1, ...rules);
  assert.equal(policy.governance.total, 1);
  assert.equal(policy.governance.findings[0].replacement, 'Action');
  run(2, ...rules, '--adoption-snapshot');
  run(2, '--component-rules', 'old.json');
  write(
    'token-audit.json',
    JSON.stringify({
      version: 1,
      tokens: [{ name: '--space', category: 'spacing', values: ['8px'] }],
    }),
  );
  write('private.css', '.private{padding:8px}');
  const low = run(1, '--ci', '--min-health', '80');
  assert.match(low, /Token coverage \| Pass \| percent 0 · minimum 0/);
  assert.match(low, /Token health \| Fail \| score 50 · minimum 80/);
  assert.match(low, /Coverage passes at 0% because the minimum is 0%/);
  assert.match(low, /half credit/);
  assert.match(low, /replace matching literals/);
  assert.doesNotMatch(low, /private|8px|--space/);
  assert.deepEqual(run(1, '--ci', '--min-health', '80', '--json'), {
    passed: false,
    checks: [
      { name: 'Token coverage', passed: true, percent: 0, minimum: 0, covered: 0, total: 1 },
      { name: 'Token health', passed: false, score: 50, minimum: 80 },
      { name: 'Token policy violations', passed: true, total: 0 },
    ],
  });
  write('private.css', '.private{padding:8px;gap:var(--space)}');
  write('perfect.css', '.fine{gap:var(--space)}');
  run(0, '--ci', '--min-file-health', '75');
  const fileGate = run(1, '--ci', '--min-file-health', '75.01', '--min-health', '80', '--json');
  assert.equal(fileGate.checks.find((row) => row.name === 'Token health').passed, true);
  assert.deepEqual(
    fileGate.checks.find((row) => row.name === 'File health'),
    {
      name: 'File health',
      passed: false,
      minimum: 75.01,
      lowest: 75,
      belowMinimum: 1,
      measured: 2,
    },
  );
  assert.doesNotMatch(JSON.stringify(fileGate), /private.css|perfect.css/);
  run(2, '--min-file-health', '70');
  run(2, '--ci', '--min-file-health', '101');
  rmSync(join(dir, 'perfect.css'));
  write('before.json', JSON.stringify(run(0, '--snapshot')));
  const combined = [
    '--ci',
    '--min-coverage',
    '50',
    '--min-health',
    '75',
    '--min-adoption',
    '50',
    '--baseline',
    'before.json',
  ];
  assert.match(run(0, ...combined), /Design system • Pass/);
  write('base-ci.json', JSON.stringify(run(0, ...combined, '--json')));
  run(2, '--compare-ci', 'base-ci.json');
  run(1, '--ci');
  run(1, ...combined, '--min-coverage', '50.01');
  run(1, '--ci', '--min-health', '75.01');
  run(0, '--ci', '--min-adoption', '50');
  run(2, '--ci', '--snapshot');
  run(2, '--ci', '--adoption-snapshot');
  run(2, '--ci', '--report');
  run(2, '--ci', '--components');
  write('private.css', '.private{padding:8px;gap:8px;color:#fff;background:#fff}');
  const all = [
    ...combined,
    ...compare,
    ...rules,
    '--accessibility',
    '--adoption-baseline',
    'adoption.json',
  ];
  const summary = run(1, ...all);
  assert.doesNotMatch(summary, /private|App\.tsx|--old|Button|#fff/);
  assert.match(summary, /Token drift \| Fail/);
  const comparison = run(1, ...all, '--compare-ci', 'base-ci.json');
  assert.match(comparison, /Token coverage \| Pass → Fail \(new failure\).*?-50 pp/);
  assert.match(comparison, /Breaking changes \| — → Fail \(added\)/);
  assert.doesNotMatch(comparison, /private|App\.tsx|--old|Button|#fff/);
  const machine = run(1, ...all, '--compare-ci', 'base-ci.json', '--json');
  assert.equal(machine.passed, false);
  assert.equal(
    machine.comparison
      .find((r) => r.name === 'Token coverage')
      .values.find((v) => v.key === 'percent').delta,
    -50,
  );
  run(2, ...all, '--compare-ci', 'old.json');
  console.log('PASS: aggregate PR comparison preserves exit codes, privacy and percentage points');
  const aggregate = run(1, ...all, '--json');
  assert.equal(aggregate.passed, false);
  assert.deepEqual(
    aggregate.checks
      .filter((c) => !c.passed)
      .map((c) => c.name)
      .sort(),
    [
      'Breaking changes',
      'Component adoption',
      'Component violations',
      'Contrast failures',
      'Token coverage',
      'Token drift',
      'Token health',
    ],
  );
  console.log('PASS: combined CI reports all failures with aggregate-only Markdown and JSON');
  const migration = ['--migrate-vars', 'replacements.json'];
  write('replacements.json', JSON.stringify({ '--old': '--new' }));
  const original =
    '.one { color: var(--old); }\r\n' +
    '.middle { color: red; }\r\n'.repeat(10) +
    '.two { background:var(--old) }';
  write('file with spaces.css', original);
  write('other.css', 'a{color:var(--old)}\nb{color:var(--old)}\n');
  const preview = run(0, ...migration, '--json');
  assert.equal(preview.count, 4);
  const patch = spawnSync(process.execPath, [cli, ...migration], { cwd: dir, encoding: 'utf8' });
  assert.equal(patch.status, 0, patch.stderr);
  assert.equal(readFileSync(join(dir, 'file with spaces.css'), 'utf8'), original);
  const applied = spawnSync('git', ['apply', '-'], {
    cwd: dir,
    input: patch.stdout,
    encoding: 'utf8',
  });
  assert.equal(applied.status, 0, applied.stderr + patch.stdout);
  assert.equal(
    readFileSync(join(dir, 'file with spaces.css'), 'utf8'),
    original.replaceAll('--old', '--new'),
  );
  assert.equal(run(0, ...migration, '--json').count, 0);
  run(2, ...migration, '--ci');
  run(2, ...migration, '--component-snapshot');
  console.log('PASS: multi-file CSS migration patch applies cleanly and a second run has no edits');
  write('Broken.tsx', 'const A=(');
  run(2, ...all);

  run(2, '--min-adoption', '0');
  run(2, ...rules);
  console.log(
    'PASS: design CI project compatibility, adoption thresholds, regressions and incomplete scans',
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
