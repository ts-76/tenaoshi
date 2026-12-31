import { registryKey } from '@tenaoshi/token-discovery';
export type RegistryEntry = { name: string; content: string; savedAt: string };
type Action =
  | { imported: RegistryEntry[]; replace?: RegistryEntry[] }
  | { add: RegistryEntry }
  | { remove: RegistryEntry };
export function editRegistry(entries: RegistryEntry[], action: Action): RegistryEntry[] {
  if ('imported' in action) {
    const replacements = action.replace ?? [];
    let remaining = entries;
    for (const remove of replacements) {
      if (!action.imported.some((row) => row.name === remove.name))
        throw Error('Registry changed. Reopen the registry.');
      remaining = editRegistry(remaining, { remove });
    }
    return action.imported.reduceRight((next, add) => editRegistry(next, { add }), remaining);
  }
  if ('remove' in action) {
    const { name, content, savedAt } = action.remove;
    const next = entries.filter(
      (row) => row.name !== name || row.content !== content || row.savedAt !== savedAt,
    );
    if (next.length === entries.length) throw Error('Registry changed. Reopen the registry.');
    return next;
  }
  const { name, content } = action.add;
  const key = registryKey(name);
  if (entries.some((e) => registryKey(e.name) === key))
    throw Error('Choose another registry name.');
  if (entries.length >= 20) throw Error('The registry already holds 20 systems.');
  if (new TextEncoder().encode(content).length > 512 * 1024) throw Error('File exceeds 512 KiB.');
  return [action.add, ...entries];
}

// Read and change the same workspace in one transaction so concurrent tabs
// cannot overwrite each other's registrations.
export function registry(workspace: string, action?: Action): Promise<RegistryEntry[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('tenaoshi.design-registry', 1);
    const unavailable = () => reject(Error('Browser registry storage unavailable.'));
    open.onupgradeneeded = () => open.result.createObjectStore('systems');
    open.onerror = unavailable;
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('systems', action ? 'readwrite' : 'readonly');
      db.close();
      const store = tx.objectStore('systems');
      const request = store.get(workspace);
      let entries: RegistryEntry[];
      tx.onabort = unavailable;
      tx.oncomplete = () => resolve(entries);
      request.onsuccess = () => {
        try {
          entries = request.result ?? [];
          if (
            !Array.isArray(entries) ||
            entries.some(
              (e) =>
                typeof e?.name !== 'string' ||
                typeof e.content !== 'string' ||
                typeof e.savedAt !== 'string',
            )
          )
            throw Error('Browser registry storage unavailable.');
          if (action) {
            entries = editRegistry(entries, action);
            store.put(entries, workspace);
          }
        } catch (error) {
          reject(error);
          tx.abort();
        }
      };
    };
  });
}
