import type { AnnotationAnchor } from '@tenaoshi/core';
import type { StyleProperty } from './editor-model.js';
import type { SavedStaged } from './staged.js';

export type SourceRevision = { file: string; digest: string };
export type DraftSelection = SourceRevision & {
  source: string;
  path: string;
  instanceId: string;
  shared?: true;
};
export type DraftView = { zoom: number | null; x: number; y: number };
export type DraftProperty = {
  target: DraftSelection;
  property: StyleProperty | 'text';
  mode?: 'instant' | 'staged';
  scope: string;
  value: string;
  revisions: SourceRevision[];
};
export type DraftAnnotation = {
  id?: string;
  createId?: string;
  originalText?: string;
  sourceDigest?: string | null;
  file?: string;
  text: string;
  anchor: AnnotationAnchor;
};
export type Draft = {
  staged?: SavedStaged;
  annotation?: DraftAnnotation;
  fields: DraftProperty[];
  selection?: DraftSelection;
};
export type SavedDraft = Draft & { savedAt: number };

const prefix = 'tenaoshi.draft.v1.';
const tabKey = prefix + 'tab';
export const draftLifetime = 7 * 24 * 60 * 60 * 1000;
const empty = (): Draft => ({ fields: [] });
const hasDraft = (draft: Draft) =>
  !!(draft.staged || draft.annotation || draft.fields.length || draft.selection);

type Entry = { draft?: SavedDraft; pending?: SavedDraft[]; view?: DraftView; savedAt: number };

export function readDraftEntry(storage: Storage, key: string, now: number): Entry | undefined {
  const raw = storage.getItem(key);
  if (!raw) return;
  try {
    const entry = JSON.parse(raw) as Entry;
    if (
      entry.view &&
      (!Number.isFinite(entry.view.x) ||
        !Number.isFinite(entry.view.y) ||
        (entry.view.zoom !== null &&
          (!Number.isFinite(entry.view.zoom) || entry.view.zoom < 0.1 || entry.view.zoom > 4)))
    )
      delete entry.view;
    if (Number.isFinite(entry.savedAt) && entry.savedAt + draftLifetime > now) {
      const fresh = (draft: SavedDraft) =>
        Array.isArray(draft?.fields) &&
        Number.isFinite(draft.savedAt) &&
        draft.savedAt + draftLifetime > now;
      const filtered = entry.pending?.filter(fresh);
      const expiredDraft = entry.draft && !fresh(entry.draft);
      if (expiredDraft || filtered?.length !== entry.pending?.length) {
        if (expiredDraft) delete entry.draft;
        entry.pending = filtered;
        storage.setItem(key, JSON.stringify(entry));
      }
      return entry;
    }
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error;
  }
  storage.removeItem(key);
}

async function tabStorage() {
  const storage = window.sessionStorage;
  const tab = storage.getItem(tabKey) ?? crypto.randomUUID();
  if (!navigator.locks) throw Error('Tab isolation is unavailable.');
  const acquired = await new Promise<boolean>((resolve, reject) => {
    navigator.locks
      .request(tabKey + tab, { ifAvailable: true }, (lock) => {
        resolve(!!lock);
        if (lock)
          return new Promise<void>((release) =>
            window.addEventListener('pagehide', (event) => {
              if (!event.persisted) release();
            }),
          );
      })
      .catch(reject);
  });
  if (!acquired) {
    // Browsers can copy sessionStorage when opening or duplicating a tab.
    for (const key of Object.keys(storage)) if (key.startsWith(prefix)) storage.removeItem(key);
    return tabStorage();
  }
  storage.setItem(tabKey, tab);
  for (const key of Object.keys(storage))
    if (key.startsWith(prefix) && key !== tabKey) readDraftEntry(storage, key, Date.now());
  return storage;
}

export function propertyDraftKey({ target, scope, property }: DraftProperty) {
  return JSON.stringify([target.path, target.source, target.instanceId, scope, property]);
}

export function latestPropertyDrafts(fields: DraftProperty[]) {
  const latest = new Map<string, DraftProperty>();
  for (const field of fields) {
    const key = propertyDraftKey(field);
    latest.delete(key);
    latest.set(key, field);
  }
  return [...latest.values()];
}

export function safeDraftText(value: string) {
  return !/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+\S+|\bAuthorization(?:\\?["'])?\s*:\s*(?:\\?["'])?Basic\s+\S+|\b(?:password|passwd|api[_-]?key|access[_-]?token|secret)(?:\\?["'])?\s*[:=]\s*\S+|\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?|AKIA)[\w-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|https?:\/\/[^\s/]+@|[?&#](?:token|key|code|signature|session|auth)=[^\s&#]+)/i.test(
    value,
  );
}

export async function openDraftStorage(project?: string, credential?: string) {
  const key = prefix + project;
  let storage: Storage | undefined;
  let entry: Entry | undefined;
  let error = false;
  if (project) {
    try {
      storage = await tabStorage();
      entry = readDraftEntry(storage, key, Date.now());
    } catch {
      storage = undefined;
      error = true;
    }
  }
  let pending = [...(entry?.pending ?? []), ...(entry?.draft ? [entry.draft] : [])];
  let view = entry?.view;
  let active = empty();
  let activeAt = 0;
  let status: { offer?: SavedDraft; error: boolean } = { offer: pending[0], error };
  const listeners = new Set<() => void>();
  function notify() {
    const offer = pending[0];
    if (status.offer !== offer || status.error !== error) status = { offer, error };
    for (const listener of listeners) listener();
  }
  function write() {
    if (!storage) return;
    const draft = hasDraft(active) ? { ...active, savedAt: activeAt } : undefined;
    try {
      if (draft || pending.length || view)
        storage.setItem(key, JSON.stringify({ draft, pending, view, savedAt: Date.now() }));
      else storage.removeItem(key);
      if (error) {
        error = false;
        notify();
      }
    } catch {
      try {
        if (pending.length) {
          // Drop the stale active snapshot if the smaller recovery queue fits.
          storage.setItem(key, JSON.stringify({ pending, savedAt: Date.now() }));
        } else {
          storage.removeItem(key);
        }
      } catch {
        // Preserve the last saved queue when the browser rejects every write.
      }
      if (!error) {
        error = true;
        notify();
      }
    }
  }
  function change(patch: Partial<Draft>) {
    active = { ...active, ...patch };
    activeAt = Date.now();
    write();
  }
  function safe(value: string) {
    let decoded = value;
    try {
      decoded = decodeURIComponent(value);
    } catch {}
    return (
      safeDraftText(value) &&
      safeDraftText(decoded) &&
      (!credential || (!value.includes(credential) && !decoded.includes(credential)))
    );
  }
  function safeStaged(draft: SavedStaged) {
    return draft.entries.every(({ edit, targets, destinations }) => {
      const texts = [
        edit.file,
        edit.newRuleFile ?? '',
        JSON.stringify(edit.change),
        ...targets.map(({ source }) => source),
        ...(destinations ?? []).map((destination) => JSON.stringify(destination)),
      ];
      if (edit.change.type === 'text') texts.push(edit.change.value);
      return texts.every(safe);
    });
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getStatus: () => status,
    getView: () => view,
    setView(next: DraftView) {
      if (view?.x === next.x && view.y === next.y && view.zoom === next.zoom) return;
      view = next;
      write();
    },
    setSelection(next?: DraftSelection) {
      if (JSON.stringify(next) !== JSON.stringify(active.selection))
        change({ selection: next && safe(next.path) && safe(next.source) ? next : undefined });
    },
    setStaged(next?: SavedStaged) {
      // The stage is atomic. Persisting a subset could split a multi-file edit.
      change({ staged: next && safeStaged(next) ? next : undefined });
    },
    setAnnotation(next?: DraftAnnotation) {
      change({
        annotation:
          next?.text.trim() &&
          safe(next.text) &&
          safe(next.originalText ?? '') &&
          safe(next.anchor.url) &&
          safe(next.anchor.source ?? '')
            ? next
            : undefined,
      });
    },
    rebindProperties(resolveTarget: (target: DraftSelection) => DraftSelection) {
      const fields = active.fields.map((field) => {
        const target = resolveTarget(field.target);
        return target === field.target ? field : { ...field, target };
      });
      if (fields.some((field, index) => field !== active.fields[index])) {
        change({ fields: latestPropertyDrafts(fields) });
        notify();
      }
    },
    setProperty(field: DraftProperty, value: string | null) {
      const id = propertyDraftKey(field);
      const fields = active.fields.filter((current) => propertyDraftKey(current) !== id);
      if (
        value !== null &&
        value.length <= 4096 &&
        safe(value) &&
        safe(field.target.path) &&
        safe(field.target.source) &&
        safe(field.scope)
      ) {
        fields.push({ ...field, value });
      }
      change({ fields });
      notify();
    },
    conflictingProperty(field: DraftProperty) {
      return active.fields.find(
        (current) =>
          propertyDraftKey(current) === propertyDraftKey(field) &&
          (current.value !== field.value ||
            (current.mode ?? 'instant') !== (field.mode ?? 'instant')),
      );
    },
    getProperty(field?: DraftProperty) {
      if (!field) return;
      return active.fields.find(
        (current) =>
          propertyDraftKey(current) === propertyDraftKey(field) &&
          (current.mode ?? 'instant') === (field.mode ?? 'instant') &&
          JSON.stringify(current.revisions) === JSON.stringify(field.revisions) &&
          current.target.digest === field.target.digest,
      )?.value;
    },
    unreplacedProperties(fields: DraftProperty[]) {
      const replacing = new Set(fields.map(propertyDraftKey));
      return active.fields.filter((field) => !replacing.has(propertyDraftKey(field)));
    },
    consume(fields: DraftProperty[] = [], deferred?: SavedDraft) {
      pending = deferred ? [deferred, ...pending.slice(1)] : pending.slice(1);
      const restored = new Set(fields.map(propertyDraftKey));
      change({
        fields: [
          ...active.fields.filter((field) => !restored.has(propertyDraftKey(field))),
          ...fields,
        ],
      });
      notify();
    },
  };
}

export type DraftStorage = Awaited<ReturnType<typeof openDraftStorage>>;
