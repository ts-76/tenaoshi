import {
  validViewports,
  type NamedViewport,
  validPageLayout,
  type PageLayout,
} from './responsive-boards.js';
type Workspace = {
  sizes?: NamedViewport[];
  selectedSize?: string | null;
  pageLayout?: PageLayout | null;
  compact?: 'properties' | 'layers' | null;
  panels?: { layers: boolean; properties: boolean };
  closed?: string[];
  view?: { zoom: number | null; x: number; y: number };
};
let key = '';
export let workspace: Workspace = {};
export function loadWorkspace(id?: string) {
  key = id ? 'tenaoshi.workspace.v1.' + id : '';
  workspace = readWorkspace();
}
function readWorkspace(strict = false): Workspace {
  const saved: Workspace = {};
  if (!key) return saved;
  try {
    const { sizes, selectedSize, panels, closed, view, compact, pageLayout } = JSON.parse(
      localStorage.getItem(key) ?? '{}',
    );
    if (validViewports(sizes)) {
      saved.sizes = sizes;
      if (sizes.some((s) => s.value === selectedSize)) saved.selectedSize = selectedSize;
    }
    if (validPageLayout(pageLayout)) saved.pageLayout = pageLayout;
    if (compact === null || compact === 'properties' || compact === 'layers')
      saved.compact = compact;
    if (typeof panels?.layers === 'boolean' && typeof panels.properties === 'boolean')
      saved.panels = { layers: panels.layers, properties: panels.properties };
    if (Array.isArray(closed))
      saved.closed = closed.filter((v) => typeof v === 'string').slice(0, 1000);
    if (
      Number.isFinite(view?.x) &&
      Number.isFinite(view.y) &&
      (view.zoom === null || (Number.isFinite(view.zoom) && view.zoom >= 0.1 && view.zoom <= 4))
    )
      saved.view = { x: view.x, y: view.y, zoom: view.zoom };
  } catch {
    if (strict) throw Error('Cannot read workspace.');
  }
  return saved;
}
export function canPersistSizes() {
  return !!key;
}
export function remember(state: Workspace) {
  if (key)
    try {
      localStorage.setItem(key, JSON.stringify({ ...readWorkspace(true), ...state }));
    } catch {
      if (state.sizes) throw Error('Cannot save sizes.');
    }
  Object.assign(workspace, state);
}
// Other tabs can edit the same project while a size dialog is open.
export function latestSizes() {
  return key ? (readWorkspace().sizes ?? []) : (workspace.sizes ?? []);
}

export function observeSizes(refresh: () => void) {
  function handle(event: StorageEvent) {
    if (key && (event.key === key || event.key === null)) refresh();
  }
  window.addEventListener('storage', handle);
  return () => window.removeEventListener('storage', handle);
}
export function editSize(previous: NamedViewport | undefined, replacement?: NamedViewport) {
  const sizes = key ? (readWorkspace(true).sizes ?? []) : latestSizes();
  const id = previous?.value ?? replacement?.value;
  const current = sizes.find((p) => p.value === id);
  if (
    current?.label !== previous?.label ||
    current?.width !== previous?.width ||
    current?.height !== previous?.height
  )
    return;
  const next = replacement
    ? previous
      ? sizes.map((p) => (p.value === id ? replacement : p))
      : [...sizes, replacement]
    : sizes.filter((p) => p.value !== id);
  if (!validViewports(next)) return;
  remember({ sizes: next });
  return next;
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
