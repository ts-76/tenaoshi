import type { ComponentCatalog, ComponentDoc, ComponentUse } from './components.js';

type Prop = {
  name: string;
  required: boolean;
  type: 'number' | 'boolean' | 'string' | 'unknown';
  values: string[];
};
type Entry = { file: string; component: string; props: Prop[] | null };
export type ComponentSnapshot = { kind: 'tenaoshi-component-api'; version: 1; components: Entry[] };
export type ComponentBreak = {
  file: string;
  component: string;
  reason: 'removed-export' | 'removed-prop' | 'required-prop' | 'changed-type' | 'removed-variant';
  prop?: string;
  values?: string[];
};

const key = ({ file, component }: Entry) => JSON.stringify([file, component]);
function exact(row: unknown, keys: string[]) {
  return (
    !!row &&
    typeof row === 'object' &&
    !Array.isArray(row) &&
    Object.keys(row).length === keys.length &&
    keys.every((k) => Object.hasOwn(row, k))
  );
}
function invalid(): never {
  throw Error('Invalid component API snapshot.');
}

export function validateComponentSnapshot(input: unknown): ComponentSnapshot {
  const snapshot = input as ComponentSnapshot;
  if (
    !exact(snapshot, ['kind', 'version', 'components']) ||
    snapshot.kind !== 'tenaoshi-component-api' ||
    snapshot.version !== 1 ||
    !Array.isArray(snapshot.components) ||
    snapshot.components.length > 500
  )
    invalid();
  const seen = new Set<string>();
  for (const entry of snapshot.components) {
    if (
      !exact(entry, ['file', 'component', 'props']) ||
      typeof entry.file !== 'string' ||
      !entry.file ||
      entry.file.length > 4096 ||
      /[\\\p{Cc}]/u.test(entry.file) ||
      entry.file.startsWith('./') ||
      typeof entry.component !== 'string' ||
      !/^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]{0,127}$/u.test(entry.component) ||
      seen.has(key(entry))
    )
      invalid();
    seen.add(key(entry));
    if (entry.props === null) continue;
    if (!Array.isArray(entry.props) || entry.props.length > 64) invalid();
    const names = new Set<string>();
    for (const prop of entry.props) {
      if (
        !exact(prop, ['name', 'type', 'required', 'values']) ||
        typeof prop.name !== 'string' ||
        prop.name.length > 128 ||
        names.has(prop.name) ||
        typeof prop.required !== 'boolean' ||
        !['unknown', 'boolean', 'number', 'string'].includes(prop.type) ||
        !Array.isArray(prop.values) ||
        prop.values.length > 64 ||
        (prop.values.length && prop.type !== 'string') ||
        prop.values.some((v) => typeof v !== 'string' || v.length > 128) ||
        new Set(prop.values).size !== prop.values.length
      )
        invalid();
      names.add(prop.name);
    }
  }
  return snapshot;
}

export function publicBindings(doc: ComponentDoc) {
  return doc.exportName ? [doc.exportName, ...(doc.exportAliases ?? [])] : [];
}

export function usesBinding(doc: ComponentDoc, site: ComponentUse, name: string) {
  return (site.binding === undefined ? doc.exportName : site.binding) === name;
}

/** Keep public module bindings, never usage counts, diagnostics or source text.
 * null means the catalog cannot establish the complete prop contract. */
export function componentSnapshot(catalog: ComponentCatalog): ComponentSnapshot {
  if (catalog.limited || catalog.skipped)
    throw Error('Component compatibility requires a complete scan.');
  const components: Entry[] = [];
  for (const doc of catalog.components) {
    if (!doc.exportName) continue;
    const props: Prop[] | null =
      doc.api && (doc.api.closed ?? !doc.api.limited)
        ? doc.api.props.map(({ name, required, primitive, values }) => ({
            name,
            required,
            type: primitive ?? (values.length ? 'string' : 'unknown'),
            values: [...new Set(values)].sort(),
          }))
        : !doc.api && doc.signature === ''
          ? []
          : null;
    props?.sort((a, b) => a.name.localeCompare(b.name));
    for (const component of publicBindings(doc))
      components.push({ file: doc.file, component, props });
  }
  components.sort((a, b) => key(a).localeCompare(key(b)));
  return validateComponentSnapshot({ kind: 'tenaoshi-component-api', version: 1, components });
}

export function componentCompatibility(previous: unknown, current: ComponentSnapshot) {
  const next = new Map(
    validateComponentSnapshot(current).components.map((entry) => [key(entry), entry]),
  );
  const changes: ComponentBreak[] = [];
  let uncheckedProps = 0;
  for (const entry of validateComponentSnapshot(previous).components) {
    const { file, component, props } = entry;
    const target = next.get(key(entry));
    if (!target) {
      changes.push({ file, component, reason: 'removed-export' });
      continue;
    }
    if (!props || !target.props) {
      uncheckedProps++;
      continue;
    }
    const after = new Map(target.props.map((p) => [p.name, p]));
    for (const old of props) {
      const prop = old.name;
      const now = after.get(prop);
      if (!now) {
        changes.push({ file, component, prop, reason: 'removed-prop' });
        continue;
      }
      if (old.type === 'unknown' || now.type === 'unknown') continue;
      if (old.type !== now.type || (!old.values.length && now.values.length)) {
        changes.push({ file, component, prop, reason: 'changed-type' });
      } else if (now.values.length) {
        const values = old.values.filter((value) => !now.values.includes(value));
        if (values.length)
          changes.push({ file, component, prop, reason: 'removed-variant', values });
      }
    }
    const required = new Set(props.filter((p) => p.required).map((p) => p.name));
    for (const prop of target.props)
      if (prop.required && !required.has(prop.name))
        changes.push({ file, component, prop: prop.name, reason: 'required-prop' });
  }
  return { changes, uncheckedProps };
}

export function compareComponentSnapshots(previous: unknown, current: ComponentSnapshot) {
  return componentCompatibility(previous, current).changes;
}
