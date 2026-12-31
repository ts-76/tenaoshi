import { test, expect } from 'vite-plus/test';
import { compareBrands } from '../../packages/token-discovery/src/brand-comparison.js';
import type { ProjectSnapshot } from '../../packages/token-discovery/src/project-diff.js';

const color = { id: 'red', name: '--red', light: 'color:#ff0000', level: 'primitive' } as const;
const link = { id: 'action', name: '--action', light: 'red', level: 'semantic' } as const;
const project: ProjectSnapshot = {
  tokens: [color, link],
  policy: null,
  brands: {
    active: 'Base',
    others: [
      { name: 'Ocean', tokens: [{ ...color, dark: 'custom:color:#112233' }, link], policy: null },
      {
        name: 'Sky',
        tokens: [
          { ...color, id: 'sky', name: '--sky' },
          { ...link, light: 'sky' },
        ],
        policy: { naming: 'kebab-case', deprecated: {}, exceptions: [] },
      },
    ],
  },
};
test('dark edits propagate into aliases while public names match', () => {
  const result = compareBrands(project, 'Base', 'Ocean');
  expect(result.summary).toEqual({ changed: 2, identical: 0, onlyBase: 0, onlyComparison: 0 });
  expect(result.tokens.find((t) => t.name === '--action')?.fields).toEqual([
    { field: 'dark', before: '--red → color:#ff0000', after: '--red → color:#112233' },
  ]);
  expect(result.policy).toBeUndefined();
});
test('compare two inactive brands by name and retain policy and missing directions', () => {
  const result = compareBrands(project, 'Ocean', 'Sky');
  expect(result.summary).toEqual({ changed: 1, identical: 0, onlyBase: 1, onlyComparison: 1 });
  expect(result.tokens.find((t) => t.name === '--sky')?.status).toBe('onlyComparison');
  expect(result.tokens.find((t) => t.name === '--red')?.status).toBe('onlyBase');
  expect(result.policy?.after).toContain('kebab-case');
  expect(compareBrands(project, 'Sky', 'Ocean').policy?.before).toEqual(result.policy?.after);
});
test('an alias redirect is visible at equal resolved values and unsaved changes are compared', () => {
  const result = compareBrands(project, 'Base', 'Sky');
  expect(result.tokens.find((t) => t.name === '--action')?.fields[0]).toMatchObject({
    before: '--red → color:#ff0000',
    after: '--sky → color:#ff0000',
  });
  const edited = {
    ...project,
    tokens: [
      { ...link, light: 'a' },
      { ...color, id: 'a', dark: 'color:#112233' },
    ],
  };
  expect(compareBrands(edited, 'Ocean', 'Base').summary.identical).toBe(2);
  expect(compareBrands({ ...project, tokens: [] }, 'Base', 'Ocean').summary.onlyComparison).toBe(2);
});
test('reject unknown, identical, and ambiguous selections', () => {
  expect(() => compareBrands(project, 'Base', 'Other')).toThrow(/Unknown brand/);
  expect(() => compareBrands(project, 'Base', 'Base')).toThrow(/different brands/);
  expect(() => compareBrands({ ...project, tokens: [color, color] }, 'Base', 'Ocean')).toThrow(
    /unique CSS/,
  );
});
