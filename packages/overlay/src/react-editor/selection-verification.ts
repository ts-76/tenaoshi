import type { SelectionVisualSamples } from '@tenaoshi/core';

const visualMetrics = ['contrastRatio', 'overflowX', 'overflowY', 'siblingOverlapArea'] as const;

export type Measurement = {
  page: string;
  width: number;
  height: number;
  values: Record<string, string>;
  visual?: SelectionVisualSamples;
};
export type VerificationArgs = {
  revision: string;
  instanceId: string;
  properties?: string[];
  baselineId?: string;
  expected?: Record<string, string>;
};
export type Baseline = Measurement & { instanceId: string };
export function compareMeasurements(
  before: Baseline,
  after: Baseline,
  expected?: Record<string, string>,
) {
  const reason =
    before.page !== after.page
      ? 'page'
      : before.width !== after.width || before.height !== after.height
        ? 'viewport'
        : before.instanceId !== after.instanceId
          ? 'target'
          : null;
  if (expected && Object.keys(expected).some((key) => !Object.hasOwn(before.values, key)))
    throw new Error('Expected property was not measured in this baseline.');
  const rows = Object.entries(before.values).map(([property, value]) => {
    const actual = after.values[property];
    const goal = expected?.[property] ?? value;
    const unavailable = !!reason || !actual || !value;
    return {
      property,
      before: value || null,
      after: reason ? null : actual || null,
      expected: goal || null,
      status: unavailable ? 'unavailable' : actual === goal ? 'pass' : 'fail',
    };
  });
  const visualChanges = visualMetrics.map((metric) => {
    const previous = before.visual?.[metric] ?? null;
    const actual = reason ? null : (after.visual?.[metric] ?? null);
    const delta = previous === null || actual === null ? null : actual - previous;
    // Sub-pixel layout and small contrast differences do not warrant a warning.
    const tolerance = metric === 'contrastRatio' ? 0.01 : 1;
    const improvement = metric === 'contrastRatio' ? delta : delta === null ? null : -delta;
    const status =
      improvement === null
        ? 'unavailable'
        : Math.abs(improvement) <= tolerance
          ? 'unchanged'
          : improvement > 0
            ? 'improved'
            : 'regressed';
    return { metric, before: previous, after: actual, delta, status };
  });
  return {
    reason,
    rows,
    passed: rows.length > 0 && rows.every((row) => row.status === 'pass'),
    visualChanges,
  };
}
