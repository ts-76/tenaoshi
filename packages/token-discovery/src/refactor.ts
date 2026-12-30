import { expand } from './export.js';
import type { TokenPolicy } from './governance.js';
import { draftEntries, type DraftToken, type TokenPlan } from './organize.js';
import { exportProject, type BrandSet } from './project.js';

export type TokenRefactor =
  | { action: 'rename'; source: string; name: string }
  | { action: 'redirect' | 'merge'; source: string; target: string };

// Alias edges use stable IDs. Governance and exported references use CSS names.
export function refactorTokens(
  plan: TokenPlan,
  rows: DraftToken[],
  policy: TokenPolicy | null,
  op: TokenRefactor,
  brands: BrandSet | null = null,
) {
  exportProject(plan, rows, policy, brands);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const entries = draftEntries(plan, rows);
  function category(row: DraftToken) {
    while (row.level !== 'primitive') row = byId.get(row.light)!;
    return entries.get(row.light)!.category;
  }
  const source = byId.get(op.source);
  if (!source) throw Error('Missing source token.');
  const before = expand(plan, rows);
  let tokens: DraftToken[];
  let destination: string;
  if (op.action === 'rename') {
    if (source.name === op.name) throw Error('Choose a different name.');
    destination = op.name;
    tokens = rows.map((row) => (row === source ? { ...row, name: destination } : row));
  } else {
    if (op.action !== 'merge' && op.action !== 'redirect') throw Error('Invalid refactor action.');
    const target = byId.get(op.target);
    if (
      !target ||
      target === source ||
      target.level !== source.level ||
      category(source) !== category(target)
    )
      throw Error('Choose another token of the same level and category.');
    destination = target.name;
    let redirects = 0;
    tokens = rows
      .filter((row) => op.action !== 'merge' || row !== source)
      .map((row) => {
        if (op.action === 'merge' && row === target && source.merge?.length)
          return { ...row, merge: [...(row.merge ?? []), ...source.merge] };
        if (row.level === 'primitive' || (row.light !== source.id && row.dark !== source.id))
          return row;
        redirects++;
        return {
          ...row,
          ...(row.light === source.id ? { light: target.id } : {}),
          ...(row.dark === source.id ? { dark: target.id } : {}),
        };
      });
    if (op.action === 'redirect' && !redirects) throw Error('No draft references to redirect.');
  }
  const after = expand(plan, tokens);
  const next = new Map(after.map((row) => [row.name, row]));
  const previous = new Map(before.map((row) => [row.name, row]));
  // A scanned var(--name) is external, not an ID edge. Do not silently capture or orphan it.
  for (const row of before)
    for (const cell of [row.light, row.dark]) {
      if (cell?.value.startsWith('--') && previous.has(cell.value) !== next.has(cell.value))
        throw Error('This change would affect an external variable reference.');
    }
  if (policy && op.action !== 'redirect') {
    // Only rename emitted parts. A missing typography part may share its
    // would-be name with an unrelated scalar token.
    const levels = ['primitive', 'semantic', 'component'];
    const dependencies = rows.filter(
      (row) => row === source || levels.indexOf(row.level) < levels.indexOf(source.level),
    );
    const names = new Set(
      expand(plan, dependencies)
        .filter((row) => row.level === source.level)
        .map((row) => row.name),
    );
    const replace = (name: string) =>
      names.has(name) ? destination + name.slice(source.name.length) : name;
    if (
      op.action === 'merge' &&
      Object.keys(policy.deprecated).some((name) => replace(name) !== name)
    )
      throw Error('Remove the deprecation rule before merging this token.');
    policy = {
      ...policy,
      deprecated: Object.fromEntries(
        Object.entries(policy.deprecated).map(([name, value]) => [replace(name), replace(value)]),
      ),
      exceptions: policy.exceptions.map((row) => ({ ...row, token: replace(row.token) })),
    };
  }
  exportProject(plan, tokens, policy, brands);
  const impact = [];
  for (const name of new Set([...previous.keys(), ...next.keys()])) {
    const from = previous.get(name),
      to = next.get(name);
    if (JSON.stringify(from) !== JSON.stringify(to)) impact.push({ name, before: from, after: to });
  }
  return { tokens, policy, impact };
}
