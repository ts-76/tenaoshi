import { expect, test } from 'vite-plus/test';
import {
  auditComponentRules,
  componentCatalog,
  parseComponentRules,
  checkDesignSystem,
} from '../../packages/token-discovery/src/index.js';

const catalog = componentCatalog([
  {
    file: 'Old.tsx',
    code: 'export function Old_Button(props: { icon_size?: number; tone: string; "data-id"?:string }) { return <button/> }',
  },
  {
    file: 'Page.tsx',
    code: 'import {Old_Button as B} from "./Old";\nconst page = <B tone="red" />',
  },
]);

test('component rules distinguish definitions from deprecated aliased uses', () => {
  const report = auditComponentRules(catalog, {
    version: 1,
    pascalCase: true,
    camelCaseProps: true,
    deprecated: { Old_Button: 'Button' },
    forbiddenProps: { Old_Button: ['tone'] },
  });
  expect(report).toMatchObject({
    total: 4,
    limited: false,
    partialApis: 0,
    findings: [
      { rule: 'component-name', file: 'Old.tsx' },
      {
        rule: 'deprecated',
        component: 'Old_Button',
        file: 'Page.tsx',
        line: 2,
        replacement: 'Button',
      },
      { rule: 'prop-name', prop: 'icon_size' },
      { rule: 'forbidden-prop', prop: 'tone' },
    ],
  });
  expect(
    checkDesignSystem({
      components: { catalog, rules: { version: 1, deprecated: { Unused: 'Button' } } },
    }).passed,
  ).toBe(true);
  expect(
    checkDesignSystem({ components: { catalog, rules: { version: 1, pascalCase: true } } }).passed,
  ).toBe(false);
});
test('reject invalid or empty rules, replacement chains and incomplete CI scans', () => {
  for (const input of [
    null,
    {},
    { version: 1 },
    { version: 2, pascalCase: true },
    { version: 1, pascalCase: 1 },
    { version: 1, camelCaseProps: true, extra: 1 },
    { version: 1, deprecated: { Old: 'New', New: 'Current' } },
    { version: 1, forbiddenProps: { Old: 'color' } },
  ])
    expect(() => parseComponentRules(input)).toThrow();
  expect(() =>
    checkDesignSystem({
      components: { catalog: { ...catalog, skipped: 1 }, rules: { version: 1, pascalCase: true } },
    }),
  ).toThrow(/complete catalog/);
});
test('bound output while preserving totals and reporting partial API coverage', () => {
  const many = componentCatalog([
    {
      file: 'Page.tsx',
      code:
        'function Old({size}){return <button/>} const buttons=<>' + '<Old/>'.repeat(220) + '</>',
    },
  ]);
  const report = auditComponentRules(many, {
    version: 1,
    camelCaseProps: true,
    deprecated: { Old: 'Button' },
  });
  expect(report.total).toBe(220);
  expect(report.findings).toHaveLength(200);
  expect(report.partialApis).toBe(1);
});
