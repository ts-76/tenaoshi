import { expect, test } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import { componentSnapshot } from '../../packages/token-discovery/src/component-compatibility.js';
import { planComponentUpgrades } from '../../packages/token-discovery/src/component-migration-plan.js';

const catalog = (props: string) =>
  componentCatalog([
    {
      file: 'Badge.tsx',
      code: 'export function Badge(p:{' + props + '}){return <i>private text</i>}',
    },
    {
      file: 'View.tsx',
      code: 'import { Badge as B } from "./Badge";\nconst page=<><B tone="danger" old="private content"/><B tone="cool" title="x"/><B {...args}/></>',
    },
  ]);
test('locate removed choices, missing props and prop removals without claiming unresolved callers', () => {
  const old = componentSnapshot(catalog('tone:"danger"|"cool";old?:string;size?:string'));
  const current = catalog('tone:"hot"|"cool";title:string;size?:number');
  const plan = planComponentUpgrades(old, current);
  expect(plan.callers).toHaveLength(1);
  expect(plan.callers[0].sites).toHaveLength(3);
  expect(plan.tasks).toHaveLength(4);
  for (const reason of ['removed-variant', 'required-prop', 'removed-prop']) {
    const task = plan.tasks.find((row) => row.reason === reason)!;
    expect(task.sites).toEqual([{ file: 'View.tsx', line: 2, column: expect.any(Number) }]);
    expect(task.step.length).toBeGreaterThan(0);
  }
  expect(plan.tasks.find((row) => row.reason === 'removed-variant')).toMatchObject({
    values: ['danger'],
    target: { values: ['cool', 'hot'] },
  });
  expect(plan.tasks.at(-1)).toMatchObject({
    reason: 'changed-type',
    sites: [],
    manualReview: true,
    target: { type: 'number' },
  });
  expect(JSON.stringify(plan)).not.toContain('private');
});
test('removed exports need manual review and stale or incomplete catalogs fail closed', () => {
  const original = catalog('tone:string');
  const baseline = componentSnapshot(original);
  expect(planComponentUpgrades(baseline, original).tasks).toEqual([]);
  expect(planComponentUpgrades(baseline, componentCatalog([]))).toMatchObject({
    tasks: [{ reason: 'removed-export', sites: [], manualReview: true }],
    callers: [],
  });
  expect(() => planComponentUpgrades({}, original)).toThrow(/Invalid component API/);
  expect(() => planComponentUpgrades(baseline, { ...original, limited: true })).toThrow(
    /complete scan/,
  );
});

test('separates prop diagnostics and callers by public alias and memo binding', () => {
  const scan = (fields: string) =>
    componentCatalog([
      {
        file: 'UI.tsx',
        code: `import React from 'react'; export function Button(p:{${fields}}){return <button/>} export {Button as PrimaryButton};export const StaticButton=React.memo(Button)`,
      },
      {
        file: 'App.tsx',
        code: `import {Button, PrimaryButton as P,StaticButton} from './UI';
const direct=<Button old="a"/>;
const alias=<P old="b"/>;
const wrapped=<StaticButton old="c"/>;`,
      },
    ]);
  const current = JSON.parse(JSON.stringify(scan('next?:string')));
  const plan = planComponentUpgrades(componentSnapshot(scan('old:string')), current);
  for (const [index, name] of ['Button', 'PrimaryButton', 'StaticButton'].entries()) {
    const sites = [{ file: 'App.tsx', line: index + 2, column: expect.any(Number) }];
    expect(plan.tasks.find((t) => t.component === name)?.sites).toEqual(sites);
    expect(plan.callers.find((c) => c.component === name)?.sites).toEqual(sites);
  }
});
