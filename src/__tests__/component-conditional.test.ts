import { expect, test } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import {
  componentSnapshot,
  compareComponentSnapshots,
} from '../../packages/token-discovery/src/component-compatibility.js';
import { migrateComponentProps } from '../../packages/token-discovery/src/prop-codemod.js';

test('conditional JSX keeps the public API without choosing one root for automatic edits', () => {
  const file = 'Page.tsx';
  const css = `
    export function Panel(props:{title:string}) { return ready ? <section {...props} className="card"/> : waiting; }
    export const Nested=()=> ready ? waiting : pending ? <Panel title="Hi" /> : <></>;
    export const Other=()=> ready ? render(<button/>) : null;
    const Demo=()=> <Panel title="Hello"/>;
  `;
  const catalog = componentCatalog([{ file, css }]);
  expect(catalog.components.map((c) => c.name)).toEqual(['Demo', 'Nested', 'Panel']);
  const panel = catalog.components.find((c) => c.name === 'Panel')!;
  expect(panel.uses).toHaveLength(2);
  expect(panel.tag).toBe('');
  expect(panel.fields).toEqual([]);
  expect(panel.root).toBeUndefined();
  expect(panel.forwardsChildren).toBeUndefined();
  expect(panel.adoption).toBeUndefined();
  const updated = componentCatalog([{ file, css: css.replace('title:string', '') }]);
  expect(compareComponentSnapshots(componentSnapshot(catalog), componentSnapshot(updated))).toEqual(
    [{ file, component: 'Panel', reason: 'removed-prop', prop: 'title' }],
  );
  expect(
    migrateComponentProps([{ file, css }], { file, component: 'Panel', props: { title: 'label' } }),
  ).toEqual({ files: [], count: 0 });
});
