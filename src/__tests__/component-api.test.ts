import { expect, test } from 'vite-plus/test';
import {
  componentCatalog,
  componentMarkdown,
} from '../../packages/token-discovery/src/components.js';
import { componentApiReport } from '../../packages/token-discovery/src/component-api.js';

function analyze(jsx: string) {
  return componentCatalog([
    {
      file: 'Page.tsx',
      code: 'import {Badge as B} from "./Badge"; const Page = () => <>\n' + jsx + '</>',
    },
    {
      file: 'Badge.tsx',
      code: `export interface Props { tone: "onSale" | "new"; children: string; iconSize?: number }
    export const Badge = (props:Props) => <span>{props.children}</span>`,
    },
  ]);
}
test('check required props, children and spelling across aliased imports', () => {
  const catalog = analyze('<B tone="on-sale" icon_size={4}>yes</B><B tone={"off"} extra /><B/>');
  const api = catalog.components[0].api!;
  expect(api.props.map((p) => [p.name, p.uses])).toEqual([
    ['tone', 2],
    ['children', 1],
    ['iconSize', 0],
  ]);
  expect(api.diagnostics).toMatchObject([
    { kind: 'variant-name', file: 'Page.tsx', line: 2, column: 4, expected: ['onSale'] },
    { kind: 'prop-name', expected: ['iconSize'] },
    { kind: 'invalid-variant', value: 'off', expected: ['onSale', 'new'] },
    { kind: 'unknown-prop', prop: 'extra' },
    { kind: 'missing-prop', prop: 'children' },
    { kind: 'missing-prop', prop: 'tone' },
    { kind: 'missing-prop', prop: 'children' },
  ]);
  expect(componentApiReport(catalog)).toEqual({ components: 1, limited: false, diagnostics: 7 });
  expect(componentMarkdown(catalog)).toContain('Page.tsx:2:4 · variant-name');
});
test('avoid inferring missing props or variants through spreads and dynamic values', () => {
  const catalog = analyze(
    '<B tone="bad" {...attrs}/><B key="1" aria-label="a" data-id="1" tone={x}>text</B>',
  );
  expect(catalog.components[0].api).toMatchObject({ limited: true, diagnostics: [] });
});
test('use extracted maps for untyped destructuring without treating it as closed', () => {
  const catalog = componentCatalog([
    {
      file: 'Box.jsx',
      code: `function Box({size,...rest}) {const sizes = {sm:4, lg:8};return <div style={{padding:sizes[size]}} {...rest}/>}
    const App = () => <><Box extra/><Box size="large"/></>`,
    },
  ]);
  expect(catalog.components[1].api).toMatchObject({
    limited: true,
    diagnostics: [{ kind: 'invalid-variant', expected: ['sm', 'lg'] }],
  });
});
test('cap diagnostics and mark the report partial', () => {
  const catalog = analyze('<B/>'.repeat(100));
  expect(componentApiReport(catalog)).toMatchObject({ limited: true, diagnostics: 50 });
});
test('resolve local literal aliases but keep imported contracts open', () => {
  const catalog = componentCatalog([
    {
      file: 'App.tsx',
      code: `
 import type { External } from './external';
 type Tone = "dark" | "light";
 type Props = {tone:Tone};
 const Badge = (props:Props) => <span/>;
 const Remote = (props:External) => <span/>;
 const App = () => <><Badge tone="blue"/><Remote extra/></>;
 `,
    },
  ]);
  expect(catalog.components.find((d) => d.name === 'Badge')?.api?.diagnostics).toMatchObject([
    { kind: 'invalid-variant', expected: ['dark', 'light'] },
  ]);
  expect(catalog.components.find((d) => d.name === 'Remote')?.api).toMatchObject({
    limited: true,
    diagnostics: [],
  });
});
