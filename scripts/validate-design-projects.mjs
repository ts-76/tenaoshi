import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  analyzeTokens,
  organizeTokens,
  suggestTokenDraft,
  exportTokens,
  planTokenMigration,
  componentCatalog,
  auditRules,
  auditTokens,
} from '../packages/token-discovery/dist/index.js';

const projects = [
  ['ghq-sector', '65aea625b33e61715718952d66371198cd69f06a', 'ui/src'],
  ['fumiiro', '91fae59011ed50cc81a9fc208ae6585d1b277a6b', 'packages/fumiiro/src/studio'],
  ['stream-clocks-next', '8f5792d5e73c29109375e55d2d00b263860511e8', '.'],
];

function snapshot([name, revision, scope]) {
  const cwd = resolve(process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? '..', name);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const paths = git('ls-tree', '-r', '-z', '--name-only', revision, '--', scope)
    .split('\0')
    .filter(Boolean);
  const read = (file) => git('cat-file', 'blob', revision + ':' + file);
  const sources = paths
    .filter((file) => /\.(s?css|[jt]sx|vue|astro|svelte)$/i.test(file))
    .map((file) => ({ file, css: read(file) }));
  return { name, revision, cwd, read, paths, sources };
}
function measure({ name, revision, sources }) {
  const plan = organizeTokens(sources, { maxOccurrences: 20000 });
  const catalog = componentCatalog(sources);
  const { usage } = analyzeTokens(sources, { maxOccurrences: 20000 });
  const draft = suggestTokenDraft(plan);
  const metrics = {
    name,
    revision,
    files: sources.length,
    entries: plan.entries.length,
    skipped: plan.skipped,
    limited: plan.limited,
    components: catalog.components.length,
    uses: catalog.components.reduce((sum, c) => sum + c.uses.length, 0),
    publicComponents: catalog.components.filter((c) => c.exportName).length,
    directReferences: usage.variables,
    otherDeclarations: usage.otherDeclarations,
    componentSkipped: catalog.skipped,
    componentLimited: catalog.limited,
    tokens: draft.length,
  };
  if (!draft.length) return { metrics, changes: [] };
  assert.ok(exportTokens(plan, draft, 'css')[0].content);
  const migration = planTokenMigration(sources, plan, draft);
  const choices = migration.sites.flatMap((s, i) => (s.options.length === 1 ? [[i, 0]] : []));
  const changes =
    choices.length && migration.destinations.length
      ? migration.preview(choices, migration.destinations[0]).changes
      : [];
  const updated = sources.map((s) => ({
    file: s.file,
    css: changes.find((c) => c.file === s.file)?.content ?? s.css,
  }));
  const rules = auditRules(plan, draft);
  const coverage = (files) => auditTokens(files, rules, { maxOccurrences: 20000 }).coverage;
  const next = organizeTokens(updated, { maxOccurrences: 20000 });
  const remaining = planTokenMigration(updated, next, draft).sites.length;
  Object.assign(metrics, {
    sites: migration.sites.length,
    excluded: migration.excluded,
    contextual: migration.sites.filter((s) => s.contextual).length,
    radius10: migration.sites.filter((s) => s.property === 'border-radius' && s.before === '10px')
      .length,
    selected: changes.length ? choices.length : 0,
    changedFiles: changes.length,
    remaining,
    before: coverage(sources),
    after: coverage(updated),
  });
  return { metrics, changes };
}

for (const project of projects) {
  const input = snapshot(project);
  const { metrics, changes } = measure(input);
  console.log(JSON.stringify(metrics));
  if (process.env.TENAOSHI_SASS && input.name === 'stream-clocks-next') {
    const { createRequire } = await import('node:module');
    const sass = createRequire(import.meta.url)(resolve(process.env.TENAOSHI_SASS));
    const scss = changes.filter((c) => c.file.endsWith('.scss'));
    assert.ok(scss.length);
    for (const { before, content } of scss) {
      const compile = (source) => sass.compileString(source).css;
      const migrated = compile(content);
      assert.notEqual(migrated, compile(before));
      // Compare the entire compiled sheet, including selectors expanded by @extend.
      const restored = migrated.replace(/var\(--[\w-]+, ([^()]+)\)/g, (_, fallback) => fallback);
      assert.ok(
        restored === compile(before),
        'Compiled SCSS changed beyond variable substitutions',
      );
      console.log('PASS: SCSS compile and fallback round trip', sass.info.split('\n')[0]);
    }
  }
  if (process.argv.includes('--visual') && input.name !== 'stream-clocks-next') {
    assert.ok(changes.length, 'Expected a nonempty migration for visual verification');
    const { compare } = await import('./validate-design-render.mjs');
    await compare(input, changes);
  }
}
