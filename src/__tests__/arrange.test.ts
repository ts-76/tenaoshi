import { expect, test } from 'vite-plus/test';
import { arrangement } from '../../packages/overlay/src/react-editor/arrange.js';
const boxes = [
  { id: 'a', x: 0, y: 40, width: 20, height: 10, translate: 'none' },
  { id: 'b', x: 35, y: 0, width: 30, height: 20, translate: '5px 2px' },
  { id: 'c', x: 90, y: 90, width: 10, height: 10, translate: 'none' },
];
test('equal gaps use visual order, preserve endpoints and include existing offsets', () => {
  expect([...arrangement([...boxes].reverse(), 'x', 'space')]).toEqual([['b', '10px 2px']]);
  expect([...arrangement(boxes, 'y', 'space')]).toEqual([['a', '0px 10px']]);
});
test('aligns edges and centers within the group bounds', () => {
  expect(arrangement(boxes, 'x', 'start').get('b')).toBe('-30px 2px');
  expect(arrangement(boxes, 'x', 'end').get('b')).toBe('40px 2px');
  expect(arrangement(boxes, 'y', 'center').get('b')).toBe('5px 42px');
  expect(() => arrangement(boxes.slice(0, 2), 'x', 'space')).toThrow(/three/);
  expect(() => arrangement([...boxes, { ...boxes[0], translate: '50%' }], 'x', 'start')).toThrow(
    /pixel/,
  );
});
