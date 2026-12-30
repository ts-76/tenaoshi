import { expect, test } from 'vite-plus/test';
import {
  componentCatalog,
  organizeTokens,
  summarizeTokens,
  buildTheme,
} from '../../packages/token-discovery/src/index.js';
import { planDesignMigration } from '../../packages/token-discovery/src/migration-planner.js';

const catalog = componentCatalog([
  {
    file: 'App.tsx',
    code: `
function Legacy(){return <button/>}
function Other(){return <button/>}
function Old(){return <button/>}
function Fresh(){return <button/>}
const app=<><Legacy/><Old/><Old/><Fresh/></>
`,
  },
]);
const sources = [{ file: 'a.css', css: 'a{padding:8px;margin:4px}' }];
const plan = organizeTokens(sources);
const summary = summarizeTokens(sources, plan, buildTheme(plan, [], '#123456'));
test('prioritize resolved deprecations by uses, uncovered files, then non-deprecated consolidation pairs', () => {
  const result = planDesignMigration(catalog, summary, {
    version: 1,
    deprecated: { Legacy: 'Fresh', Old: 'Fresh' },
  });
  expect(result.tasks).toMatchObject([
    { kind: 'replace', count: 2, component: { name: 'Old' }, firstUse: { file: 'App.tsx' } },
    { kind: 'replace', count: 1, component: { name: 'Legacy' } },
    { kind: 'tokens', file: 'a.css', count: 2 },
    { kind: 'consolidate', left: { name: 'Fresh' }, right: { name: 'Other' }, count: 1 },
  ]);
  expect(result.limited).toBe(false);
});
test('support missing drafts and indicate unreported hotspots and incomplete scans', () => {
  const empty = componentCatalog([]);
  expect(planDesignMigration(empty, summarizeTokens(sources, plan, [])).tasks).toEqual([
    { kind: 'organize', priority: 2, count: 2 },
  ]);
  expect(
    planDesignMigration(empty, { ...summary, audit: { ...summary.audit!, hotspots: [] } }).limited,
  ).toBe(true);
  expect(planDesignMigration({ ...empty, skipped: 1 }, summary).limited).toBe(true);
  expect(() => planDesignMigration(empty, summary, { version: 1 })).toThrow();
});
