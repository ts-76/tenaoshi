import { tokenHealth, type TokenBaseline } from './drift.js';
import type { TokenAudit, TokenDashboard } from './index.js';

type Finding = TokenBaseline['findings'][number];
export type QualityImprovement = Pick<Finding, 'file' | 'issue' | 'line' | 'column'> & {
  count: number;
  gain: number;
};

/** Rank audit filters by health points recoverable if every finding in the
 * group becomes a valid token reference, holding the scan size constant.
 * The first location is an example. Missing measurements never imply 100%. */
export function qualityBreakdown(audit: TokenDashboard['audit']) {
  const baseline = audit?.baseline;
  if (!baseline) return null;
  const groups = new Map<string, QualityImprovement>();
  for (const { file, issue, line, column } of baseline.findings) {
    const key = JSON.stringify([file, issue]);
    const group = groups.get(key) ?? { file, issue, line, column, count: 0, gain: 0 };
    group.count++;
    group.gain = (group.count * (issue === 'literal' ? 50 : 100)) / baseline.total;
    groups.set(key, group);
  }
  const improvements = [...groups.values()].sort((a, b) => b.gain - a.gain);
  return { score: tokenHealth(baseline), improvements };
}

/** Same half credit as tokenHealth, before rounding. Files with no measured sites are absent. */
export function fileHealth(report: TokenAudit, minimum: number) {
  if (!Number.isFinite(minimum) || minimum < 0 || minimum > 100)
    throw Error('Invalid minimum file health.');
  if (report.skipped || report.limited || !report.files.length)
    throw Error('File health requires a complete non-empty scan.');
  const literals = new Map<string, number>();
  for (const { file, issue } of report.findings)
    if (issue === 'literal') literals.set(file, (literals.get(file) ?? 0) + 1);
  const scores = report.files
    .map(({ file, covered, total }) => {
      const score = (100 * (covered + (literals.get(file) ?? 0) / 2)) / total;
      return { file, score, total };
    })
    .sort((a, b) => a.score - b.score);
  return { minimum, scores, belowMinimum: scores.filter((row) => row.score < minimum).length };
}
