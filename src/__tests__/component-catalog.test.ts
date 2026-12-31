import { expect, test } from 'vite-plus/test';
import { componentCatalog, componentMarkdown } from '../../packages/token-discovery/src/index.js';
test('traces direct imports, aliases, namespace and local uses without counting shadowed bindings', () => {
  const catalog = componentCatalog([
    {
      file: 'ui/Button.tsx',
      code: 'export default function Button({size}:Props){const sizes={sm:8,lg:16} as const;return <button style={{padding:sizes[size],color:"red"}}/>} export const Link=()=> <a/>;const Demo=()=> <Link/>',
    },
    {
      file: 'pages/Page.jsx',
      code: 'import Btn,{Link as Go} from "../ui/Button";import * as UI from "../ui/Button";const Page=()=> <><Btn/><Go/><UI.Link/></>;function Other(Btn){return <Btn/>}',
    },
    { file: 'other.tsx', code: 'export const Clone=()=> <a/>' },
    { file: 'broken.tsx', code: 'function Bad(' },
  ]);
  expect(catalog.skipped).toBe(1);
  const button = catalog.components.find((d) => d.name === 'Button')!;
  expect(button.uses).toHaveLength(1);
  expect(button.fields[0]).toMatchObject({
    property: 'padding',
    prop: 'size',
    values: [
      { label: 'sm', value: 8 },
      { label: 'lg', value: 16 },
    ],
  });
  expect(button.example).toEqual('<Button size="sm" />');
  const link = catalog.components.find((d) => d.name === 'Link')!;
  expect(link.uses).toHaveLength(3);
  expect(link.duplicates).toEqual(['other.tsx:1 · Clone']);
  expect(componentMarkdown(catalog)).toContain('size · padding');
});
test('does not connect ambiguous imports or evaluate dynamic values', () => {
  const catalog = componentCatalog([
    { file: 'X.tsx', code: 'export const X=()=> <div style={{color:run()}} />' },
    { file: 'X.jsx', code: 'export const X=()=> <div/>' },
    { file: 'Page.tsx', code: 'import {X} from "./X";const Page=()=> <X/>' },
  ]);
  expect(catalog.components.every((d) => !d.uses.length && !d.fields.length)).toBe(true);
});
