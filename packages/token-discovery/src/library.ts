import type { ComponentCatalog } from './components.js';
import { exportTokens, type TokenFile } from './export.js';
import type { DraftToken, TokenPlan } from './organize.js';

const manifest = {
  name: 'project-design-system',
  version: '0.0.0',
  private: true,
  type: 'module',
  exports: { '.': './index.ts', './tokens.css': './tokens.css', './tokens': './tokens.ts' },
  peerDependencies: { react: '>=18' },
};
const instructions = [
  '# Project design system',
  '',
  'Use a new directory inside a React workspace with a TypeScript-aware bundler.',
  'This private package ships source. It does not bundle your application.',
  '',
  '1. Review components.json for the selected exports and scan limits. Only eligible',
  '   JSX/TSX modules are listed. Local components, collisions, test/story files and',
  '   unsupported paths are omitted. Review modules for side effects before use.',
  '2. Copy each reviewed source under components/ preserving its relative path,',
  '   e.g. src/Card.tsx becomes components/src/Card.tsx. Remove unwanted exports',
  '   from index.ts. Bring over dependencies, styles and aliases, then typecheck.',
  '   Use the automatic JSX runtime and enable allowJs for JSX files.',
  '3. Link project-design-system in your app workspace. Import',
  '   "project-design-system/tokens.css" once and use the named exports from',
  '   "project-design-system". The tokens namespace contains light and dark values.',
  '   To use only tokens, import "project-design-system/tokens" directly.',
  '',
  'Review global CSS names and project paths before sharing.',
  '',
].join('\n');

function eligible(file: string) {
  return (
    file.length <= 512 &&
    /^[\w$-][\w$.-]*\.[jt]sx$/.test(file.split('/').at(-1)!) &&
    file.split('/').every((part) => /^[\w$-][\w$.-]*$/.test(part) && !part.endsWith('.')) &&
    !/(?:^|\/)(?:node_modules|__tests__|tests?|__mocks__|fixtures|stories|e2e)\/|\.(?:test|spec|stories|story|cy)\.[jt]sx$/i.test(
      file,
    )
  );
}

/** Build an in-memory source package. Never embed component bodies or copy dependencies. */
export function generateDesignLibrary(
  plan: TokenPlan,
  tokens: DraftToken[],
  catalog: ComponentCatalog,
): TokenFile[] {
  const names = new Set<string>();
  const collisions = new Set<string>();
  const paths = new Map<string, string>();
  const ambiguous = new Set<string>();
  const entries = catalog.components.flatMap(({ name, exportName, file }) => {
    if (
      !exportName ||
      !/^[A-Z][\w$]{0,127}$/.test(name) ||
      !/^[A-Za-z_$][\w$]{0,127}$/.test(exportName) ||
      !eligible(file)
    )
      return [];
    if (names.has(name)) collisions.add(name);
    names.add(name);
    // Extensionless imports must resolve unambiguously on case-insensitive file systems too.
    const stem = file.slice(0, -4).toLowerCase();
    if (paths.has(stem) && paths.get(stem) !== file) ambiguous.add(stem);
    paths.set(stem, file);
    return [{ name, source: file, exportName }];
  });
  const components = entries.filter(
    ({ name, source }) =>
      !collisions.has(name) && !ambiguous.has(source.slice(0, -4).toLowerCase()),
  );
  const lines = ["export * as tokens from './tokens';"];
  for (const { name, source, exportName } of components) {
    const binding = exportName === name ? name : exportName + ' as ' + name;
    lines.push('export { ' + binding + " } from './components/" + source.slice(0, -4) + "';");
  }
  const details = {
    components,
    omitted: catalog.components.length - components.length,
    limited: catalog.limited || catalog.skipped > 0,
  };
  return [
    { name: 'package.json', content: JSON.stringify(manifest, null, 2) + '\n' },
    { name: 'index.ts', content: lines.join('\n') + '\n' },
    ...exportTokens(plan, tokens, 'css'),
    ...exportTokens(plan, tokens, 'typescript'),
    { name: 'components.json', content: JSON.stringify(details, null, 2) + '\n' },
    { name: 'README.md', content: instructions },
  ];
}
