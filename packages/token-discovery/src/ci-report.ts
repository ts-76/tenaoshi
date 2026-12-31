/** Only aggregate values and fixed labels may reach a shared job summary. */
const metrics = {
  'Token coverage': ['percent', 'minimum', 'covered', 'total'],
  'Token health': ['score', 'minimum'],
  'File health': ['lowest', 'minimum', 'belowMinimum', 'measured'],
  'Token policy violations': ['total'],
  'Token drift': ['added', 'resolved', 'coverageDelta', 'healthDelta'],
  'Contrast failures': ['total', 'checked', 'unresolved'],
  'Component API breaks': ['total', 'uncheckedProps'],
  'Component violations': ['total', 'partialApis'],
  'Breaking changes': ['total'],
  'Component adoption': ['percent', 'minimum', 'previousPercent', 'regressed'],
} as const;

type Name = keyof typeof metrics;
type Check = { name: Name; passed: boolean; [key: string]: number | string | boolean | null };
function invalid(): never {
  throw Error('Invalid design system CI summary. Use --ci --json output.');
}
function readSummary(input: unknown) {
  const data = input as { passed: boolean; checks: Check[] };
  if (
    !data ||
    typeof data.passed !== 'boolean' ||
    !Array.isArray(data.checks) ||
    !data.checks.length ||
    data.checks.length > Object.keys(metrics).length
  )
    invalid();
  const result = new Map<Name, Check>();
  for (const row of data.checks) {
    if (
      !row ||
      typeof row.name !== 'string' ||
      !Object.hasOwn(metrics, row.name) ||
      result.has(row.name) ||
      typeof row.passed !== 'boolean'
    )
      invalid();
    const keys = metrics[row.name];
    const templates = row.name === 'Component adoption' && row.templates === true;
    if (Object.keys(row).length !== keys.length + 2 + Number(templates)) invalid();
    for (const key of keys) {
      const value = row[key];
      if (key === 'previousPercent' && value === null) continue;
      if (key === 'regressed') {
        if (typeof value !== 'boolean') invalid();
        continue;
      }
      if (typeof value !== 'number' || !Number.isFinite(value)) invalid();
      if (key === 'coverageDelta' || key === 'healthDelta') {
        if (Math.abs(value) > 100) invalid();
      } else if (['minimum', 'lowest', 'score', 'percent', 'previousPercent'].includes(key)) {
        if (value < 0 || value > 100) invalid();
      } else if (!Number.isSafeInteger(value) || value < 0) invalid();
    }
    result.set(row.name, row);
  }
  if (data.passed !== data.checks.every((c) => c.passed)) invalid();
  return result;
}

export function compareCiSummaries(base: unknown, head: unknown) {
  const before = readSummary(base),
    after = readSummary(head);
  return Array.from(new Set([...after.keys(), ...before.keys()]), (name) => {
    const a = before.get(name),
      b = after.get(name);
    const scopeChanged = !!a && !!b && name === 'Component adoption' && a.templates !== b.templates;
    const outcome = !a
      ? 'added'
      : !b
        ? 'removed'
        : scopeChanged
          ? 'scope changed'
          : a.passed === b.passed
            ? 'unchanged'
            : b.passed
              ? 'fixed'
              : 'new failure';
    const values = metrics[name].map((key) => {
      const from = a?.[key] ?? null,
        to = b?.[key] ?? null;
      const delta =
        !scopeChanged && typeof from === 'number' && typeof to === 'number' ? to - from : null;
      return { key, from, to, delta };
    });
    return { name, outcome, previousPassed: a?.passed ?? null, passed: b?.passed ?? null, values };
  });
}

export function ciComparisonMarkdown(base: unknown, head: unknown) {
  const rows = compareCiSummaries(base, head);
  const format = (n: number | string | boolean | null) =>
    n === null ? '—' : typeof n === 'number' ? String(Number(n.toFixed(4))) : String(n);
  const status = (pass: boolean | null) => (pass === null ? '—' : pass ? 'Pass' : 'Fail');
  const lines = [
    '## Design system • ' + (rows.some((r) => r.passed === false) ? 'Fail' : 'Pass'),
    '',
    '| Check | Result | Metric | Base | Current | Change |',
    '| --- | --- | --- | ---: | ---: | ---: |',
  ];
  for (const row of rows) {
    const outcome =
      row.outcome === 'unchanged'
        ? status(row.passed)
        : status(row.previousPassed) + ' → ' + status(row.passed) + ' (' + row.outcome + ')';
    for (const { key, from, to, delta } of row.values) {
      if (to === null && from === null) continue;
      const pp =
        key === 'percent' ||
        key === 'previousPercent' ||
        key === 'coverageDelta' ||
        (key === 'minimum' && ['Component adoption', 'Token coverage'].includes(row.name));
      const diff =
        delta === null ? '—' : (delta > 0 ? '+' : '') + format(delta) + (pp ? ' pp' : '');
      lines.push(
        '| ' +
          row.name +
          ' | ' +
          outcome +
          ' | ' +
          key.replace(/[A-Z]/g, (l) => ' ' + l.toLowerCase()) +
          ' | ' +
          format(from) +
          ' | ' +
          format(to) +
          ' | ' +
          diff +
          ' |',
      );
    }
  }
  return lines.join('\n') + '\n';
}
