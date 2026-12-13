import type { Layer } from './editor-model.js';

export type LayerToggle = 'locked' | 'hidden';

// Only DOM identities own toggles. A source stamp can be shared by many rows.
export function layerProtection(
  layers: Layer[],
  locked = new Set<string>(),
  hidden = new Set<string>(),
) {
  const blocked = new Set<string>();
  const invisible = new Set<string>();
  const mounted = new Set<string>();
  const sources = new Set<string>();
  const nodes: Pick<Layer, 'id' | 'instanceId'>[] = [];
  function visit(layer: Layer, inherited: boolean, concealed: boolean) {
    const id = layer.instanceId;
    mounted.add(id);
    nodes.push(layer);
    const protect = inherited || locked.has(id);
    const hide = concealed || hidden.has(id);
    if (hide) invisible.add(id);
    for (const node of layer.canvasDescendants ?? []) {
      nodes.push(node);
      if (hide) invisible.add(node.instanceId);
      if (protect) {
        blocked.add(node.instanceId);
        if (node.id) sources.add(node.id);
      }
    }
    let containsLock = protect;
    for (const child of layer.children) {
      if (visit(child, protect, hide)) containsLock = true;
    }
    if (containsLock) {
      blocked.add(id);
      if (!layer.id.startsWith('__tenaoshi_cst_')) sources.add(layer.id);
    }
    return containsLock;
  }
  if (locked.size || hidden.size) {
    for (const layer of layers) visit(layer, false, false);
    // Editing another instance of a locked template would change both rows.
    for (const node of nodes) if (sources.has(node.id)) blocked.add(node.instanceId);
  }
  const keep = (ids: Set<string>) => new Set([...ids].filter((id) => mounted.has(id)));
  return { locked: keep(locked), hidden: keep(hidden), blocked, invisible };
}

export const lockReason =
  'Selection includes a locked layer, its parent, child or shared source. Unlock it in Layers to edit.';
