import { parse } from '@babel/parser';
import { expect, test } from 'vite-plus/test';
import {
  organizeTokens,
  buildTheme,
  componentCatalog,
  exportTokens,
  type ComponentCatalog,
} from '../../packages/token-discovery/src/index.js';
import { generateDesignLibrary } from '../../packages/token-discovery/src/library.js';

const plan = organizeTokens([]);
const tokens = buildTheme(plan, [], '#123456');
const lib = (catalog: ComponentCatalog) =>
  Object.fromEntries(
    generateDesignLibrary(plan, tokens, catalog).map((file) => [file.name, file.content]),
  );

test('library preserves named, aliased and default exports without copying source', () => {
  const catalog = componentCatalog([
    { file: 'src/Card.tsx', code: 'export default function Card(){return <div>secret</div>}' },
    {
      file: 'src/Button.jsx',
      code: 'export const Button=()=> <button/>; function Badge(){return <i/>} export {Badge as Notice}; function LocalOnly(){return <em/>}',
    },
  ]);
  const files = lib(catalog);
  expect(files['index.ts']).toContain("export { default as Card } from './components/src/Card';");
  expect(files['index.ts']).toContain("export { Notice as Badge } from './components/src/Button';");
  expect(files['index.ts']).toContain("export { Button } from './components/src/Button';");
  expect(Object.values(files).join('')).not.toMatch(/secret|LocalOnly/);
  expect(JSON.parse(files['package.json'])).toMatchObject({
    private: true,
    exports: { '.': './index.ts' },
  });
  expect(JSON.parse(files['components.json'])).toMatchObject({ omitted: 1, limited: false });
  expect(files['tokens.css']).toBe(exportTokens(plan, tokens, 'css')[0].content);
  expect(files['tokens.ts']).toBe(exportTokens(plan, tokens, 'typescript')[0].content);
  parse(files['index.ts'], { sourceType: 'module', plugins: ['typescript'] });
});

test('unsafe names and paths, stories, duplicate names and conflicting modules stay out of the package', () => {
  const [doc] = componentCatalog([
    { file: 'Button.tsx', code: 'export function Button(){return <button/>}' },
  ]).components;
  const components = [
    ...[
      '../Bad.tsx',
      '/private.tsx',
      'foo\\bar.jsx',
      "a';alert(1);//.tsx",
      'a.stories.jsx',
      'src/__tests__/A.jsx',
      'a.vue',
      'node_modules/pkg/Button.tsx',
    ].map((file, i) => ({ ...doc, file, name: 'Bad' + i })),
    { ...doc, exportName: "A'" },
    { ...doc, name: 'Evil);' },
    doc,
    { ...doc, file: 'Other.tsx' },
    { ...doc, file: 'Mixed.tsx', name: 'First' },
    { ...doc, file: 'mixed.jsx', name: 'Second' },
  ];
  const files = lib({ components, limited: false, skipped: 1 });
  expect(files['index.ts']).toBe("export * as tokens from './tokens';\n");
  expect(JSON.parse(files['components.json'])).toEqual({
    components: [],
    omitted: components.length,
    limited: true,
  });
  expect(() =>
    generateDesignLibrary(plan, [], { components: [], skipped: 0, limited: false }),
  ).toThrow();
});
