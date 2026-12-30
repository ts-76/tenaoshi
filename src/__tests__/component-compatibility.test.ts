import { expect, test } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import {
  componentSnapshot,
  componentCompatibility,
  compareComponentSnapshots,
} from '../../packages/token-discovery/src/component-compatibility.js';

function scan(code: string, file = './ui.tsx') {
  return componentSnapshot(componentCatalog([{ file, code }]));
}
const button = (fields: string) =>
  scan('export function Button(p:{' + fields + '}){return <button/>}');
const old = button('tone:"info"|"alert"; active?:boolean; text:string; count:number');
test('looks up exported bindings by file and export name, ignoring private and local names', () => {
  const before = scan(
    'function Local(){return <div/>} export {Local as Panel}; export default function Foo(){return <i/>} function Private(){return <div/>}',
  );
  const after = scan(
    'export function Panel(){return <div/>} export default function Bar(){return <i/>}',
  );
  expect(before.components).toHaveLength(2);
  expect(compareComponentSnapshots(before, after)).toEqual([]);
  expect(
    compareComponentSnapshots(before, scan('export default function Foo(){return <i/>}')),
  ).toEqual([{ file: 'ui.tsx', component: 'Panel', reason: 'removed-export' }]);
  expect(
    compareComponentSnapshots(before, scan('export function Panel(){return <div/>}', 'other.tsx')),
  ).toHaveLength(2);
});
test('reports concrete breaks, including newly required, narrowed and removed props', () => {
  const next = button('tone:"info"; active:boolean; count:string; id:number');
  expect(compareComponentSnapshots(JSON.parse(JSON.stringify(old)), next)).toEqual(
    [
      { prop: 'count', reason: 'changed-type' },
      { prop: 'text', reason: 'removed-prop' },
      { prop: 'tone', reason: 'removed-variant', values: ['alert'] },
      { prop: 'active', reason: 'required-prop' },
      { prop: 'id', reason: 'required-prop' },
    ].map((issue) => ({ ...issue, file: 'ui.tsx', component: 'Button' })),
  );
  expect(compareComponentSnapshots(button('tone:string'), button('tone:"info"'))[0].reason).toBe(
    'changed-type',
  );
});
test('widening, optional additions and uncertain declarations do not claim breakage', () => {
  expect(
    compareComponentSnapshots(
      old,
      button('tone?:string; active?:boolean; text:string; count:number; size?:string'),
    ),
  ).toEqual([]);
  expect(
    compareComponentSnapshots(old, scan('export function Button(p:External){return <button/>}')),
  ).toEqual([]);
  expect(compareComponentSnapshots(button('data:object'), button('data:number'))).toEqual([]);
  expect(
    compareComponentSnapshots(
      scan('export function Button(){return <button/>}'),
      button('id:number'),
    ),
  ).toMatchObject([{ reason: 'required-prop' }]);
});
test('rejects incomplete catalogs and malformed, duplicate or contradictory snapshots', () => {
  expect(() => scan('function Incomplete(')).toThrow(/complete scan/);
  expect(() => componentSnapshot({ components: [], limited: true, skipped: 0 })).toThrow(
    /complete scan/,
  );
  const entry = old.components[0];
  const prop = entry.props![0];
  for (const bad of [
    null,
    {},
    { ...old, version: 2 },
    { ...old, extra: true },
    { ...old, components: [entry, entry] },
    ...[
      null,
      { ...entry, component: '' },
      { ...entry, props: [prop, prop] },
      ...[
        { ...prop, type: 'any' },
        { ...prop, required: 1 },
        { ...prop, type: 'boolean', values: ['x'] },
        { ...prop, type: 'string', values: ['a', 'a'] },
      ].map((p) => ({ ...entry, props: [p] })),
    ].map((item) => ({ ...old, components: [item] })),
  ])
    expect(() => compareComponentSnapshots(bad, old)).toThrow(/Invalid component API snapshot/);
});

test('dynamic usage does not mask a known declaration break and unknown contracts are counted', () => {
  const current = scan(
    'export function Button(p:{tone:"info"}){return <button/>} const node=<Button {...data}/>;',
  );
  expect(componentCompatibility(button('tone:"info"|"alert"'), current)).toMatchObject({
    changes: [{ reason: 'removed-variant' }],
    uncheckedProps: 0,
  });
  expect(
    componentCompatibility(old, scan('export function Button(p:External){return <button/>}')),
  ).toEqual({ changes: [], uncheckedProps: 1 });
});

test('tracks each public export of the same component', () => {
  const code = 'export function Button(){return <button/>}';
  expect(
    compareComponentSnapshots(scan(code + ' export {Button as PrimaryButton}'), scan(code)),
  ).toEqual([{ file: 'ui.tsx', component: 'PrimaryButton', reason: 'removed-export' }]);
});
test('keeps memoized components in the public API', () => {
  const after = scan(
    'import React from "react";export const Button=React.memo((p:{tone:string})=><button/>);',
  );
  expect(compareComponentSnapshots(button('tone:string'), after)).toEqual([]);
});

test('handles React memo globals and named imports while ignoring unrelated memo functions', () => {
  const before = button('tone:string');
  for (const source of [
    'export const Button=React.memo((p:{tone:string})=><button/>);',
    'import {memo as wrap} from "react";function Inner(p:{tone:string}){return <button/>}export const Button=wrap(Inner);',
  ])
    expect(compareComponentSnapshots(before, scan(source))).toEqual([]);
  expect(
    scan('import React from "other";export const Button=React.memo(()=><button/>);').components,
  ).toEqual([]);
});
