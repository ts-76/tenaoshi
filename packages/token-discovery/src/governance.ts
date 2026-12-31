import type { AuditRules } from './export.js';
import type { Occurrence } from './index.js';

export type PolicyException = {
  token: string;
  file: string;
  property: string;
  expires: string;
  reason: string;
};
export type TokenPolicy = {
  naming: 'any' | 'kebab-case';
  deprecated: Record<string, string>;
  exceptions: PolicyException[];
};
type Violation =
  | { issue: 'naming'; token: string }
  | { issue: 'deprecated'; token: string; replacement: string; site: Occurrence }
  | { issue: 'expired'; exception: PolicyException };

function invalid(): never {
  throw Error('Invalid token policy. Check naming, replacements and dated exceptions.');
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function date(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
function key(token: string, file: string, property: string) {
  return JSON.stringify([token, file, property]);
}
export function governance(rules: AuditRules, today: string) {
  const policy = rules.policy;
  if (policy === undefined) return;
  if (
    !object(policy) ||
    Object.keys(policy).some((k) => !['naming', 'deprecated', 'exceptions'].includes(k)) ||
    !['any', 'kebab-case'].includes(policy.naming) ||
    !object(policy.deprecated) ||
    !Array.isArray(policy.exceptions) ||
    !date(today)
  )
    invalid();
  const categories = new Map(rules.tokens.map((t) => [t.name, t.category]));
  const replacements = new Map(Object.entries(policy.deprecated));
  for (const [name, replacement] of replacements) {
    if (
      !categories.has(name) ||
      categories.get(name) !== categories.get(replacement) ||
      replacements.has(replacement)
    )
      invalid();
  }
  const violations: Violation[] = [];
  if (policy.naming === 'kebab-case')
    for (const token of categories.keys()) {
      if (!/^--[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(token))
        violations.push({ issue: 'naming', token });
    }
  const exceptions = new Map<string, PolicyException>();
  for (const entry of policy.exceptions) {
    if (
      !object(entry) ||
      Object.keys(entry).length !== 5 ||
      ![entry.token, entry.file, entry.property, entry.reason, entry.expires].every(
        (v) => typeof v === 'string' && v.trim(),
      ) ||
      !replacements.has(entry.token) ||
      !date(entry.expires)
    )
      invalid();
    const id = key(entry.token, entry.file, entry.property);
    if (exceptions.has(id)) invalid();
    exceptions.set(id, entry);
    if (entry.expires < today) violations.push({ issue: 'expired', exception: entry });
  }
  let waived = 0;
  return {
    record(site: Occurrence, token: string) {
      const replacement = replacements.get(token);
      if (!replacement) return;
      const exception = exceptions.get(key(token, site.file, site.property));
      if (exception && exception.expires >= today) {
        waived++;
        return;
      }
      violations.push({ issue: 'deprecated', token, replacement, site });
    },
    report() {
      return { violations, waived };
    },
  };
}
