import { diffProjects, type ProjectSnapshot } from './project-diff.js';

/** Compare two brands by public token name, including edits to the active draft. */
export function compareBrands(project: ProjectSnapshot, from: string, to: string) {
  if (!project.brands || from === to) throw Error('Choose two different brands.');
  const { active, others } = project.brands;
  function snapshot(name: string) {
    const brand = name === active ? project : others.find((row) => row.name === name);
    if (!brand) throw Error('Unknown brand.');
    // Strip the brand envelope so both sides share the same comparison namespace.
    const { tokens, policy } = brand;
    const names = new Set(tokens.map((token) => token.name));
    if (names.size !== tokens.length || names.has(''))
      throw Error('Use unique CSS variable names.');
    return { tokens, policy, names };
  }
  const base = snapshot(from),
    target = snapshot(to);
  const differences = diffProjects(base, target);
  const summary = { onlyBase: 0, onlyComparison: 0, changed: 0, identical: 0 };
  const tokens = differences.flatMap(({ token, fields, breaking }) => {
    if (token === undefined) return [];
    const status: 'onlyBase' | 'onlyComparison' | 'changed' = !base.names.has(token)
      ? 'onlyComparison'
      : !target.names.has(token)
        ? 'onlyBase'
        : 'changed';
    summary[status]++;
    return [{ name: token, status, fields, breaking }];
  });
  summary.identical = base.names.size - summary.onlyBase - summary.changed;
  return {
    from,
    to,
    summary,
    tokens,
    policy: differences.find((change) => change.kind === 'policy')?.fields[0],
  };
}
