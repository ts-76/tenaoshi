import { expect, test } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import { componentDependencyGraph } from '../../packages/token-discovery/src/component-graph.js';

test('resolved JSX edges count uses per owner, not other functions, top-level JSX or shadowed bindings', () => {
  const catalog = componentCatalog([
    { file: 'ui/Item.tsx', code: 'export function Item(){return <i/>}' },
    {
      file: 'Page.tsx',
      code: `import {Item as I} from './ui/Item';
 const standAlone=<I/>;
 function List(){ function Nested(){return <I/>} return <section><I/>{[1].map(i=><I key={i}/>)}</section>}
 const Other=(I)=> <I/>;
 function Page(){return <List/>}`,
    },
  ]);
  const result = componentDependencyGraph(catalog, { file: 'ui/Item.tsx', name: 'Item' });
  expect(result.consumers).toMatchObject([{ name: 'List', uses: 2, depth: 1 }]);
  expect(result.indirectConsumers).toMatchObject([{ name: 'Page', depth: 2 }]);
  expect(result.cycle).toBe(false);
  expect(result.limited).toBe(false);
  expect(
    componentDependencyGraph(catalog, { name: 'List', file: 'Page.tsx' }).dependencies,
  ).toMatchObject([{ name: 'Item', uses: 2 }]);
});
test('cycles terminate and diamond consumers have the shortest distance only once', () => {
  const catalog = componentCatalog([
    {
      file: 'A.jsx',
      code: `
 function A(){return <D/>}
 function B(){return <A/>}
 function C(){return <A/>}
 function D(){return <><B/><C/></>}
 function Recursive(){return <Recursive/>}`,
    },
  ]);
  const result = componentDependencyGraph(catalog, { file: 'A.jsx', name: 'A' });
  expect(result.cycle).toBe(true);
  expect(result.indirectConsumers).toMatchObject([{ name: 'D', depth: 2 }]);
  expect(result.consumers.map((x) => x.name)).toEqual(['B', 'C']);
  expect(componentDependencyGraph(catalog, { file: 'A.jsx', name: 'Recursive' })).toMatchObject({
    cycle: true,
    consumers: [],
    indirectConsumers: [],
  });
});
test('template imports and namespace bindings stay distinct even with identical local component names', () => {
  const catalog = componentCatalog([
    {
      file: 'Page.vue',
      code: '<script setup>import Tile from "./Tile.vue"</script><template><Tile/></template>',
    },
    { file: 'Tile.vue', code: '<template><div/></template>' },
    { file: 'Tile.tsx', code: 'export function Tile(){return <span/>}' },
    { file: 'App.tsx', code: 'import * as UI from "./Tile.tsx";export default ()=> <UI.Tile/>' },
    { file: 'Bad.tsx', code: 'const src=' },
  ]);
  expect(componentDependencyGraph(catalog, { file: 'Tile.vue', name: 'Tile' })).toMatchObject({
    limited: true,
    consumers: [{ name: 'Page' }],
  });
  expect(
    componentDependencyGraph(catalog, { file: 'Tile.tsx', name: 'Tile' }).consumers,
  ).toMatchObject([{ name: 'App' }]);
  expect(() => componentDependencyGraph(catalog, { file: 'missing.tsx', name: 'Tile' })).toThrow();
});
