// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
/**
 * @tenaoshi/server — WebSocket server, undo manager, and asset handling.
 */

export { TenaoshiServer, buildTenaoshiBridgeInlineScript } from './ws-server.js';
export { ProjectPaths } from './project-paths.js';
export { maintainRegistryFile } from './registry-file.js';
export type { EditChange, EditMessage, EditCallback } from './ws-server.js';
export { saveUploadedAsset } from './assets.js';
export {
  pushHistory,
  undo,
  redo,
  jumpTo,
  getHistoryState,
  clearHistory,
  setHistoryLimit,
  HistoryStore,
} from './history-manager.js';

export { installedBuild, isRegistryDependency } from './build-identity.js';
export { lookupUpdateVersion, updateStatus } from './update-check.js';
