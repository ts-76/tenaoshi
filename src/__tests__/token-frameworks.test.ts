import { expect, test } from 'vite-plus/test';
import {
  organizeTokens,
  componentCatalog,
  auditTokens,
  auditRules,
  planTokenMigration,
  adoptionReport,
  tokenBaseline,
} from '../../packages/token-discovery/src/index.js';
const sources = [
  {
    file: 'Card.vue',
    css: '<script setup lang="ts">defineProps<{label:string}>()</script>\n<template><button style="padding:8px" :class="dynamic">Save</button></template>\n<style scoped>.danger{color:red}</style>',
  },
  {
    file: 'Panel.svelte',
    css: '<script>import Card from "./Card.vue";export let open;</script>\n<div class="p-[9px]"><Card /></div>',
  },
  {
    file: 'Page.astro',
    css: '---\nimport Panel from "./Panel.svelte";\ninterface Props { title:string }\n---\n<Panel/><section style="padding:7px"></section>',
  },
  { file: 'base.css', css: '.safe{padding:7px}' },
];
test('collects static SFC styles and template references without proposing source edits there', () => {
  const plan = organizeTokens(sources);
  expect(plan.skipped).toBe(0);
  const rows = [
    {
      id: 'p',
      level: 'primitive' as const,
      light: 'spacing:8px',
      name: '--inset',
      merge: ['spacing:7px', 'spacing:9px'],
    },
  ];
  const audit = auditTokens(sources, auditRules(plan, rows));
  expect(audit.findings.map((f) => [f.file, f.line])).toEqual([
    ['Card.vue', 2],
    ['Card.vue', 3],
    ['Panel.svelte', 2],
    ['Page.astro', 5],
    ['base.css', 1],
  ]);
  expect(planTokenMigration(sources, plan, rows).sites.map((s) => s.file)).toEqual(['base.css']);
  expect(componentCatalog(sources).components).toMatchObject([
    { name: 'Card', signature: 'defineProps<{label:string}>()', uses: [{ file: 'Panel.svelte' }] },
    { name: 'Page', uses: [] },
    { name: 'Panel', uses: [{ file: 'Page.astro' }] },
  ]);
  const base = tokenBaseline(audit);
  base.findings[0].file = '<script>alert(1)</script>';
  const html = adoptionReport(base);
  expect(html).toContain('&lt;script&gt;');
  expect(html).not.toContain('<script>');
  expect(html).toContain('40.0 / 100');
});
