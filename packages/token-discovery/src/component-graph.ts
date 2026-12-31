import type { ComponentCatalog, ComponentDoc } from './components.js';

type Identity = Pick<ComponentDoc, 'name' | 'file'>;
const key = ({ file, name }: Identity) => JSON.stringify([file, name]);
function row({ name, file, line, column }: ComponentDoc, depth: number, uses: number) {
  return { name, file, line, column, depth, uses };
}

/** Follow resolved component references only. Distances are shortest paths to the selection. */
export function componentDependencyGraph(catalog: ComponentCatalog, selected: Identity) {
  const docs = new Map(catalog.components.map((doc) => [key(doc), doc]));
  const root = docs.get(key(selected));
  if (!root) throw Error('Component is missing from this catalog.');
  const reverse = new Map<ComponentDoc, Map<ComponentDoc, number>>();
  const dependencies: ReturnType<typeof row>[] = [];
  let limited = catalog.limited || catalog.skipped > 0;
  for (const doc of docs.values()) {
    for (const link of doc.dependencies ?? []) {
      const target = docs.get(key(link));
      if (!target) {
        limited = true;
        continue;
      }
      const parents = reverse.get(target) ?? new Map<ComponentDoc, number>();
      parents.set(doc, link.uses);
      reverse.set(target, parents);
      if (doc === root) dependencies.push(row(target, 1, link.uses));
    }
  }
  const consumers: ReturnType<typeof row>[] = [];
  const indirectConsumers: ReturnType<typeof row>[] = [];
  const seen = new Set([root]);
  const queue = [{ doc: root, depth: 0 }];
  let cycle = false;
  for (const { doc, depth } of queue) {
    for (const [parent, count] of reverse.get(doc) ?? []) {
      if (parent === root) cycle = true;
      if (seen.has(parent)) continue;
      seen.add(parent);
      queue.push({ doc: parent, depth: depth + 1 });
      if (!depth) consumers.push(row(parent, 1, count));
      else indirectConsumers.push(row(parent, depth + 1, count));
    }
  }
  return { dependencies, consumers, indirectConsumers, cycle, limited };
}
