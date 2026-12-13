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
  const listed = new Set<string>();
  const deepLocks = new Map<string, string>();
  const sources = new Set<string>();
  const nodes: Pick<Layer, 'id' | 'instanceId'>[] = [];
  function visit(layer: Layer, inherited: boolean, concealed: boolean) {
    const id = layer.instanceId;
    listed.add(id);
    nodes.push(layer);
    const protect = inherited || locked.has(id);
    const hide = concealed || hidden.has(id);
    if (hide) invisible.add(id);
    // querySelectorAll reports parents first. Propagate down before protecting
    // ancestors so a locked branch never locks its siblings.
    const deep = layer.canvasDescendants ?? [];
    for (const node of deep) {
      nodes.push(node);
      if (hide) invisible.add(node.instanceId);
      if (locked.has(node.instanceId)) {
        // The sequence portion stays with the DOM node even when peers reorder.
        const number = node.instanceId.slice(node.instanceId.lastIndexOf(':') + 1);
        deepLocks.set(node.instanceId, '#' + number + ' · ' + (node.label || node.id || 'Layer'));
      }
      if (protect || locked.has(node.instanceId) || blocked.has(node.parentId))
        blocked.add(node.instanceId);
    }
    for (let i = deep.length - 1; i >= 0; i--) {
      const node = deep[i];
      if (!blocked.has(node.instanceId)) continue;
      blocked.add(node.parentId);
      if (node.id) sources.add(node.id);
    }
    let containsLock = protect || blocked.has(id);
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
  // Hide ends when its Show control disappears. Locks survive on mounted
  // identities and remain individually releasable above the visible tree.
  return {
    locked: new Set([...locked].filter((id) => listed.has(id) || deepLocks.has(id))),
    hidden: new Set([...hidden].filter((id) => listed.has(id))),
    deepLocks,
    blocked,
    invisible,
  };
}

export const lockReason =
  'Selection includes a locked layer, its parent, child or shared source. Unlock it in Layers to edit.';
