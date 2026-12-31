import { expect, test } from 'vite-plus/test';
import {
  generateTokenPackage,
  tokenPackageManifest,
  organizeTokens,
} from '../../packages/token-discovery/src/index.js';

test('validate package identity and keep generated packages private', () => {
  expect(
    JSON.parse(tokenPackageManifest({ name: '@team/ui-tokens', version: '2.0.1' }).content),
  ).toMatchObject({ name: '@team/ui-tokens', version: '2.0.1', private: true });
  for (const name of [
    '',
    '../../escape',
    'a/b',
    '@team/../tokens',
    '@team',
    'Upper',
    'node_modules',
    'a'.repeat(215),
  ])
    expect(() => tokenPackageManifest({ name })).toThrow();
  for (const version of ['', '1', 'v1.0.0', '1.00.0', '1.2.3-beta', '9999999999999999.0.0'])
    expect(() => tokenPackageManifest({ version })).toThrow();
});

test('ship only compiled token values and references from the chosen draft', () => {
  const plan = organizeTokens([{ file: 'private.css', code: '.secret{color:#123456}' }]);
  const files = generateTokenPackage(plan, [
    {
      id: 'a',
      level: 'primitive',
      name: '--brand',
      light: 'color:#123456',
      dark: 'custom:color:#ffffff',
    },
    { id: 'b', level: 'semantic', name: '--link', light: 'a' },
  ]);
  expect(files.map((f) => f.name)).toEqual([
    'package.json',
    'index.js',
    'index.d.ts',
    'tokens.css',
    'README.md',
  ]);
  expect(JSON.stringify(files)).not.toMatch(/private\.css|\.secret/);
  expect(files[1].content).toContain('"--link": "--brand"');
  expect(files[2].content).toContain('"--link": "#ffffff"');
  expect(files[3].content).toContain('--link: var(--brand)');
  expect(() => generateTokenPackage(plan, [])).toThrow();
});
