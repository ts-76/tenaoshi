import type { TokenAudit } from './index.js';

type Finding = Omit<TokenAudit['findings'][number], 'suggestions'>;
export type TokenBaseline = { version: 1; total: number; covered: number; findings: Finding[] };

function key(f: Finding) {
  return JSON.stringify([f.file, f.selector, f.category, f.property, f.value, f.issue]);
}
export function tokenBaseline(report: TokenAudit): TokenBaseline {
  const { total, covered } = report.coverage;
  if (report.skipped || report.limited || !total) throw Error('Incomplete or empty scan.');
  const findings = report.findings.map(
    ({ file, line, column, selector, category, property, value, issue }) => ({
      file,
      line,
      column,
      selector,
      category,
      property,
      value,
      issue,
    }),
  );
  findings.sort((a, b) =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column,
  );
  return { version: 1, total, covered, findings };
}

function validate(data: unknown): asserts data is TokenBaseline {
  const b = data as TokenBaseline;
  if (
    !b ||
    b.version !== 1 ||
    !Number.isSafeInteger(b.total) ||
    b.total < 1 ||
    !Number.isSafeInteger(b.covered) ||
    b.covered < 0 ||
    !Array.isArray(b.findings) ||
    b.findings.length !== b.total - b.covered ||
    !b.findings.every(
      (f) =>
        f &&
        [f.file, f.selector, f.property, f.value].every((v) => typeof v === 'string') &&
        f.file &&
        f.property &&
        ['color', 'spacing', 'radius', 'font-size', 'font-weight', 'line-height'].includes(
          f.category,
        ) &&
        ['literal', 'outside', 'unknown', 'mismatch'].includes(f.issue) &&
        Number.isSafeInteger(f.line) &&
        f.line > 0 &&
        Number.isSafeInteger(f.column) &&
        f.column > 0,
    )
  )
    throw Error('Invalid token baseline.');
}
export function tokenHealth(b: TokenBaseline) {
  return ((b.covered + b.findings.filter((f) => f.issue === 'literal').length / 2) * 100) / b.total;
}
export function compareTokenBaselines(previous: unknown, current: TokenBaseline) {
  validate(previous);
  validate(current);
  // Match occurrences as a multiset. Line moves do not introduce new debt.
  const remaining = new Map<string, number>();
  for (const f of previous.findings) remaining.set(key(f), (remaining.get(key(f)) ?? 0) + 1);
  const added = current.findings.filter((f) => {
    const k = key(f),
      count = remaining.get(k) ?? 0;
    if (!count) return true;
    remaining.set(k, count - 1);
    return false;
  });
  const resolved = previous.findings.filter((f) => {
    const k = key(f),
      count = remaining.get(k) ?? 0;
    if (!count) return false;
    remaining.set(k, count - 1);
    return true;
  });
  const coverageDelta =
    (current.covered * 100) / current.total - (previous.covered * 100) / previous.total;
  const healthDelta = tokenHealth(current) - tokenHealth(previous);
  return {
    added,
    resolved,
    unchanged: current.findings.length - added.length,
    coverageDelta,
    healthDelta,
    regressed: added.length > 0 || coverageDelta < 0 || healthDelta < 0,
  };
}
export type TokenDrift = ReturnType<typeof compareTokenBaselines>;
