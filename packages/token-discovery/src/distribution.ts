import { css, expand, moduleFiles, type TokenFile } from './export.js';
import type { DraftToken, TokenPlan } from './organize.js';

type PackageOptions = { name?: string; version?: string };

export function tokenPackageManifest({
  name = 'project-design-tokens',
  version = '0.1.0',
}: PackageOptions = {}): TokenFile {
  if (
    typeof name !== 'string' ||
    name.length > 214 ||
    !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) ||
    ['node_modules', 'favicon.ico'].includes(name.split('/').at(-1)!)
  )
    throw Error('Use a lowercase npm package name.');
  if (
    typeof version !== 'string' ||
    version.length > 48 ||
    !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version) ||
    version.split('.').some((part) => !Number.isSafeInteger(Number(part)))
  )
    throw Error('Use a stable version such as 1.0.0.');
  const manifest = {
    name,
    version,
    private: true,
    type: 'module',
    main: './index.js',
    types: './index.d.ts',
    exports: {
      '.': { types: './index.d.ts', default: './index.js' },
      './tokens.css': './tokens.css',
    },
    files: ['index.js', 'index.d.ts', 'tokens.css'],
    sideEffects: ['./tokens.css'],
  };
  return { name: 'package.json', content: JSON.stringify(manifest, null, 2) + '\n' };
}

/** Installable without a build, project sources, or a framework runtime. */
export function generateTokenPackage(
  plan: TokenPlan,
  tokens: DraftToken[],
  options?: PackageOptions,
): TokenFile[] {
  const rows = expand(plan, tokens);
  for (const row of rows) {
    for (const mode of ['light', 'dark'] as const) {
      const value = row[mode]?.value;
      if (value && /^(?:--|\$)/.test(value))
        throw Error('Resolve external references before packaging tokens.');
    }
  }
  return [
    tokenPackageManifest(options),
    ...moduleFiles(rows),
    { name: 'tokens.css', content: css(rows, false) + '\n' },
    {
      name: 'README.md',
      content: [
        '# Design tokens',
        '',
        'Run `npm pack` in this directory. Install the resulting tarball in your application.',
        'Use the package name in package.json to import light, dark, lightReferences and darkReferences.',
        'TypeScript also exposes TokenName. Import the tokens.css subpath once in your stylesheet or bundler.',
        'Use data-theme="dark" for the dark values. The package is private by default.',
        'Review the generated values and package metadata before sharing.',
        '',
      ].join('\n'),
    },
  ];
}

export function reactPackageManifest(options: PackageOptions = {}): TokenFile {
  const file = tokenPackageManifest({ name: 'project-design-components', ...options });
  const manifest = JSON.parse(file.content);
  manifest.peerDependencies = { react: '>=18' };
  manifest.files.push('tokens.js', 'tokens.d.ts');
  manifest.exports['./tokens'] = { types: './tokens.d.ts', default: './tokens.js' };
  return { ...file, content: JSON.stringify(manifest, null, 2) + '\n' };
}

export type PortableFramework = 'vue' | 'svelte';
export function frameworkPackageManifest(
  framework: PortableFramework,
  options: PackageOptions = {},
): TokenFile {
  if (framework !== 'vue' && framework !== 'svelte') throw Error('Unknown component framework.');
  const file = reactPackageManifest({ name: 'project-design-' + framework, ...options });
  const manifest = JSON.parse(file.content);
  manifest.peerDependencies = framework === 'vue' ? { vue: '^3.3.0' } : { svelte: '^5.16.0' };
  manifest.files.push('components');
  if (framework === 'svelte') {
    manifest.svelte = './index.js';
    manifest.exports['.'] = { types: './index.d.ts', svelte: './index.js', default: './index.js' };
  }
  return { ...file, content: JSON.stringify(manifest, null, 2) + '\n' };
}
