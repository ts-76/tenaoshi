import { expect, test } from 'vite-plus/test';
import { compareMeasurements } from '../../packages/overlay/src/react-editor/selection-verification.js';
const original = {
  instanceId: 'a',
  source: 'App.tsx:3:1',
  page: '/?a',
  width: 390,
  height: 844,
  values: { color: 'red', 'rect-width': '90px' },
};
test('verification requires matching target, page and viewport and every measured value', () => {
  for (const change of [{ instanceId: 'b' }, { page: '/?b' }, { width: 844 }, { height: 843 }]) {
    const result = compareMeasurements(original, { ...original, ...change });
    expect(result.passed).toBe(false);
    expect(result.rows.every((row) => row.status === 'unavailable' && row.after === null)).toBe(
      true,
    );
  }
  expect(compareMeasurements(original, { ...original, values: {} }).passed).toBe(false);
  expect(() => compareMeasurements(original, original, { opacity: '1' })).toThrow(/not measured/);
  const changed = { ...original, values: { color: 'blue', 'rect-width': '100px' } };
  expect(compareMeasurements(original, changed, { color: 'blue' }).passed).toBe(false);
  expect(compareMeasurements(original, changed, changed.values).passed).toBe(true);
  expect(compareMeasurements(original, original).passed).toBe(true);
});

test('a JSX position change preserves verification only on the original DOM instance', () => {
  const moved = {
    ...original,
    source: 'App.tsx:4:5',
    values: { ...original.values, color: 'blue' },
  };
  expect(compareMeasurements(original, moved, { color: 'blue' }).passed).toBe(true);
  expect(
    compareMeasurements(original, { ...moved, instanceId: 'remounted' }, { color: 'blue' }).reason,
  ).toBe('target');
});
