// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import * as crypto from 'crypto';
import {
  errorReply,
  HistoryEntry,
  type HistoryReceipt,
  FileDiff,
  SourceError,
  type SourcePreviewResult,
} from '@tenaoshi/core';

import { sourcePreview } from './source-preview.js';
export class HistoryStore {
  private revision = crypto.randomUUID();
  public preview(index: number, revision: string): SourcePreviewResult {
    try {
      if (!revision) throw Error('Choose a current history point.');
      const { writes } = this.prepareRestore(index, revision);
      return { success: true, files: sourcePreview(writes) };
    } catch (error) {
      return { success: false, ...errorReply(error) };
    }
  }
  private recent: FileDiff[] = [];
  public recentWrite(file: string) {
    return this.recent.find((diff) => diff.file === file);
  }

  public review() {
    const state = {
      revision: this.revision,
      currentIndex: this.currentIndex,
      stack: this.stack.map(({ id, timestamp, description, diffs }) => ({
        id,
        timestamp,
        description,
        diffs: diffs.map(({ file }) => ({ file })),
      })),
    };
    try {
      return { ...state, recent: sourcePreview(this.recent) };
    } catch {
      return { ...state, recent: null };
    }
  }
  // Keep approval metadata server-side and discard it with its history entry.
  private readonly approvals = new WeakMap<HistoryEntry, readonly string[]>();
  private maxHistory = 100;
  private stack: HistoryEntry[] = [];
  private currentIndex = -1;

  public setLimit(limit: number): void {
    this.maxHistory = Math.min(Math.max(limit, 1), 1000);
  }

  public push(
    entry: Omit<HistoryEntry, 'id' | 'timestamp'>,
    annotationIds?: readonly string[],
  ): HistoryReceipt {
    this.revision = crypto.randomUUID();
    this.recent = entry.diffs;
    this.stack = this.stack.slice(0, this.currentIndex + 1);
    const now = Date.now();

    if (entry.squashKey && this.stack.length > 0) {
      const last = this.stack[this.stack.length - 1];
      const windowMs = entry.squashWindowMs ?? 2000;
      // A matching typing key can survive a file edit outside the editor.
      // Never let a single Undo cross a discontinuity in the file snapshots.
      if (
        last.squashKey === entry.squashKey &&
        now - last.timestamp < windowMs &&
        entry.diffs.every((diff) => {
          const previous = last.diffs.find((item) => item.file === diff.file);
          return !previous || previous.after === diff.before;
        })
      ) {
        last.description = entry.description;
        last.timestamp = now;
        for (const newDiff of entry.diffs) {
          const existing = last.diffs.find((d) => d.file === newDiff.file);
          if (existing) {
            existing.after = newDiff.after;
          } else {
            last.diffs.push(newDiff);
          }
        }
        this.currentIndex = this.stack.length - 1;
        return { entryId: last.id, revision: this.revision };
      }
    }

    const full: HistoryEntry = {
      id: crypto.randomUUID(),
      timestamp: now,
      ...entry,
    };

    if (annotationIds?.length) this.approvals.set(full, annotationIds);
    this.stack.push(full);
    this.currentIndex = this.stack.length - 1;

    if (this.stack.length > this.maxHistory) {
      this.stack.shift();
      this.currentIndex = this.stack.length - 1;
    }
    return { entryId: full.id, revision: this.revision };
  }

  public undo(): FileDiff[] | null {
    if (this.currentIndex < 0) return null;
    const entry = this.stack[this.currentIndex];
    this.revision = crypto.randomUUID();
    this.currentIndex -= 1;
    return entry.diffs;
  }

  public redo(): FileDiff[] | null {
    if (this.currentIndex >= this.stack.length - 1) return null;
    this.revision = crypto.randomUUID();
    this.currentIndex += 1;
    const entry = this.stack[this.currentIndex];
    return entry.diffs;
  }

  public jumpTo(targetIndex: number): { file: string; content: string }[] {
    if (targetIndex < -1 || targetIndex >= this.stack.length) return [];
    const writes: { file: string; content: string }[] = [];

    if (targetIndex > this.currentIndex) {
      for (let i = this.currentIndex + 1; i <= targetIndex; i++) {
        for (const diff of this.stack[i].diffs) {
          writes.push({ file: diff.file, content: diff.after });
        }
      }
    } else if (targetIndex < this.currentIndex) {
      for (let i = this.currentIndex; i > targetIndex; i--) {
        for (const diff of this.stack[i].diffs) {
          writes.push({ file: diff.file, content: diff.before });
        }
      }
    }

    this.revision = crypto.randomUUID();
    this.currentIndex = targetIndex;
    return writes;
  }

  public getState(): { stack: HistoryEntry[]; currentIndex: number } {
    return structuredClone({ stack: this.stack, currentIndex: this.currentIndex });
  }

  public prepareRestore(targetIndex: number, revision?: string, expectedEntryId?: string) {
    if (revision !== undefined && revision !== this.revision)
      throw new SourceError('HISTORY_CONFLICT', 'History changed. Choose the restore point again.');
    if (
      expectedEntryId !== undefined &&
      (targetIndex !== this.currentIndex - 1 ||
        this.stack[this.currentIndex]?.id !== expectedEntryId)
    )
      throw new SourceError('HISTORY_CONFLICT', 'The guided edit is no longer the latest change.');
    if (!Number.isInteger(targetIndex) || targetIndex < -1 || targetIndex >= this.stack.length) {
      throw new Error('INVALID_HISTORY: The history index is outside the available range.');
    }
    const fingerprint = JSON.stringify(this.getState());
    const writes = new Map<string, FileDiff>();
    const annotationIds: string[] = [];
    const direction = targetIndex > this.currentIndex ? 1 : -1;
    for (let i = this.currentIndex; i !== targetIndex; i += direction) {
      const entry = this.stack[direction === 1 ? i + 1 : i];
      annotationIds.push(...(this.approvals.get(entry) ?? []));
      for (const diff of entry.diffs) {
        const before = direction === 1 ? diff.before : diff.after;
        const after = direction === 1 ? diff.after : diff.before;
        const previous = writes.get(diff.file);
        if (previous && previous.after !== before) {
          throw new SourceError('HISTORY_CONFLICT', `${diff.file} contains an external change.`);
        }
        writes.set(diff.file, { file: diff.file, before: previous?.before ?? before, after });
      }
    }
    return {
      writes: [...writes.values()],
      confirm: (restoreApprovals?: (ids: string[], applied: boolean) => void) => {
        if (JSON.stringify(this.getState()) !== fingerprint) {
          throw new SourceError('HISTORY_CONFLICT', 'History changed during restoration.');
        }
        if (annotationIds.length) restoreApprovals?.(annotationIds, direction === 1);
        this.revision = crypto.randomUUID();
        this.recent = [...writes.values()];
        this.currentIndex = targetIndex;
      },
    };
  }

  public clear(): void {
    this.revision = crypto.randomUUID();
    this.recent = [];
    this.stack = [];
    this.currentIndex = -1;
  }
}

export const defaultStore = new HistoryStore();

export function setHistoryLimit(limit: number): void {
  defaultStore.setLimit(limit);
}

export function pushHistory(entry: Omit<HistoryEntry, 'id' | 'timestamp'>): void {
  defaultStore.push(entry);
}

export function undo(): FileDiff[] | null {
  return defaultStore.undo();
}

export function redo(): FileDiff[] | null {
  return defaultStore.redo();
}

export function jumpTo(targetIndex: number): { file: string; content: string }[] {
  return defaultStore.jumpTo(targetIndex);
}

export function getHistoryState(): { stack: HistoryEntry[]; currentIndex: number } {
  return defaultStore.getState();
}

export function clearHistory(): void {
  defaultStore.clear();
}
