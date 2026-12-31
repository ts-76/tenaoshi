import { expand, css, type TokenFile } from './export.js';
import { restoreProject } from './project.js';
import type { TokenPlan } from './organize.js';
import type { ProjectSnapshot } from './project-diff.js';

// Compare the active CSS exports, including individual typography properties.
export function planCompatibilityCss(
  plan: TokenPlan,
  before: ProjectSnapshot,
  after: ProjectSnapshot,
) {
  function rows(project: ProjectSnapshot) {
    const active = restoreProject(
      plan,
      JSON.stringify({
        kind: 'tenaoshi-design-system',
        version: 1,
        tokens: project.tokens,
        policy: null,
      }),
    );
    return expand(plan, active.tokens);
  }
  const previous = rows(before);
  const current = rows(after);
  css(current, false);
  const occupied = new Set(current.map((row) => row.name));
  // Defining an external reference could change its meaning or introduce a cycle.
  for (const row of current)
    for (const cell of [row.light, row.dark])
      if (cell?.value.startsWith('--')) occupied.add(cell.value);
  const missing = previous.filter((row) => !current.some((next) => next.name === row.name));
  const choices = missing.map((row) => ({
    name: row.name,
    targets: occupied.has(row.name)
      ? []
      : current
          .filter(
            (next) =>
              next.category === row.category &&
              (!row.light || next.light) &&
              (!row.dark || next.dark),
          )
          .map((next) => next.name),
  }));
  function generate(replacements: Record<string, string>): TokenFile {
    const entries = Object.entries(replacements);
    if (!entries.length) throw Error('Select a replacement first.');
    const aliases = entries.map(([name, ref]) => {
      const i = choices.findIndex((choice) => choice.name === name);
      if (i < 0 || !choices[i].targets.includes(ref)) throw Error('Invalid compatibility mapping.');
      const row = missing[i];
      return {
        ...row,
        light: row.light && { ...row.light, ref },
        dark: row.dark && { ...row.dark, ref },
      };
    });
    return { name: 'token-compatibility.css', content: css(aliases, false) + '\n' };
  }
  return { choices: structuredClone(choices), generate };
}
