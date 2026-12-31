import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const dir = mkdtempSync(join(tmpdir(), 'tenaoshi-ci-'));
const cli = resolve(process.argv[2] ?? 'packages/token-discovery/cli.mjs');
function run(status, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
  assert.equal(result.status, status, result.stderr + result.stdout);
  return result.stdout;
}
const write = (name, text) => writeFileSync(join(dir, name), text);
try {
  write(
    'token-audit.json',
    JSON.stringify({
      version: 1,
      tokens: [{ name: '--space', category: 'spacing', values: ['8px'] }],
    }),
  );
  write('style.css', '.a{padding:8px;gap:var(--space)}');
  run(1);
  assert.match(run(0, '--report'), /50.0%/);
  run(0, '--min-health', '75');
  const lowHealth = run(1, '--min-health', '75.01');
  assert.match(lowHealth, /Coverage 50% .*minimum 0% · Pass/);
  assert.match(lowHealth, /Health 75.00\/100 · minimum 75.01 · Fail/);
  assert.match(lowHealth, /replace matching literals/);
  assert.doesNotMatch(run(0, '--min-health', '75'), /replace matching literals/);
  write('token-baseline.json', run(0, '--snapshot'));
  const compare = ['--baseline', 'token-baseline.json', '--json'];
  assert.equal(JSON.parse(run(0, ...compare)).drift.unchanged, 1);
  write('style.css', '.a{padding:8px;gap:11px}');
  assert.equal(JSON.parse(run(1, ...compare)).drift.added[0].property, 'gap');
  write('style.css', '.a{padding:var(--space)}');
  assert.equal(JSON.parse(run(0, ...compare)).drift.resolved.length, 1);
  write('token-baseline.json', '{}');
  run(2, ...compare);
  const governed = {
    version: 1,
    tokens: ['--space', '--space-new'].map((name) => ({
      name,
      category: 'spacing',
      values: ['8px'],
    })),
    policy: { naming: 'kebab-case', deprecated: { '--space': '--space-new' }, exceptions: [] },
  };
  write('governed.json', JSON.stringify(governed));
  const check = ['--rules', 'governed.json', '--json'];
  assert.equal(JSON.parse(run(1, ...check)).governance.violations[0].replacement, '--space-new');
  governed.policy.exceptions.push({
    file: 'style.css',
    property: 'padding',
    token: '--space',
    reason: 'Migration',
    expires: '2099-01-01',
  });
  write('governed.json', JSON.stringify(governed));
  assert.equal(JSON.parse(run(0, ...check)).governance.waived, 1);
  governed.policy.exceptions[0].expires = '2020-01-01';
  write('governed.json', JSON.stringify(governed));
  assert.equal(JSON.parse(run(1, ...check)).governance.violations[0].issue, 'expired');
  governed.policy.exceptions[0].expires = 'invalid';
  write('governed.json', JSON.stringify(governed));
  run(2, ...check);
  console.log('PASS: governance CLI, deprecations, exact exceptions, expiry and validation');
  write('style.css', '.a{');
  run(2, '--snapshot');
  assert.equal(JSON.parse(run(2, '--json')).skipped, 1);
  write('style.css', '');
  write('App.tsx', 'export const Button=()=> <button/>; export const App=()=> <Button/>');
  assert.match(run(0, '--components'), /## Button/);
  assert.equal(
    JSON.parse(run(0, '--components', '--json')).components.find((c) => c.name === 'Button').uses
      .length,
    1,
  );
  write(
    'figma-variables.json',
    JSON.stringify({
      version: 1,
      collection: 'Tenaoshi',
      variables: [
        {
          id: '--space',
          name: 'primitive/space',
          resolvedType: 'FLOAT',
          valuesByMode: { light: 8, dark: 16 },
        },
      ],
    }),
  );
  write(
    'mock.mjs',
    `import assert from 'node:assert/strict';
    const remote={meta:{variableCollections:{c:{id:'c',name:'Tenaoshi',modes:[{modeId:'l',name:'Light'},{modeId:'d',name:'Dark'}]}},variables:{v:{id:'v',name:'primitive/space',variableCollectionId:'c',resolvedType:'FLOAT',valuesByMode:{l:8,d:12}}}}};
    let posted=false;
    globalThis.fetch=async(url,opt)=>{
      const base='https://api.figma.com/v1/files/fixture/variables';
      assert.equal(opt.headers['X-Figma-Token'],'test-only');
      if(opt.method==='GET'){
        assert.equal(url,base+'/local');
        if(posted)console.log('verified-read');
        return Response.json(remote);
      }
      assert.equal(url,base);assert.equal(opt.method,'POST');assert.equal(posted,false);
      assert.deepEqual(JSON.parse(opt.body),{variableCollections:[],variableModes:[],variables:[],variableModeValues:[{variableId:'v',modeId:'d',value:16}]});
      posted=true;
      remote.meta.variables.v.valuesByMode.d=16;
      return Response.json({error:false});
    };
  `,
  );
  function sync(status, ...args) {
    const result = spawnSync(
      process.execPath,
      ['--import', './mock.mjs', join(dirname(cli), 'figma.mjs'), '--file', 'fixture', ...args],
      { cwd: dir, encoding: 'utf8', env: { ...process.env, FIGMA_TOKEN: 'test-only' } },
    );
    assert.equal(result.status, status, result.stderr);
    return result.stdout;
  }
  const review = sync(0);
  assert.equal(JSON.parse(review).changes.length, 1);
  write('review.json', review);
  assert.match(sync(0, '--apply', 'review.json'), /verified-read/);
  write('review.json', review.replace('"before": 12', '"before": 14'));
  assert.equal(sync(2, '--apply', 'review.json'), '');
  console.log('PASS: offline Figma plan, reviewed write, verification and stale rejection');
  console.log('PASS: token baseline, drift, health thresholds and invalid scans');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
