import { parse } from '@babel/parser';
import postcss from 'postcss';
import { expect, test } from 'vite-plus/test';
import {
  exportTokens,
  organizeTokens,
  restoreProject,
} from '../../packages/token-discovery/src/index.js';
import { scaffoldDesignSystem } from '../../packages/token-discovery/src/scaffold.js';

test('starter files are deterministic and the portable project regenerates both CSS themes', () => {
  const files = scaffoldDesignSystem('#aB2345');
  expect(files).toEqual(scaffoldDesignSystem('#ab2345'));
  const starter = Object.fromEntries(files.map(({ name, content }) => [name, content]));
  expect(Object.keys(starter).sort()).toEqual([
    'Button.tsx',
    'Example.tsx',
    'README.md',
    'button.css',
    'design-system.json',
    'tokens.css',
  ]);
  expect(files).toHaveLength(6);
  const plan = organizeTokens([]);
  const project = restoreProject(plan, starter['design-system.json']);
  expect(exportTokens(plan, project.tokens, 'css')[0].content).toEqual(starter['tokens.css']);
  const themes = postcss.parse(starter['tokens.css']);
  expect(themes.nodes.map((rule) => rule.type === 'rule' && rule.selector)).toEqual([
    ':root, [data-theme="light"]',
    '[data-theme="dark"]',
  ]);
  expect(themes.first?.toString()).toContain('--brand-action: #ab2345');
  expect(themes.last?.toString()).not.toContain('--brand-action: #ab2345');
  const styles = postcss.parse(starter['button.css']);
  expect(styles.first?.toString()).toContain('./tokens.css');
  expect(styles.toString()).toContain(':focus-visible');
  for (const match of starter['button.css'].matchAll(/var\((--[\w-]+)\)/g)) {
    for (const theme of themes.nodes) expect(theme.toString()).toContain(match[1] + ':');
  }
  for (const name of ['Button.tsx', 'Example.tsx']) {
    parse(starter[name], { sourceType: 'module', plugins: ['typescript', 'jsx'] });
  }
  expect(starter['Button.tsx']).toContain("import './button.css'");
  expect(starter['Example.tsx']).toContain('aria-pressed={dark}');
});

test('invalid brand input cannot enter generated files', () => {
  for (const brand of ['#abc', '#123456ff', '#123456; color:red', 'var(--theme)']) {
    expect(() => scaffoldDesignSystem(brand)).toThrow(/opaque hex color/);
  }
});
