import { expect, test } from 'vite-plus/test';
import { layerProtection } from '../../packages/overlay/src/react-editor/layer-protection.js';
import type { Layer } from '../../packages/overlay/src/react-editor/editor-model.js';

const row = (instanceId: string, children: Layer[] = [], id = instanceId): Layer => ({
  name: 'div',
  id,
  instanceId,
  children,
});
const a = row('a', [row('leaf')], 'shared');
const b = row('b', [], 'shared');
const tree = [row('parent', [a, b, row('other')])];

test('locks protect nested edits, ancestor moves and shared writes without hiding peers', () => {
  const state = layerProtection(tree, new Set(['a']), new Set(['a']));
  expect(state.blocked).toEqual(new Set(['parent', 'a', 'leaf', 'b']));
  expect(state.invisible).toEqual(new Set(['a', 'leaf']));
  expect(state.locked).toEqual(new Set(['a']));
});
test('reordering retains toggles while remount and removal never transfer them', () => {
  const ids = new Set(['a']);
  const before = layerProtection([b, a], ids, ids);
  expect([...before.hidden]).toEqual(['a']);
  for (const layers of [[b], [b, row('new', [], 'shared')], []]) {
    const next = layerProtection(layers, before.locked, before.hidden);
    expect(next).toEqual(layerProtection([]));
  }
});
test('revealing a parent preserves independently hidden children', () => {
  const state = layerProtection(tree, new Set(['parent']), new Set(['parent', 'b']));
  expect(state.invisible).toEqual(state.blocked);
  state.hidden.delete('parent');
  expect([...layerProtection(tree, state.locked, state.hidden).invisible]).toEqual(['b']);
});

test('crossing the depth cutoff keeps locks on the same branch and drops Hide', () => {
  const before = layerProtection(tree, new Set(['a']), new Set(['a']));
  const boundary = row('boundary');
  boundary.canvasDescendants = [
    { instanceId: 'middle', parentId: 'boundary', id: '' },
    { instanceId: 'a', parentId: 'middle', id: 'shared' },
    { instanceId: 'leaf', parentId: 'a', id: 'leaf' },
    { instanceId: 'sibling', parentId: 'middle', id: 'sibling' },
  ];
  const deep = layerProtection([row('root', [boundary, b])], before.locked, before.hidden);
  expect(deep.deepLocks).toEqual(new Map([['a', '#a · shared']]));
  expect(deep.hidden.size).toBe(0);
  expect(deep.invisible.size).toBe(0);
  expect(deep.blocked).toEqual(new Set(['root', 'boundary', 'middle', 'a', 'leaf', 'b']));
  const returned = layerProtection(tree, deep.locked, deep.hidden);
  expect(returned.locked).toEqual(before.locked);
  expect(returned.deepLocks.size).toBe(0);
  expect(returned.hidden.size).toBe(0);
  expect(layerProtection([b], deep.locked)).toEqual(layerProtection([]));
});

test('identical nested labels remain distinguishable and stable after reordering', () => {
  const boundary = row('boundary');
  const ids = new Set(['frame:7', 'frame:8']);
  boundary.canvasDescendants = [...ids].map((instanceId) => ({
    instanceId,
    parentId: 'boundary',
    id: 'shared',
    label: 'Save',
  }));
  const first = layerProtection([boundary], ids);
  expect([...first.deepLocks.values()]).toEqual(['#7 · Save', '#8 · Save']);
  boundary.canvasDescendants.reverse();
  expect(layerProtection([boundary], ids).deepLocks).toEqual(first.deepLocks);
});
