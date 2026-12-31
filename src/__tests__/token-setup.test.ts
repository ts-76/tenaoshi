import { test, expect } from 'vite-plus/test';
import {
  auditAccessibility,
  organizeTokens,
  suggestTokenDraft,
  buildTheme,
  themePalette,
  contrastRatio,
  exportTokens,
  validateTokenDraft,
} from '../../packages/token-discovery/src/index.js';
const css = (code: string) => [{ file: 'demo.css', code }];
const plan = organizeTokens(
  css('.a{color:red;gap:8px}.b{color:red;gap:8px}.c{color:red;padding:4px}'),
);

test('rank suggestions, keep references, suppress duplicates and respect the draft limit', () => {
  const draft = suggestTokenDraft(plan);
  expect(draft[0].light).toBe('color:#ff0000');
  expect(draft.some((t) => t.level === 'semantic' && t.light === draft[0].id)).toBe(true);
  expect(draft.some((t) => t.light === 'spacing:4px')).toBe(false);
  expect(suggestTokenDraft(plan, draft)).toEqual(draft);
  const next = suggestTokenDraft(plan, draft, 1);
  expect(next.slice(0, draft.length)).toEqual(draft);
  expect(next.some((t) => t.light === 'spacing:4px')).toBe(true);
  const many = Array.from({ length: 199 }, (_, i) => ({
    id: 'auto' + i,
    name: '--a' + i,
    level: 'primitive' as const,
    light: 'custom:color:#aaaaaa',
  }));
  expect(suggestTokenDraft(plan, many)).toHaveLength(200);
  expect(() => buildTheme(plan, many, '#abcdef')).toThrow();
});

test('reserve unresolved CSS names across semantic suggestions and theme generation', () => {
  for (const value of ['var(--accent)', 'calc(2 * 4px)', 'var(--' + 'x'.repeat(130) + ')']) {
    const plan = organizeTokens(
      css(`:root{--color-action:${value};--color-text-primary:${value}}a{color:#fff}b{color:#fff}`),
    );
    const draft = suggestTokenDraft(plan);
    expect(draft.some((row) => row.level === 'primitive')).toBe(true);
    expect(draft.some((row) => row.name === '--color-text-primary')).toBe(false);
    expect(() => buildTheme(plan, [], '#123456')).toThrow(/name already in use/);
  }
});

test('reuse only unambiguous names when exporting an automatic draft', () => {
  for (const dark of ['#fff', 'var(--alternate)']) {
    const sources = [
      {
        file: 'base.css',
        css: ':root{--ink:#000;--accent:red}a{color:#000;background:red}b{color:#000;background:red}',
      },
      { file: 'dark.css', css: `[data-theme="dark"]{--ink:${dark};--accent:#f00}` },
    ];
    for (const input of [sources, [...sources].reverse()]) {
      const plan = organizeTokens(input);
      const output = exportTokens(plan, suggestTokenDraft(plan), 'css')[0].content;
      expect(output).not.toContain('--ink:');
      expect(output).toContain('--accent: #ff0000;');
      expect(output).toContain(': #000000;');
    }
  }
});

test('custom values stay typed, while vanished scan values remain errors', () => {
  const token = {
    id: 'one',
    name: '--space',
    level: 'primitive' as const,
    light: 'custom:spacing:9px',
  };
  expect(exportTokens(plan, [token], 'css')[0].content).toContain('--space: 9px');
  for (const light of [
    'spacing:9px',
    'custom:spacing:9px;display:none',
    'custom:spacing:9px 5px',
    'custom:color:url(foo)',
    'custom:font-weight:1001',
  ]) {
    expect(() => validateTokenDraft(plan, [{ ...token, light }])).toThrow();
  }
  expect(() => validateTokenDraft(plan, [{ ...token, dark: 'custom:color:#aaaaaa' }])).toThrow();
  const light = 'custom:typography:13px / 600 / 1.4';
  expect(exportTokens(plan, [{ ...token, light }], 'css')[0].content).toContain('13px');
});
test('brand palettes export light and dark values without overwriting existing tokens', () => {
  for (const brand of ['#000000', '#ffffff', '#777777', '#aA2211']) {
    const palette = themePalette(brand);
    for (const mode of [1, 2])
      expect(contrastRatio(palette[2][mode], palette[3][mode])).toBeGreaterThanOrEqual(4.5);
    const theme = buildTheme(plan, [], brand);
    expect(theme).toHaveLength(8);
    expect(exportTokens(plan, theme, 'css')[0].content).toContain(
      '--color-action: var(--brand-action)',
    );
    expect(exportTokens(plan, theme, 'dtcg')).toHaveLength(2);
    expect(() => buildTheme(plan, theme, brand)).toThrow();
  }
});
test('contrast uses local pairs, skips ambiguous variables and treats small text separately', () => {
  const result = auditAccessibility(
    css(
      ':root{--ink:#777;--theme:red}.dark{--theme:black}.a{color:var(--ink);background:white;font-size:11px}.b{color:#777;background:white;font-size:19px;font-weight:700}.c{color:var(--theme);background:white}.d{color:red}.d{background:white}.e{color:#0008;background:white}',
    ),
  );
  expect(result).toMatchObject({ checked: 2, unresolved: 3, limited: false });
  expect(result.findings.map((f) => f.issue)).toEqual(['small-text', 'contrast']);
  expect(contrastRatio('#ffffff', '#000000')).toBe(21);
  expect(
    auditAccessibility(css('.a{color:var(--text);background:white}'), { maxOccurrences: 1 })
      .limited,
  ).toBe(true);
  expect(
    auditAccessibility([
      { file: 'A.tsx', code: '<p style={{color:"white",backgroundColor:"#eee",fontSize:10}}/>' },
    ]).findings,
  ).toHaveLength(2);
});
