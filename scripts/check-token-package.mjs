import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const source = join(root, 'packages/token-discovery');
const temporary = mkdtempSync(join(tmpdir(), 'tenaoshi-pack-'));
const stage = join(temporary, 'package');
const consumer = join(temporary, 'consumer');
const name = '@tenaoshi/token-discovery';
const run = (cmd, args, cwd = consumer) =>
  execFileSync(cmd, args, { cwd, encoding: 'utf8', timeout: 120000 });
try {
  // Exercise prepack from a clean tree without deleting an editor build in progress.
  cpSync(source, stage, {
    recursive: true,
    filter: (path) => path !== join(source, 'dist') && path !== join(source, 'node_modules'),
  });
  symlinkSync(join(source, 'node_modules'), join(stage, 'node_modules'), 'junction');
  // npm 11 returns an array; npm 12 keys the result by package name.
  const [packed] = Object.values(
    JSON.parse(run('npm', ['pack', '--json', '--pack-destination', temporary], stage)),
  );
  const manifest = JSON.parse(readFileSync(join(stage, 'package.json'), 'utf8'));
  assert.equal(packed.name, name);
  assert.equal(packed.version, manifest.version);
  assert.equal(manifest.publishConfig.access, 'public');
  const expected = [
    'package.json',
    'README.md',
    'CHANGELOG.md',
    'LICENSE',
    'cli.mjs',
    'design.mjs',
    'figma.mjs',
  ];
  for (const file of readdirSync(join(stage, 'src'), { recursive: true })) {
    if (file.endsWith('.ts') && !file.endsWith('.d.ts')) {
      const stem = 'dist/' + file.replaceAll('\\', '/').slice(0, -3);
      expected.push(stem + '.js', stem + '.d.ts');
    }
  }
  assert.deepEqual(packed.files.map((f) => f.path).sort(), expected.sort());
  const archive = join(temporary, packed.filename);
  const integrity = 'sha512-' + createHash('sha512').update(readFileSync(archive)).digest('base64');
  assert.equal(packed.integrity, integrity);
  mkdirSync(consumer);
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  run('npm', [
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--fetch-retries=1',
    archive,
  ]);
  const installed = join(consumer, 'node_modules', name);
  const pkg = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
  assert.equal(pkg.name, name);
  assert.equal(pkg.version, manifest.version);
  assert.deepEqual(pkg.exports['.'], { types: './dist/index.d.ts', default: './dist/index.js' });
  assert.equal(pkg.types, 'dist/index.d.ts');
  assert.equal(pkg.main, 'dist/index.js');
  writeFileSync(
    join(consumer, 'consumer.ts'),
    `
    import { compareCiSummaries,ciComparisonMarkdown,planComponentUpgrades,designSystemDependencies,compareRegistry,componentAdoption,exportRegistry,restoreRegistry,componentSnapshot,createVersion,suggestRelease,releaseBundle,publicDesignSystemSite,generateFrameworkPackage,planCompatibilityCss, qualityBreakdown, prepareReactPackage, buildImpactIndex, traceTokenImpact, generateTokenPackage, designSystemReport, planMultiAxisConsolidation, suggestVariantGrids, suggestVariantAxis, planCrossFileConsolidation, planVariantConsolidation, parseMigrationPlan, compareMigrationPlans, componentDependencyGraph, planConsolidation, planDesignMigration, summarizeTokens, standardizeComponents, generateDesignLibrary, buildTheme, auditComponentRules, scaffoldDesignSystem, componentApiReport, discoverTokens, organizeTokens, componentCatalog, planComponentMigration, checkDesignSystem, type TokenPlan } from '@tenaoshi/token-discovery';
    if (typeof planComponentMigration !== 'function' || typeof checkDesignSystem !== 'function')
      throw Error('Missing standalone migration or design CI export');
    const starter = scaffoldDesignSystem('#123456');
    if (!starter.some(f=>f.name==='Button.tsx') || !starter.some(f=>f.name==='tokens.css' && f.content.includes('#123456')))
      throw Error('Standalone React starter failed');
    const api = componentApiReport(componentCatalog([{file:'Api.tsx',code:'export function Label(p:{text:string}){return <span>{p.text}</span>} const sample=<Label/>'}]));
    if (api.diagnostics !== 1) throw Error('Component API analysis failed');
    const sources = [{file:'a.css',code:'a{color:red}b{color:#ff0000}'}];
    const plan:TokenPlan=organizeTokens(sources);
    if (!plan.entries.length || discoverTokens(sources).candidates[0]?.value !== '#ff0000')
      throw Error('Standalone discovery failed');
    const sample = [{file:'Page.jsx',code:'function Badge(props){return <span className="badge" {...props}/>} export function Page(){return <><span className="badge">New</span></>}'}];
    const catalog = componentCatalog(sample);
    if (!generateTokenPackage(plan,buildTheme(plan,[],'#123456')).some(file=>file.name==='index.d.ts'))
      throw Error('Missing typed token package');
    const impactSources=[{file:'Badge.tsx',css:'export function Badge(props){return <span style={{color:"var(--ink)"}} {...props}/>} export function Page(){return <Badge/>}'}];
    const impactPlan=organizeTokens(impactSources);
    const ink=[{id:'ink',name:'--ink',level:'primitive' as const,light:'custom:color:#123456'}];
    const dashboard=summarizeTokens(impactSources,impactPlan,ink);
    const firstVersion=createVersion(impactPlan,{tokens:ink,policy:null},'1.0.0');
    const renamedDraft={tokens:[{...ink[0],name:'--next'}],policy:null};
    const shared=exportRegistry(impactPlan,[{name:'Ocean',project:firstVersion.project}]);
    if(restoreRegistry(plan,shared.content)[0].project.tokens[0].name!=='--ink')throw Error('Registry transfer failed');
    const registered=restoreRegistry(plan,shared.content);
    const changesInRegistry=compareRegistry(registered,[{name:'Ocean',project:createVersion(impactPlan,renamedDraft,'2.0.0',firstVersion).project}]);
    if(changesInRegistry[0].status!=='update'||!changesInRegistry[0].changes.some(change=>change.breaking))throw Error('Registry sync failed');
    const sfcCatalog=componentCatalog([
      {file:'Action.vue',code:'<template><button class="cta"/></template>'},
      {file:'Screen.vue',code:'<script setup>import Action from "./Action.vue"</script><template><main><Action/><button class="cta"/></main></template>'},
    ]);
    if(componentAdoption(sfcCatalog).percent!==50||checkDesignSystem({adoption:{catalog:sfcCatalog}}).adoption?.snapshot.version!==2)throw Error('Template adoption failed');
    const snapshot=(choices:string)=>componentSnapshot(componentCatalog([
      {file:'Label.vue',code:'<script setup lang="ts">defineProps<{tone:'+choices+'}>()</script><template><span/></template>'},
      {file:'Tag.svelte',code:'<script lang="ts">export let tone:'+choices+';</script><span/>'},
    ]));
    const prior=createVersion(impactPlan,firstVersion.project,'1.1.0',firstVersion,snapshot('"cool"|"warm"'));
    const nextRelease=createVersion(impactPlan,firstVersion.project,'2.0.0',prior,snapshot('"cool"|"hot"'));
    const apiDelta=releaseBundle([prior,nextRelease]).find(file=>file.name==='component-changes.json');
    if(!apiDelta||JSON.parse(apiDelta.content).changes.length!==2)throw Error('Missing component API history');
    const contract=suggestRelease(firstVersion.project,firstVersion,{baseline:snapshot('"cool"|"warm"'),current:snapshot('"cool"|"hot"')});
    if(contract.version!=='2.0.0'||contract.compatibility?.changes.length!==2)throw Error('Component release check failed');
    const bump=suggestRelease(renamedDraft,firstVersion);
    if(bump.version!=='2.0.0'||releaseBundle([firstVersion,createVersion(impactPlan,renamedDraft,bump.version,firstVersion)]).length!==4)throw Error('Release preparation failed');
    const shim=planCompatibilityCss(impactPlan,{tokens:ink,policy:null},{tokens:[{...ink[0],name:'--new'}],policy:null});
    if(!shim.generate({'--ink':'--new'}).content.includes('--ink: var(--new)') || qualityBreakdown(dashboard.audit)?.score!==100)
      throw Error('Missing compatibility export or quality breakdown');
    for(const target of ['vue','svelte'] as const){
      const archive=generateFrameworkPackage(target,impactPlan,ink,impactSources,{components:['Badge']});
      if(!archive.some(f=>f.name.startsWith('components/'))||!archive.some(f=>f.name==='tokens.css'))throw Error('Missing framework component');
    }
    const publicSite=publicDesignSystemSite(impactPlan,ink,componentCatalog(impactSources));
    if(publicSite[0].name!=='index.html'||publicSite[0].content.includes('Badge.tsx'))throw Error('Public site contains internal source locations');
    const paths=designSystemDependencies(buildImpactIndex(impactSources,dashboard),dashboard.audit!.graph,'--ink');
    if(!paths?.components.some(row=>row.name==='Page'&&row.path.length===2))throw Error('Missing dependency path');
    const upgrade=planComponentUpgrades(snapshot('"cool"|"warm"'),componentCatalog([{file:'Label.vue',code:'<script setup lang="ts">defineProps<{tone:"cool"|"hot"}>()</script><template><span/></template>'}]));
    if(!upgrade.tasks.some(t=>t.reason==='removed-variant'))throw Error('Missing upgrade task');
    const ciBase={passed:false,checks:[{name:'Token health',score:75,minimum:80,passed:false}]};
    const ciHead={passed:true,checks:[{name:'Token health',score:90,minimum:80,passed:true}]};
    if(compareCiSummaries(ciBase,ciHead)[0].outcome!=='fixed'||!ciComparisonMarkdown(ciBase,ciHead).includes('+15'))throw Error('Missing CI comparison');
    const impact=traceTokenImpact(buildImpactIndex(impactSources,dashboard),dashboard.audit!.graph[0].sites.map(s=>({...s,name:'--ink'})));
    if(impact.components.length!==2 || !prepareReactPackage(impactPlan,ink,impactSources,{components:['Badge']}).files.length)
      throw Error('Missing component impact or selected export');
    const library = generateDesignLibrary(plan,buildTheme(plan,[],'#123456'),catalog);
    if(!library.some(f=>f.name==='index.ts' && f.content.includes('Page')) ||
      standardizeComponents(catalog).candidates.length ||
      auditComponentRules(catalog,{version:1,pascalCase:true}).total)
      throw Error('Component review or library export failed');
    const pair = [{file:'Pair.tsx', code:'function First(){return <i/>} function Second(){return <i/>} export function Parent(){return <><First/><Second/></>}'}];
    const definitions = componentCatalog(pair);
    const links = componentDependencyGraph(definitions,{file:'Pair.tsx',name:'First'});
    const migration = planDesignMigration(definitions,summarizeTokens([],organizeTokens([]),[]));
    const merge = planConsolidation(pair,{file:'Pair.tsx',left:'First',right:'Second',name:'Shared'});
    if(links.consumers[0]?.name!=='Parent' || migration.tasks[0]?.kind!=='consolidate' || merge.replacements!==2)
      throw Error('Standalone component consolidation or migration planning failed');
    const saved = parseMigrationPlan({kind:'tenaoshi-migration-plan',version:1,...migration,tasks:migration.tasks.map(t=>({...t,reviewed:true}))});
    const cross = planCrossFileConsolidation(['First','Second'].map(name=>({file:name+'.tsx',code:'export function '+name+'(){return <i/>}'})),{file:'First.tsx',left:'First',right:'Second',rightFile:'Second.tsx'});
    const variant = planVariantConsolidation([{file:'Pair.tsx',code:pair[0].code.replace('<i/>','<i className="pill" style={{color:"red"}}/>').replace('<i/>','<i className="pill" style={{color:"blue"}}/>')}],{file:'Pair.tsx',left:'First',right:'Second',name:'Pill'});
    if(compareMigrationPlans(saved,saved).reviewed.length!==1 || !cross.changes[0].content.includes('First as Second') || variant.replacements!==2)
      throw Error('Consolidation or migration tracking failed');
    const names=['BlueSmall','BlueLarge','RedSmall','RedLarge'];
    const matrix=[{file:'Grid.tsx',code:names.map((name,i)=>'function '+name+'(){return <i className="pill" style={{color:"'+(i<2?'blue':'red')+'",padding:'+(i%2?8:4)+'}}/>}').join(' ')+' export function Grid(){return <><BlueSmall/><BlueLarge/><RedSmall/><RedLarge/></>}'}];
    const gridCatalog=componentCatalog(matrix);
    const [grid]=suggestVariantGrids(gridCatalog);
    const hint=suggestVariantAxis(standardizeComponents(gridCatalog).candidates[0]);
    if(!hint.prop || planMultiAxisConsolidation(matrix,{...grid,name:'SharedPill'}).replacements!==4)
      throw Error('Variant grid generation failed');
    const report = designSystemReport(summarizeTokens([],organizeTokens([]),[]),gridCatalog,[],{language:'ja'});
    if(!report.content.includes('デザインシステムレポート')||report.content.includes('BlueSmall'))throw Error('Aggregate HTML report failed');
    const badge = catalog.components.find(c => c.name === 'Badge')!;
    const {changes} = planComponentMigration(sample,{name:badge.name,file:badge.file,sites:badge.adoption!.candidates});
    const updated = componentCatalog(changes.map(({file,content}) => ({file,code:content})));
    if(checkDesignSystem({adoption:{catalog,minimum:100}}).passed ||
       !checkDesignSystem({adoption:{catalog:updated,minimum:100}}).passed)
      throw Error('Migration did not increase adoption to 100%');
  `,
  );
  run(join(source, 'node_modules/.bin/tsc'), [
    '--strict',
    '--module',
    'NodeNext',
    '--target',
    'ES2022',
    'consumer.ts',
  ]);
  run(process.execPath, ['consumer.js']);
  // Pack the generated files and install them in a second, independent consumer.
  const tokensDir = join(temporary, 'tokens');
  const app = join(temporary, 'app');
  mkdirSync(tokensDir);
  mkdirSync(app);
  const {
    generateTokenPackage,
    generateReactPackage,
    organizeTokens,
    buildTheme,
    syncTokenProjects,
    designSystemChangelog,
    migrationGuide,
  } = await import(join(installed, 'dist/index.js'));
  const files = generateTokenPackage(
    organizeTokens([]),
    [
      {
        id: 'brand',
        level: 'primitive',
        name: '--brand',
        light: 'custom:color:#123456',
        dark: 'custom:color:#ffffff',
      },
      { id: 'action', level: 'semantic', name: '--action', light: 'brand' },
    ],
    { name: '@example/tokens', version: '1.2.3' },
  );
  for (const file of files) writeFileSync(join(tokensDir, file.name), file.content);
  const [packedTokens] = Object.values(
    JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts'], tokensDir)),
  );
  writeFileSync(join(app, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  run(
    'npm',
    [
      'install',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      join(tokensDir, packedTokens.filename),
    ],
    app,
  );
  writeFileSync(
    join(app, 'app.ts'),
    `
    import {light,dark,lightReferences,type TokenName} from '@example/tokens';
    const key:TokenName='--action';
    const value:'#123456'=light[key];
    if(value!=='#123456'||dark[key]!=='#ffffff'||lightReferences[key]!=='--brand')throw Error('Invalid token package');
  `,
  );
  run(
    join(source, 'node_modules/.bin/tsc'),
    ['--strict', '--module', 'NodeNext', '--target', 'ES2022', 'app.ts'],
    app,
  );
  run(process.execPath, ['app.js'], app);
  const css = run(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import {readFileSync} from 'node:fs'; console.log(readFileSync(new URL(import.meta.resolve('@example/tokens/tokens.css')),'utf8'))",
    ],
    app,
  );
  assert.match(css, /--action: var\(--brand\)/);
  console.log(
    'PASS: install generated npm package and consume ESM, declarations, aliases and CSS offline',
  );

  for (const api of [syncTokenProjects, designSystemChangelog, migrationGuide])
    assert.equal(typeof api, 'function');
  const reactDir = join(temporary, 'components');
  mkdirSync(reactDir);
  const plan = organizeTokens([]);
  const wrappers = generateReactPackage(
    plan,
    buildTheme(plan, [], '#123456'),
    [
      {
        file: 'Badge.tsx',
        code: 'export function Badge({tone,...props}){const colors={info:"blue",alert:"red"};return <span {...props} style={{color:colors[tone]}}/>}',
      },
    ],
    { name: '@example/ui' },
  );
  for (const file of wrappers) writeFileSync(join(reactDir, file.name), file.content);
  const [packedReact] = Object.values(
    JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts'], reactDir)),
  );
  run(
    'npm',
    [
      'install',
      '--legacy-peer-deps',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      join(reactDir, packedReact.filename),
    ],
    app,
  );
  // Supply framework peers from this checkout, without installing a second React runtime.
  mkdirSync(join(app, 'node_modules/@types'), { recursive: true });
  for (const peer of ['react', 'react-dom', '@types/react', '@types/react-dom'])
    symlinkSync(join(root, 'node_modules', peer), join(app, 'node_modules', peer), 'junction');
  writeFileSync(
    join(app, 'render.tsx'),
    `
    import {renderToStaticMarkup} from 'react-dom/server';
    import {Badge} from '@example/ui';
    import {light} from '@example/ui/tokens';
    // @ts-expect-error Invalid variant
    const invalid=<Badge tone="missing"/>;
    const html=renderToStaticMarkup(<Badge tone="alert" id="notice">Alert</Badge>);
    if(!Object.keys(light).length || html!=='<span id="notice" style="color:red">Alert</span>')throw Error(html);
  `,
  );
  run(
    join(source, 'node_modules/.bin/tsc'),
    ['--strict', '--module', 'NodeNext', '--target', 'ES2022', '--jsx', 'react-jsx', 'render.tsx'],
    app,
  );
  run(process.execPath, ['render.js'], app);
  console.log(
    'PASS: offline React install, typed variant rejection, server rendering and token imports',
  );
  for (const bin of ['tenaoshi-token-audit', 'tenaoshi-figma-sync', 'tenaoshi-design']) {
    const output = run(join(consumer, 'node_modules/.bin', bin), ['--help']);
    assert.ok(output.includes(bin));
  }
  run(process.execPath, [
    join(root, 'scripts/check-design-cli.mjs'),
    join(installed, 'design.mjs'),
  ]);
  const cli = join(installed, 'cli.mjs');
  run(process.execPath, [join(root, 'scripts/check-token-audit.mjs'), cli]);
  run(process.execPath, [join(root, 'scripts/check-design-ci.mjs'), cli]);
  // Simulate publication of the exact bytes we installed. Keep this offline and script-free.
  const report = JSON.parse(
    run(
      'npm',
      [
        'publish',
        archive,
        '--dry-run',
        '--offline',
        '--ignore-scripts',
        '--json',
        '--access=public',
        '--registry=https://registry.npmjs.org/',
      ],
      temporary,
    ),
  );
  const preview = report[name] ?? report;
  assert.equal(preview.id, packed.id);
  assert.equal(preview.integrity, integrity);
  console.log('PASS: offline npm publish dry run matches the verified tarball');
  if (process.argv[2]) copyFileSync(archive, resolve(process.argv[2]), constants.COPYFILE_EXCL);
  console.log('PASS: ' + packed.id + ' · ' + packed.files.length + ' files · ' + integrity);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
