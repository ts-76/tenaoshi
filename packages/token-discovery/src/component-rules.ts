import type { ComponentCatalog, ComponentDoc } from './components.js';

export type ComponentRules = {
  version: 1;
  pascalCase?: boolean;
  camelCaseProps?: boolean;
  deprecated?: Record<string, string>;
  forbiddenProps?: Record<string, string[]>;
};
type Finding = Pick<ComponentDoc, 'file' | 'line' | 'column'> & {
  component: string;
  rule: 'component-name' | 'prop-name' | 'deprecated' | 'forbidden-prop';
  prop?: string;
  replacement?: string;
};
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z_$][a-zA-Z0-9_$-]{0,127}$/.test(value);
}
function validMap(value: unknown, valid: (entry: unknown) => boolean) {
  return (
    object(value) &&
    Object.keys(value).length <= 200 &&
    Object.entries(value).every(([key, item]) => identifier(key) && valid(item))
  );
}

export function parseComponentRules(input: unknown): ComponentRules {
  if (
    !object(input) ||
    input.version !== 1 ||
    Object.keys(input).some(
      (key) =>
        !['version', 'pascalCase', 'camelCaseProps', 'deprecated', 'forbiddenProps'].includes(key),
    ) ||
    ('pascalCase' in input && typeof input.pascalCase !== 'boolean') ||
    ('camelCaseProps' in input && typeof input.camelCaseProps !== 'boolean') ||
    ('deprecated' in input && !validMap(input.deprecated, identifier)) ||
    ('forbiddenProps' in input &&
      !validMap(
        input.forbiddenProps,
        (items) =>
          Array.isArray(items) && items.length > 0 && items.length <= 64 && items.every(identifier),
      )) ||
    !(
      input.pascalCase ||
      input.camelCaseProps ||
      Object.keys(input.deprecated ?? {}).length ||
      Object.keys(input.forbiddenProps ?? {}).length
    )
  )
    throw Error('Invalid component rules.');
  const rules = input as ComponentRules;
  if (Object.entries(rules.deprecated ?? {}).some(([, to]) => Object.hasOwn(rules.deprecated!, to)))
    throw Error('Choose a replacement that is not deprecated.');
  return rules;
}

export function auditComponentRules(catalog: ComponentCatalog, input: ComponentRules) {
  const rules = parseComponentRules(input);
  const findings: Finding[] = [];
  let total = 0;
  function add(issue: Finding) {
    total++;
    if (findings.length < 200) findings.push(issue);
  }
  let partialApis = 0;
  for (const doc of catalog.components) {
    const { name: component, file, line, column } = doc;
    const definition = { component, file, line, column };
    if (rules.pascalCase && !/^[A-Z][a-zA-Z0-9]*$/.test(component))
      add({ ...definition, rule: 'component-name' });
    if (rules.deprecated && Object.hasOwn(rules.deprecated, component)) {
      const replacement = rules.deprecated[component];
      for (const site of doc.uses) add({ ...site, component, rule: 'deprecated', replacement });
    }
    const banned =
      rules.forbiddenProps && Object.hasOwn(rules.forbiddenProps, component)
        ? rules.forbiddenProps[component]
        : [];
    if (!rules.camelCaseProps && !banned.length) continue;
    if (!doc.api || doc.api.limited) partialApis++;
    for (const { name: prop } of doc.api?.props ?? []) {
      if (rules.camelCaseProps && !/^(?:[a-z][a-zA-Z0-9]*|(?:aria|data)-[a-z0-9-]+)$/.test(prop))
        add({ ...definition, rule: 'prop-name', prop });
      if (banned.includes(prop)) add({ ...definition, rule: 'forbidden-prop', prop });
    }
  }
  return { total, findings, partialApis, limited: catalog.limited || catalog.skipped > 0 };
}
