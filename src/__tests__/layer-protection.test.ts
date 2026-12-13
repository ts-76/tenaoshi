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
