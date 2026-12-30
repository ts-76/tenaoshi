import { catalogWithOwners, type ComponentDoc } from './components.js';
import type { TokenDashboard, DiscoverySource } from './index.js';

type Site = Pick<ComponentDoc, 'file' | 'line' | 'column'>;
type Component = Site & { name: string; consumers: number[]; files: string[]; uses?: Site[] };
export type ImpactIndex = {
  components: Component[];
  owners: Record<string, number>;
  limited: boolean;
};
const location = (s: Site) =>
  JSON.stringify([s.file.replaceAll('\\', '/').replace(/^(?:\.\/)+/, ''), s.line, s.column]);
const identity = (s: Pick<Component, 'name' | 'file'>) => JSON.stringify([s.file, s.name]);

/** Use the very same source snapshot as summarizeTokens. Only exact JSX locations
 * are attributable. No CSS selector matching or URL inference. */
export function buildImpactIndex(
  sources: Iterable<DiscoverySource>,
  summary: TokenDashboard,
): ImpactIndex {
  const targets = new Set(summary.audit?.graph.flatMap((row) => row.sites.map(location)));
  const matches = new Map<string, ComponentDoc>();
  const catalog = catalogWithOwners(sources, (site, owner) => {
    const key = location(site);
    if (targets.has(key)) matches.set(key, owner);
  });
  const docs = catalog.components;
  const ids = new Map(docs.map((doc, i) => [identity(doc), i]));
  const components: Component[] = docs.map(({ file, line, column, name, uses }) => ({
    file,
    line,
    column,
    name,
    consumers: [],
    uses,
    files: [...new Set(uses.map((s) => s.file))],
  }));
  let limited = summary.limited || !!summary.skipped || catalog.limited || !!catalog.skipped;
  docs.forEach((doc, i) => {
    for (const dependency of doc.dependencies ?? []) {
      const id = ids.get(identity(dependency));
      if (id === undefined) limited = true;
      else components[id].consumers.push(i);
    }
  });
  const owners: Record<string, number> = {};
  for (const [key, doc] of matches) {
    const id = ids.get(identity(doc));
    if (id !== undefined && docs[id] === doc) owners[key] = id;
  }
  return { components, owners, limited };
}

/** One shortest path per reachable component. Pass named sites for the selected
 * token and its mode-specific aliases. */
export function traceTokenImpact(index: ImpactIndex, sites: (Site & { name: string })[]) {
  const paths = new Map<number, number[]>();
  const tokens = new Map<number, Set<string>>();
  const files = new Set<string>();
  let unattributed = 0;
  for (const site of sites) {
    files.add(site.file);
    const id = index.owners[location(site)];
    if (id === undefined) {
      unattributed++;
      continue;
    }
    const names = tokens.get(id) ?? new Set<string>();
    names.add(site.name);
    tokens.set(id, names);
    paths.set(id, [id]);
  }
  const components = [];
  for (const [id, path] of paths) {
    const doc = index.components[id];
    for (const file of doc.files) files.add(file);
    files.add(doc.file);
    components.push({
      path: path.map((i) => index.components[i]),
      tokens: [...tokens.get(path[0])!],
    });
    for (const next of doc.consumers) if (!paths.has(next)) paths.set(next, [...path, next]);
  }
  return { components, files: [...files].sort(), unattributed, limited: index.limited };
}

type Graph = NonNullable<TokenDashboard['audit']>['graph'];
export type Branch = { name: string; path: string; children: Branch[] };

export function tokenImpact(graph: Graph, name: string, mode: 'light' | 'dark') {
  const nodes = new Map(graph.map((row) => [row.name, row]));
  const selected = nodes.get(name) ?? graph[0];
  if (!selected) return;
  const parents = new Map<string, string>();
  const children = new Map<string, string[]>();
  for (const row of graph) {
    const cell = row[mode];
    const ref = cell?.ref ?? (cell?.value.startsWith('--') ? cell.value : undefined);
    if (!ref) continue;
    parents.set(row.name, ref);
    const list = children.get(ref) ?? [];
    list.push(row.name);
    children.set(ref, list);
  }
  const upstream = [selected.name];
  let ref = parents.get(selected.name);
  while (ref && !upstream.includes(ref)) {
    upstream.unshift(ref);
    ref = parents.get(ref);
  }
  // A primitive may itself point to an external CSS variable. Report loops and
  // cut the closing edge before building the visual tree.
  const cycle = ref;
  const focus: Branch = { name: selected.name, path: selected.name, children: [] };
  const queue = [focus];
  const seen = new Set([focus.name]);
  for (const branch of queue) {
    for (const child of children.get(branch.name) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      const next = { name: child, path: branch.path + ' → ' + child, children: [] };
      queue.push(next);
      branch.children.push(next);
    }
  }
  let root = focus;
  for (const ancestor of upstream.slice(0, -1).reverse()) {
    if (!seen.has(ancestor)) root = { name: ancestor, path: ancestor, children: [root] };
  }
  const sites = queue.flatMap((branch) =>
    nodes.get(branch.name)!.sites.map((site) => ({ ...site, name: branch.name })),
  );
  const direct = selected.sites.length;
  return {
    nodes,
    selected,
    root,
    upstream,
    cycle,
    sites,
    direct,
    indirect: sites.length - direct,
    dependent: seen.size - 1,
    aliases: queue.map(({ name, path }) => ({ name, path })),
  };
}

/** A serializable graph of the selected downstream tokens, attributed components
 * and their users. Component IDs are scoped to this index, not stable across scans.
 * The shortest path is a navigation hint; consumers retains all edges, including cycles.
 * Usage files are evidence of references, never inferred page URLs.
 */
export function designSystemDependencies(
  index: ImpactIndex,
  graph: Graph,
  name: string,
  mode: 'light' | 'dark' = 'light',
) {
  const impact = tokenImpact(graph, name, mode);
  if (!impact || impact.selected.name !== name) return;
  const { sites, aliases, cycle } = impact;
  const { components, ...rest } = traceTokenImpact(index, sites);
  const ids = new Map(index.components.map((doc, id) => [doc, id]));
  return {
    token: name,
    mode,
    aliases,
    cycle,
    sites: sites.map(({ name, file, line, column }) => ({
      name,
      file,
      line,
      column,
      owner: index.owners[location({ file, line, column })],
    })),
    components: components.map(({ path, tokens }) => {
      const doc = path.at(-1)!;
      return { ...doc, id: ids.get(doc)!, tokens, path: path.map((item) => ids.get(item)!) };
    }),
    ...rest,
  };
}
