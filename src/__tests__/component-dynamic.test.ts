import { expect, test } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import { migrateComponentProps } from '../../packages/token-discovery/src/prop-codemod.js';

const file = 'ui/Button.tsx';
const button = {
  file,
  css: 'export default function Button(props:{title:string}){return <button/>} export const Link=()=> <a/>',
};
const page = {
  file: 'app/Page.tsx',
  css: `
import load from 'next/dynamic';
import Static from '../ui/Button';
const Lazy=load(()=>import('../ui/Button'),{ssr:false});
const Alias=load(()=>import('../ui/Button').then(mod=>mod.Link));
function Page(){return <><Lazy title="Hello"/><Alias/><Static title="Hi"/></>}
function Shadow(Lazy){return <Lazy/>}
`,
};
test('Next dynamic references contribute to use counts and dependencies but never to prop edits', () => {
  const catalog = componentCatalog([page, button]);
  const byName = (name: string) => catalog.components.find((doc) => doc.name === name)!;
  expect(byName('Button').uses).toHaveLength(2);
  expect(byName('Link').uses).toHaveLength(1);
  expect(byName('Page').dependencies).toEqual([
    { file, name: 'Button', uses: 2 },
    { file, name: 'Link', uses: 1 },
  ]);
  const result = migrateComponentProps([page, button], {
    file,
    component: 'default',
    props: { title: 'label' },
  });
  expect(result.count).toBe(1);
  expect(result.files[0].css).toBe(page.css.replace('Static title', 'Static label'));
});
test('ambiguous paths and noncanonical loaders are not resolved', () => {
  const invalid = {
    file: page.file,
    css: `
import load from 'next/dynamic';
const dynamic=fn=>fn();
const Local=dynamic(()=>import('../ui/Button'));
const Unknown=load(()=>import(path));
const Wrong=load(()=>import('../ui/Button').then(mod=>other.Link));
const Spread=load(()=>import('../ui/Button'),{...options});
const Page=()=> <><Local/><Unknown/><Wrong/><Spread/></>;
`,
  };
  for (const sources of [
    [button, invalid],
    [button, page, { file: 'ui/Button.ts', css: '' }],
  ]) {
    const catalog = componentCatalog(sources);
    expect(catalog.skipped).toBe(0);
    expect(catalog.components.every((c) => !c.uses.length)).toBe(true);
  }
});
