import { expect, test } from 'vite-plus/test';
import {
  organizeTokens,
  validateTokenDraft,
  type DraftToken,
} from '../../packages/token-discovery/src/index.js';

const plan = organizeTokens([
  {
    file: 'theme.css',
    css: ':root{--brand:#2563eb;--surface:#fff;--space-1:8px;--radius-md:6px}.card{padding:8px 16px;gap:24px;color:#2564eb;border-radius:6px;font-size:14px;line-height:1.5}',
  },
  { file: 'Card.tsx', code: '<Card style={{padding: 8}} />' },
]);

test('organizes one-off scales, definitions, combinations and naming suggestions', () => {
  const find = (key: string) => plan.entries.find((e) => e.key === key);
  expect(find('spacing:8px')).toMatchObject({ count: 2, suggested: '--space-1' });
  expect(find('spacing:16px')?.suggested).toBe('--space-2');
  expect(find('radius:6px')?.suggested).toBe('--radius-md');
  expect(find('color:#2563eb')?.suggested).toBe('--brand');
  expect(find('color:#2564eb')?.group).toBe(find('color:#2563eb')?.group);
  expect(find('typography:14px / – / 1.5')?.count).toBe(1);
  expect(plan.step).toBe(8);
  expect(new Set(plan.entries.map((e) => e.suggested)).size).toBe(plan.entries.length);
});
const base: DraftToken = {
  id: 'p',
  level: 'primitive',
  name: '--brand',
  light: 'color:#2563eb',
  dark: 'color:#ffffff',
  merge: ['color:#2564eb'],
};
const role: DraftToken = { id: 's', level: 'semantic', name: '--action', light: 'p' };
const item: DraftToken = { id: 'c', level: 'component', name: '--button', light: 's' };

test('validates layered references, dark overrides and color choices', () => {
  expect(() => validateTokenDraft(plan, [item, role, base])).not.toThrow();
  expect(() => validateTokenDraft(plan, [base, { ...role, light: 's' }])).toThrow(/reference/);
  expect(() => validateTokenDraft(plan, [base, role, { ...item, dark: 'p' }])).toThrow(/reference/);
  expect(() => validateTokenDraft(plan, [base, { ...role, name: base.name }])).toThrow(/unique/);
  expect(() => validateTokenDraft(plan, [base, { ...role, id: 'p' }])).toThrow(/ID/);
  expect(() => validateTokenDraft(plan, [{ ...base, dark: 'spacing:8px' }])).toThrow(/category/);
  expect(() => validateTokenDraft(plan, [{ ...base, merge: ['color:#ffffff'] }])).toThrow(
    /consolidation/,
  );
  expect(() => validateTokenDraft(plan, [{ ...base, dark: 'color:#2564eb' }])).toThrow(
    /consolidation/,
  );
  expect(() => validateTokenDraft(plan, [{ ...base, light: 'color:#000000' }])).toThrow(/Missing/);
});

test('respects category names and reserves unresolved variables', () => {
  const { entries } = organizeTokens([
    {
      file: 'a.css',
      css: ':root{--space-1:var(--base);--space-md:8px;--radius-md:8px;--text-sm:14px}.a{padding:4px 8px;border-radius:8px}',
    },
  ]);
  expect(entries.find((row) => row.key === 'radius:8px')?.suggested).toBe('--radius-md');
  expect(entries.find((row) => row.key === 'spacing:8px')?.suggested).toBe('--space-md');
  expect(entries.find((row) => row.key === 'spacing:4px')?.suggested).toBe('--space-2');
  expect(entries.find((row) => row.key === 'font-size:14px')?.suggested).toBe('--text-sm');
});

test('ranks semantic roles including references and only consolidates nearby pixels into observed grid values', () => {
  const plan = organizeTokens([
    {
      file: 'a.css',
      css: ':root{--ink:red}.danger{color:red}.danger:hover{color:var(--ink)}.card{background:red;padding:7px 8px 9px;gap:10px;margin:1rem}',
    },
  ]);
  expect(plan.entries.find((e) => e.value === '#ff0000')?.roles).toMatchObject([
    { name: '--color-text-danger', count: 2 },
    { name: '--color-surface-default', count: 1 },
  ]);
  const token: DraftToken = {
    id: 's',
    name: '--space',
    light: 'spacing:8px',
    level: 'primitive',
    merge: ['spacing:7px', 'spacing:9px'],
  };
  expect(() => validateTokenDraft(plan, [token])).not.toThrow();
  for (const key of ['spacing:10px', 'spacing:1rem'])
    expect(() => validateTokenDraft(plan, [{ ...token, merge: [key] }])).toThrow(/consolidation/);
  expect(() =>
    validateTokenDraft(plan, [{ ...token, light: 'spacing:7px', merge: ['spacing:9px'] }]),
  ).toThrow(/consolidation/);
});
