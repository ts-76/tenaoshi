import { expect, test } from 'vite-plus/test';
import {
  prepareFrameworkPackage,
  generateFrameworkPackage,
  organizeTokens,
  buildTheme,
} from '../../packages/token-discovery/src/index.js';

const plan = organizeTokens([]);
const tokens = buildTheme(plan, [], '#123456');
const sources = [
  {
    file: 'secret/Local.tsx',
    code: 'export function Badge({tone,...props}){const colors={good:"green",bad:"red"};return <span {...props} style={{color:colors[tone],padding:8}}/>} export const Other=props=><div className="demo" {...props}/>; export const Bad=props=><span {...props} onClick={doIt}/>; function Private(){return <button/>}',
  },
];
for (const framework of ['vue', 'svelte'] as const) {
  test(framework + ' packages include only the selected portable wrappers', () => {
    const args = [framework, plan, tokens, sources] as const;
    const options = { components: ['Badge'], name: '@team/badges', version: '2.0.1' };
    const { files, review } = prepareFrameworkPackage(...args, options);
    expect(files).toEqual(generateFrameworkPackage(...args, options));
    expect(review.eligible.map((c) => c.name)).toEqual(['Badge', 'Other']);
    expect(review.omitted.map((c) => c.name)).toEqual(expect.arrayContaining(['Bad', 'Private']));
    const contents = Object.fromEntries(files.map((f) => [f.name, f.content]));
    expect(JSON.stringify(contents)).not.toMatch(/Local.tsx|secret|Other|Private|doIt/);
    const manifest = JSON.parse(contents['package.json']);
    expect(manifest).toMatchObject({
      name: '@team/badges',
      version: '2.0.1',
      private: true,
      files: expect.arrayContaining(['components', 'tokens.css', 'tokens.d.ts']),
      peerDependencies: { [framework]: framework === 'vue' ? '^3.3.0' : '^5.16.0' },
    });
    expect(contents['index.d.ts']).toContain('"bad" | "good"');
    expect(contents['index.js']).toContain('default as Badge');
    expect(contents['components/0.' + (framework === 'vue' ? 'js' : 'svelte')]).toContain('8px');
    expect(prepareFrameworkPackage(...args, { components: [] }).files).toEqual([]);
    for (const components of [['Bad'], ['Badge', 'Badge'], ['Missing'], []])
      expect(() => generateFrameworkPackage(...args, { components })).toThrow();
    expect(() =>
      generateFrameworkPackage(framework, { ...plan, limited: true }, tokens, sources),
    ).toThrow(/complete scan/);
  });
}
