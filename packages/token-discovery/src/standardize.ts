import type { ComponentCatalog, ComponentDoc } from './components.js';

type Definition = Pick<ComponentDoc, 'name' | 'file' | 'line' | 'column'> & { uses: number };
type Difference<T> = { name: string; left?: T; right?: T };
type Prop = { required: boolean; values: string[] };
type Style = Omit<ComponentDoc['fields'][number], 'property'>;

export type StandardizationCandidate = {
  left: Definition;
  right: Definition;
  identicalBody: boolean;
  sharedStyles: string[];
  commonProps: string[];
  propDifferences: Difference<Prop>[];
  styleDifferences: Difference<Style>[];
  partialApi: boolean;
};

function describe(doc: ComponentDoc) {
  const { name, file, line, column, uses } = doc;
  const props = new Map<string, Prop>();
  for (const { name, required, values } of doc.api?.props ?? [])
    props.set(name, { required, values: [...values].sort() });
  const styles = new Map<string, Style>();
  for (const { property, prop, values } of doc.fields) {
    if (property === 'className' && values.every((v) => !String(v.value).trim())) continue;
    styles.set(property, {
      prop,
      values: values
        .map(({ label, value }) => ({ label, value }))
        .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)),
    });
  }
  return {
    definition: { name, file, line, column, uses: uses.length },
    id: file + ':' + line + ' · ' + name,
    duplicates: new Set(doc.duplicates),
    partialApi: !doc.api || doc.api.limited,
    tag: doc.tag,
    props,
    styles,
    signatures: new Map([...styles].map(([key, value]) => [key, JSON.stringify(value)])),
  };
}

function differences<T>(a: Map<string, T>, b: Map<string, T>) {
  const result: Difference<T>[] = [];
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const left = a.get(name),
      right = b.get(name);
    if (JSON.stringify(left) !== JSON.stringify(right)) result.push({ name, left, right });
  }
  return result;
}

/** Review candidates only. Equal bodies can still depend on different imported bindings. */
export function standardizeComponents(catalog: ComponentCatalog) {
  const docs = catalog.components.slice(0, 500).map(describe);
  const limited =
    catalog.limited ||
    catalog.skipped > 0 ||
    catalog.components.length > docs.length ||
    docs.some((doc) => doc.duplicates.size >= 10);
  const candidates: StandardizationCandidate[] = [];
  // Prioritize identical bodies before spending the result budget on weaker style matches.
  for (const identicalBody of [true, false]) {
    for (let i = 0; i < docs.length; i++) {
      const a = docs[i];
      for (let j = i + 1; j < docs.length; j++) {
        const b = docs[j];
        if ((a.duplicates.has(b.id) || b.duplicates.has(a.id)) !== identicalBody) continue;
        if (!identicalBody && (!a.tag || a.tag !== b.tag || !a.styles.size || !b.styles.size))
          continue;
        const sharedStyles: string[] = [];
        for (const [name, signature] of a.signatures)
          if (b.signatures.get(name) === signature) sharedStyles.push(name);
        if (!identicalBody && sharedStyles.length * 2 < Math.max(a.styles.size, b.styles.size))
          continue;
        const commonProps = [...a.props.keys()].filter((name) => b.props.has(name));
        if (
          !identicalBody &&
          sharedStyles.length < 2 &&
          !sharedStyles.includes('className') &&
          !commonProps.some((name) => !['children', 'className', 'style'].includes(name))
        )
          continue;
        if (candidates.length === 50) return { candidates, limited: true };
        candidates.push({
          left: a.definition,
          right: b.definition,
          identicalBody,
          sharedStyles,
          commonProps,
          propDifferences: differences(a.props, b.props),
          styleDifferences: differences(a.styles, b.styles),
          partialApi: a.partialApi || b.partialApi,
        });
      }
    }
  }
  return { candidates, limited };
}
