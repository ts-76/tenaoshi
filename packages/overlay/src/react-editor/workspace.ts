type Workspace = {
  compact?: 'properties' | 'layers' | null;
  panels?: { layers: boolean; properties: boolean };
  closed?: string[];
  view?: { zoom: number | null; x: number; y: number };
};
let key = '';
export let workspace: Workspace = {};
export function loadWorkspace(id?: string) {
  key = id ? 'tenaoshi.workspace.v1.' + id : '';
  workspace = {};
  if (!key) return;
  try {
    const { panels, closed, view, compact } = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (compact === null || compact === 'properties' || compact === 'layers')
      workspace.compact = compact;
    if (typeof panels?.layers === 'boolean' && typeof panels.properties === 'boolean')
      workspace.panels = { layers: panels.layers, properties: panels.properties };
    if (Array.isArray(closed))
      workspace.closed = closed.filter((v) => typeof v === 'string').slice(0, 1000);
    if (
      Number.isFinite(view?.x) &&
      Number.isFinite(view.y) &&
      (view.zoom === null || (Number.isFinite(view.zoom) && view.zoom >= 0.1 && view.zoom <= 4))
    )
      workspace.view = { x: view.x, y: view.y, zoom: view.zoom };
  } catch {
    /* Storage may be unavailable. */
  }
}
export function remember(state: Workspace) {
  if (!key) return;
  Object.assign(workspace, state);
  try {
    localStorage.setItem(key, JSON.stringify(workspace));
  } catch {
    /* Keep editing in memory. */
  }
}
export function resetWorkspace() {
  try {
    localStorage.removeItem(key);
  } catch {
    return;
  }
  key = '';
  location.reload();
}
