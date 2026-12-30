import { test, expect } from 'vite-plus/test';
import { readRenderedAudit } from '../../packages/overlay/src/react-editor/rendered-audit-result.js';

const sample = { tag: 'span', source: 'Card.tsx:2:8', size: 16, threshold: 4.5, ratio: 4.5 };
test('rendered audit separates unknowns, threshold failures and small text', () => {
  const unknown = { ...sample, ratio: null },
    small = { ...sample, size: 10 },
    failed = { ...sample, ratio: 4.49 };
  expect(
    readRenderedAudit({
      limited: true,
      samples: [unknown, sample, small, failed, { ...sample, ratio: 3, threshold: 3 }],
    }),
  ).toEqual({ limited: true, checked: 4, unresolved: 1, findings: [small, failed, unknown] });
});
test('rendered audit rejects malformed or oversized bridge responses', () => {
  for (const samples of [
    Array(401).fill(sample),
    [null],
    [{ ...sample, tag: {} }],
    [{ ...sample, ratio: NaN }],
    [{ ...sample, size: -1 }],
    [{ ...sample, source: 'a'.repeat(241) }],
    [{ ...sample, threshold: 0 }],
  ]) {
    expect(() => readRenderedAudit({ limited: false, samples })).toThrow();
  }
});
