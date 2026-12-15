export type Measurement = {
  page: string;
  width: number;
  height: number;
  values: Record<string, string>;
};
export type VerificationArgs = {
  revision: string;
  instanceId: string;
  properties?: string[];
  baselineId?: string;
  expected?: Record<string, string>;
};
export type Baseline = Measurement & { instanceId: string; source: string };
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
        : before.instanceId !== after.instanceId || before.source !== after.source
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
  return { reason, rows, passed: rows.length > 0 && rows.every((row) => row.status === 'pass') };
}
