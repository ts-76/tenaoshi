import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  symlinkSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cli = resolve(process.argv[2] ?? 'packages/token-discovery/design.mjs');
const dir = mkdtempSync(join(tmpdir(), 'tenaoshi-design-cli-'));
const write = (file, data) =>
  writeFileSync(join(dir, file), typeof data === 'string' ? data : JSON.stringify(data));
const read = (file) => readFileSync(join(dir, file), 'utf8');
function run(status, ...args) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, status, JSON.stringify(args) + ' ' + r.stderr + r.stdout.slice(0, 300));
  return r.stdout;
}
const json = (...args) => JSON.parse(run(0, ...args));
try {
  mkdirSync(join(dir, 'src'));
  write(
    'src/Badge.tsx',
    'export function Badge(props){return <span className="badge" {...props}/>;}',
  );
  const original =
    'import {Badge as Label} from "./Badge"; const view=<div style={{color:"var(--old)"}}><Label tone="danger"/></div>;';
  write('src/Page.tsx', original);
  write('src/test.css', '.a{padding:8px;color:var(--old)}.b{padding:8px}\n');
  assert.ok(json('discover', 'src').candidates.length);
  assert.equal(json('analyze', 'src').limited, false);
  assert.ok(json('organize', 'src').entries.length);
  assert.ok(json('components', 'src', '--json').components.length);
  assert.match(run(0, 'init', '--help'), /--out new-file/);
  const draft = run(0, 'init', 'src');
  assert.ok(JSON.parse(draft).tokens.length);
  assert.equal(run(0, 'init', 'src', '--out', 'draft.json'), '');
  assert.equal(read('draft.json'), draft);
  assert.equal(run(2, 'init', 'src', '--out', 'draft.json', '--color', '#2255aa'), '');
  assert.equal(read('draft.json'), draft);
  assert.equal(run(2, 'init', 'src', '--out', 'invalid.json', '--color', '#abc'), '');
  assert.ok(!existsSync(join(dir, 'invalid.json')));
  mkdirSync(join(dir, 'empty'));
  assert.equal(run(2, 'init', 'empty', '--out', 'empty.json'), '');
  assert.ok(!existsSync(join(dir, 'empty.json')));
  if (process.platform !== 'win32') {
    for (const target of ['draft.json', 'missing.json']) {
      symlinkSync(target, join(dir, 'link.json'));
      assert.equal(run(2, 'init', 'src', '--out', 'link.json', '--color', '#2255aa'), '');
      rmSync(join(dir, 'link.json'));
    }
    assert.equal(read('draft.json'), draft);
    assert.ok(!existsSync(join(dir, 'missing.json')));
  }
  console.log(
    'PASS: init preserves stdout and refuses existing drafts, symlinks and invalid inputs',
  );
  const project = json('init', 'src', '--color', '#2255aa');
  assert.ok(project.tokens.some((t) => t.dark));
  assert.equal(run(0, 'init', 'src', '--color', '#2255aa', '--out', 'project.json'), '');
  assert.deepEqual(JSON.parse(read('project.json')), project);
  const output = ['src', '--project', 'project.json', '--format'];
  for (const format of ['site', 'audit', 'vue', 'svelte', 'react', 'package', 'css']) {
    const files = json(
      'export',
      ...output,
      format,
      '--out',
      format,
      ...(['react', 'svelte', 'vue'].includes(format) ? ['--component', 'Badge'] : []),
    ).files;
    assert.ok(files.length);
    for (const file of files) assert.ok(read(format + '/' + file).length);
  }
  const page = read('site/index.html');
  assert.doesNotMatch(page, /Badge\.tsx/);
  assert.equal(run(2, 'export', ...output, 'site', '--out', 'site'), '');
  assert.equal(read('site/index.html'), page);
  const css = read('css/tokens.css');
  write('css/tokens.css', '/* edited */');
  const repeat = spawnSync(process.execPath, [cli, 'export', ...output, 'css', '--out', 'css'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(repeat.status, 2);
  assert.equal(repeat.stdout, '');
  assert.match(repeat.stderr, /already exists.*new directory.*--out generated-next/);
  assert.ok(!repeat.stderr.includes(dir));
  assert.equal(read('css/tokens.css'), '/* edited */');
  json('export', ...output, 'css', '--out', 'generated-next');
  assert.equal(read('generated-next/tokens.css'), css);
  const gates = ['src', '--rules', 'audit/token-audit.json', '--min-coverage', '0', '--json'];
  assert.ok(json('ci', ...gates).passed);
  assert.ok(json('audit', ...gates).coverage.total);
  write('vars.json', { '--old': '--new' });
  write('props.json', {
    file: 'src/Badge.tsx',
    component: 'Badge',
    props: { tone: 'intent' },
    variants: { tone: { danger: 'critical' } },
  });
  const vars = ['migrate', 'src', '--vars', 'vars.json'];
  const props = ['migrate', 'src', '--props', 'props.json'];
  assert.equal(json(...vars, '--json').count, 1);
  assert.equal(json(...vars, '--jsx', '--json').count, 2);
  assert.equal(run(2, ...props, '--jsx'), '');
  assert.equal(run(2, ...props, '--vars', 'vars.json'), '');
  assert.equal(read('src/Page.tsx'), original);
  write('src/Badge.ts', 'export const Badge = () => null;');
  assert.equal(run(0, ...props), '');
  write('src/Page.tsx', original.replace('./Badge', './Badge.tsx'));
  assert.equal(json(...props, '--json').count, 2);
  write('src/Page.tsx', original);
  rmSync(join(dir, 'src/Badge.ts'));
  for (const args of [[...vars, '--jsx'], props]) {
    const patch = run(0, ...args);
    const applied = spawnSync('git', ['apply', '-'], { cwd: dir, encoding: 'utf8', input: patch });
    assert.equal(applied.status, 0, patch + applied.stderr);
    assert.equal(run(0, ...args), '');
  }
  assert.equal(
    read('src/Page.tsx'),
    original.replace('--old', '--new').replace('tone="danger"', 'intent="critical"'),
  );
  assert.match(read('src/test.css'), /var\(--new\)/);
  console.log(
    'PASS: project creation, gates, seven exports and repeatable JSX and prop migrations',
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
