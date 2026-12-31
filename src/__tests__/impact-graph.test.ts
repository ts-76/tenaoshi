import { expect, test } from 'vite-plus/test';
import { organizeTokens, summarizeTokens } from '../../packages/token-discovery/src/index.js';
import {
  buildImpactIndex,
  designSystemDependencies,
  traceTokenImpact,
} from '../../packages/token-discovery/src/impact-graph.js';
import { tokenImpact } from '../../packages/overlay/src/react-editor/token-graph.js';

const sources = [
  {
    file: 'Badge.tsx',
    css: 'export const Badge=()=> <span style={{color:"var(--ink)"}}/>; export const Other=()=> <span/>;',
  },
  {
    file: 'Head.tsx',
    css: 'import {Badge as B} from "./Badge";export function Head(){return <B/>}',
  },
  {
    file: 'Page.tsx',
    css: 'import {Head} from "./Head"; export function Page(){return <Head/>} const root=<Page/>;',
  },
  { file: 'theme.css', css: 'body{color:var(--ink)}' },
];
function report(files: typeof sources) {
  const summary = summarizeTokens(files, organizeTokens(files), [
    { id: 'a', name: '--brand', level: 'primitive', light: 'custom:color:#123456' },
    { id: 'b', name: '--alternate', level: 'primitive', light: 'custom:color:#ffffff' },
    { id: 'c', name: '--ink', level: 'semantic', light: 'a', dark: 'b' },
  ]);
  const index = buildImpactIndex(files, summary);
  return (mode: 'light' | 'dark') =>
    traceTokenImpact(index, tokenImpact(summary.audit!.graph, '--brand', mode)!.sites);
}

test('resolve alias sites through imports without inferring CSS owners or routes', () => {
  const trace = report(sources);
  const light = trace('light');
  expect(light.components.map((c) => c.path.map((d) => d.name))).toEqual([
    ['Badge'],
    ['Badge', 'Head'],
    ['Badge', 'Head', 'Page'],
  ]);
  expect(light.components[2].tokens).toEqual(['--ink']);
  expect(light.unattributed).toBe(1);
  expect(light.files).toEqual(['Badge.tsx', 'Head.tsx', 'Page.tsx', 'theme.css']);
  expect(trace('dark').components).toEqual([]);
});
test('bound cycles, resolve inline callbacks only and report partial scans', () => {
  const result = report([
    {
      file: 'View.tsx',
      css: 'function A(){return <B/>} function B(){return <A>{list.map(x=><i style={{color:"var(--ink)"}}/>)}</A>} function C(){const hidden=()=> <b style={{color:"var(--ink)"}}/>;return <i/>}',
    },
    { file: 'Broken.tsx', css: 'function X() { !' },
  ])('light');
  expect(result.components.map((c) => c.path.at(-1)?.name)).toEqual(['B', 'A']);
  expect(result.unattributed).toBe(1);
  expect(result.limited).toBe(true);
});

test('serialize all downstream consumer edges and usage locations including unowned roots', () => {
  const input = [
    ...sources,
    { file: 'Main.tsx', css: 'import {Page} from "./Page";const root=<Page/>;' },
    {
      file: 'Company.tsx',
      css: 'import {Badge} from "./Badge"; import {Head} from "./Head"; export function Company(){return <><Badge/><Head/></>}',
    },
  ];
  const summary = summarizeTokens(input, organizeTokens(input), [
    { id: 'base', name: '--brand', level: 'primitive', light: 'custom:color:#123456' },
    { id: 'alt', name: '--night', level: 'primitive', light: 'custom:color:#ffffff' },
    { id: 'role', name: '--ink', level: 'semantic', light: 'base', dark: 'alt' },
  ]);
  const index = buildImpactIndex(input, summary);
  const graph = summary.audit!.graph;
  const result = designSystemDependencies(index, graph, '--brand')!;
  expect(result.aliases.map((a) => a.path)).toEqual(['--brand', '--brand → --ink']);
  const get = (name: string) => result.components.find((item) => item.name === name)!;
  expect(get('Page').path).toEqual([get('Badge').id, get('Head').id, get('Page').id]);
  expect(get('Company').path).toEqual([get('Badge').id, get('Company').id]);
  expect(get('Head').consumers).toContain(get('Company').id);
  expect(result.sites.find((s) => s.file === 'Badge.tsx')?.owner).toBe(get('Badge').id);
  expect(result.sites.find((s) => s.file === 'theme.css')?.owner).toBeUndefined();
  expect(get('Page').uses).toContainEqual({ file: 'Main.tsx', line: 1, column: 40 });
  expect(JSON.stringify(result)).not.toMatch(/function Company|#123456|import /);
  expect(designSystemDependencies(index, graph, '--brand', 'dark')!.components).toEqual([]);
  expect(designSystemDependencies(index, graph, '--missing')).toBeUndefined();
});
