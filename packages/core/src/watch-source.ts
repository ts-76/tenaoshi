import type { SourcePreviewFile } from './staged-edits.js';

export type WatchTarget =
  | { kind: 'jsx'; file: string; line: number; column: number; hash?: string | null }
  | { kind: 'css'; file: string; selector: string; media: string | null; property: string };

export interface WatchAnchor {
  line: number;
  column: number;
  hash: string;
  identity?: string;
  digest: string;
}

export interface WatchLocation {
  line: number;
  column: number;
  endLine: number;
}

export interface WatchNode {
  type: string;
  label?: string;
  location: WatchLocation;
  children?: WatchNode[];
}

export interface WatchVersion {
  id: string;
  label?: string;
  node?: WatchNode;
  context?: WatchNode;
  lines?: { number: number; text: string }[];
  truncated?: boolean;
  changes?: SourcePreviewFile[];
  error?: string;
  changeError?: string;
}

export interface WatchSource {
  file: string;
  absolute: string;
  savedDigest: string;
  anchor?: WatchAnchor;
  saved: WatchVersion;
  staged?: WatchVersion;
  proposals: WatchVersion[];
}
