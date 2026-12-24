// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
export { VERSION } from './version.js';

export { detectProjectMeta, buildComponentTree, getNestingPath } from '@tenaoshi/core';
export {
  transformJSXBatch,
  updateClassName,
  updateJSXText,
  updateClassString,
  updateJSXStyleProp,
  computeNodeHash,
} from '@tenaoshi/ast-writer';
export type { JSXMutation } from '@tenaoshi/ast-writer';
export { updateVueSFCClass, updateVueSFCStyle, updateVueSFCText } from '@tenaoshi/adapter-vue';
export { setSvelteClassAt, setSvelteStyleAt, setSvelteTextAt } from '@tenaoshi/adapter-svelte';
export { setAstroClassAt, setAstroStyleAt, setAstroTextAt } from '@tenaoshi/adapter-astro';
export { TenaoshiServer, HistoryStore, saveUploadedAsset } from '@tenaoshi/server';
export { getEditorHTML } from '@tenaoshi/overlay';
export { tenaoshiSourceStamping } from '@tenaoshi/vite-plugin';

// The types these functions use, so consumers can name them.
export type {
  ComponentTreeNode,
  FileDiff,
  FrameworkId,
  TenaoshiConfig,
  TenaoshiEditorTheme,
  TenaoshiViewport,
  HistoryEntry,
  MetaFrameworkId,
  MutationScope,
  ProjectMeta,
  TailwindTheme,
} from '@tenaoshi/core';
export type { StructuralChange, VariantOption } from '@tenaoshi/ast-writer';
export type { EditCallback, EditChange } from '@tenaoshi/server';
