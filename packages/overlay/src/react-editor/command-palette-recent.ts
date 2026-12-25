const limit = 12;

function key(workspaceId: string) {
  return 'tenaoshi.command-palette.v1.' + workspaceId;
}

export function readRecentCommands(workspaceId: string | undefined, storage?: Storage): string[] {
  if (!workspaceId) return [];
  try {
    const value: unknown = JSON.parse(
      (storage ?? window.localStorage).getItem(key(workspaceId)) ?? '[]',
    );
    if (Array.isArray(value))
      return [
        ...new Set(value.filter((id): id is string => typeof id === 'string' && id.length <= 4096)),
      ].slice(0, limit);
  } catch {
    // The palette remains available when storage is blocked.
  }
  return [];
}

export function rememberCommand(
  workspaceId: string | undefined,
  id: string,
  recent: string[],
  storage?: Storage,
) {
  if (!workspaceId || id.length > 4096) return recent;
  const previous = new Set([...readRecentCommands(workspaceId, storage), ...recent]);
  previous.delete(id);
  const values = [id, ...previous].slice(0, limit);
  try {
    (storage ?? window.localStorage).setItem(key(workspaceId), JSON.stringify(values));
  } catch {
    // Keep an in-memory list for the current workspace.
  }
  return values;
}
