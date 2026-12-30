import {
  componentCompatibility,
  publicBindings,
  usesBinding,
  componentSnapshot,
  type ComponentBreak,
} from './component-compatibility.js';
import type { ComponentApiIssue } from './component-api.js';
import type { ComponentCatalog } from './components.js';

const instructions = {
  'removed-export':
    'Find imports of the old export and review a replacement before changing consumers.',
  'removed-prop': 'Remove the old prop or map it to a supported prop after checking behavior.',
  'required-prop': 'Supply the required prop and verify that spread attributes provide it.',
  'changed-type': 'Check each supplied value against the new type and convert it where necessary.',
  'removed-variant': 'Select a supported variant and review the visual result.',
} as const;

function matches(change: ComponentBreak, issue: ComponentApiIssue) {
  if (issue.prop !== change.prop) return false;
  switch (change.reason) {
    case 'removed-prop':
      return issue.kind === 'unknown-prop' || issue.kind === 'prop-name';
    case 'required-prop':
      return issue.kind === 'missing-prop';
    case 'removed-variant':
      return (
        (issue.kind === 'invalid-variant' || issue.kind === 'variant-name') &&
        issue.value !== undefined &&
        change.values?.includes(issue.value)
      );
    case 'changed-type':
      return issue.kind === 'invalid-variant' || issue.kind === 'variant-name';
    default:
      return false;
  }
}

/** Keep diagnostic locations distinct from possible callers. Removed exports no longer
 * have resolved callers in the current catalog. Never infer a replacement by name. */
export function planComponentUpgrades(baseline: unknown, catalog: ComponentCatalog) {
  const current = componentSnapshot(catalog);
  const { changes, uncheckedProps } = componentCompatibility(baseline, current);
  const key = (file: string, name: string) => JSON.stringify([file, name]);
  const docs = new Map(
    catalog.components.flatMap((doc) =>
      publicBindings(doc).map((name) => [key(doc.file, name), doc] as const),
    ),
  );
  const contracts = new Map(
    current.components.map((entry) => [key(entry.file, entry.component), entry]),
  );
  const callers = new Map<
    string,
    { file: string; component: string; sites: { file: string; line: number; column: number }[] }
  >();
  const location = ({ file, line, column }: { file: string; line: number; column: number }) => ({
    file,
    line,
    column,
  });
  const tasks = changes.map((change) => {
    const id = key(change.file, change.component);
    const doc = docs.get(id);
    const target = contracts.get(id)?.props?.find((prop) => prop.name === change.prop);
    const sites =
      doc?.api?.diagnostics
        .filter((issue) => usesBinding(doc, issue, change.component) && matches(change, issue))
        .map(location) ?? [];
    if (doc && !callers.has(id))
      callers.set(id, {
        file: change.file,
        component: change.component,
        sites: doc.uses.filter((site) => usesBinding(doc, site, change.component)).map(location),
      });
    return {
      ...change,
      step: instructions[change.reason],
      sites,
      target: target ?? null,
      manualReview:
        !doc?.api ||
        doc.api.limited ||
        change.reason === 'changed-type' ||
        /\.(vue|svelte)$/i.test(change.file) ||
        !sites.length,
    };
  });
  tasks.sort((a, b) => b.sites.length - a.sites.length);
  return {
    kind: 'tenaoshi-component-upgrades',
    version: 1,
    tasks,
    callers: [...callers.values()],
    uncheckedProps,
  };
}
export type ComponentUpgradePlan = ReturnType<typeof planComponentUpgrades>;
