type Mode = 'light' | 'dark';
type Color = { r: number; g: number; b: number; a: number };
type Value = number | string | Color | { type: 'VARIABLE_ALIAS'; id: string };
type Variable = {
  id: string;
  name: string;
  resolvedType: 'STRING' | 'FLOAT' | 'COLOR';
  valuesByMode: Record<string, Value | null>;
};
type Remote = Variable & { variableCollectionId: string; remote?: boolean };
type Collection = {
  id: string;
  name: string;
  remote?: boolean;
  isExtension?: boolean;
  modes: { modeId: string; name: string }[];
};
const modes: Mode[] = ['light', 'dark'];
function same(a: Value | null | undefined, b: Value) {
  if (a === b) return true;
  if (!a || typeof a !== 'object' || typeof b !== 'object') return false;
  if ('type' in b) return 'type' in a && a.type === b.type && a.id === b.id;
  if ('type' in a) return false;
  return (['r', 'g', 'b', 'a'] as const).every(
    (k) => Math.abs((a[k] ?? (k === 'a' ? 1 : NaN)) - b[k]) < 1e-6,
  );
}
function valueFor(
  v: Variable,
  mode: Mode,
  ids: Map<string, string>,
  vars: Map<string, Variable>,
): Value {
  const raw = v.valuesByMode?.[mode];
  if (raw !== null && typeof raw === 'object') {
    if ('type' in raw && raw.type === 'VARIABLE_ALIAS') {
      const target = vars.get(raw.id);
      if (
        !target ||
        target.resolvedType !== v.resolvedType ||
        !target.name.startsWith(v.name.startsWith('component/') ? 'semantic/' : 'primitive/') ||
        v.name.startsWith('primitive/')
      )
        throw Error('Invalid alias: ' + v.name);
      return { type: 'VARIABLE_ALIAS', id: ids.get(raw.id)! };
    }
    if (v.resolvedType === 'COLOR' && 'r' in raw) {
      const { r, g, b, a } = raw;
      if ([r, g, b, a].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) return { r, g, b, a };
    }
  }
  if (v.resolvedType === 'FLOAT' && typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (v.resolvedType === 'STRING' && typeof raw === 'string') return raw;
  throw Error('Invalid or missing ' + mode + ' value: ' + v.name);
}

/** Prepare only creates and value changes. Never rename existing modes or remove unrelated data. */
export function figmaSyncPlan(input: unknown, response: unknown) {
  const local = input as { version: number; collection: string; variables: Variable[] };
  const remote = response as {
    error?: boolean;
    meta: { variableCollections: Record<string, Collection>; variables: Record<string, Remote> };
  };
  if (
    local?.version !== 1 ||
    local.collection !== 'Tenaoshi' ||
    !Array.isArray(local.variables) ||
    !local.variables.length ||
    local.variables.length > 600
  )
    throw Error('Invalid Figma export.');
  if (
    !remote?.meta ||
    remote.error ||
    ![remote.meta.variableCollections, remote.meta.variables].every(
      (v) => v && typeof v === 'object' && !Array.isArray(v),
    )
  )
    throw Error('Invalid local variables response.');
  const collections = Object.values(remote.meta.variableCollections).filter(
    (c) => !c.remote && c.name === local.collection,
  );
  const collection = collections[0];
  if (collections.length > 1 || collection?.isExtension)
    throw Error('Ambiguous or extended collection.');
  const variableCollectionId = collection?.id ?? 'tn_collection';
  const variableCollections = collection
    ? []
    : [
        {
          action: 'CREATE',
          id: variableCollectionId,
          name: local.collection,
          initialModeId: 'tn_light',
        },
      ];
  const variableModes: {
    action: string;
    id: string;
    name: string;
    variableCollectionId: string;
  }[] = [];
  const modeIds = new Map<Mode, string>();
  for (const mode of modes) {
    const matches = collection?.modes.filter((m) => m.name.toLowerCase() === mode) ?? [];
    if (matches.length > 1 || (collection && !matches.length))
      throw Error('Expected unique Light and Dark modes.');
    const id = matches[0]?.modeId ?? 'tn_' + mode;
    modeIds.set(mode, id);
    if (!collection)
      variableModes.push({
        action: mode === 'light' ? 'UPDATE' : 'CREATE',
        id,
        name: mode === 'light' ? 'Light' : 'Dark',
        variableCollectionId,
      });
  }
  const existing = new Map<string, Remote>();
  for (const v of Object.values(remote.meta.variables)) {
    if (!collection || v.remote || v.variableCollectionId !== variableCollectionId) continue;
    if (existing.has(v.name)) throw Error('Ambiguous variable: ' + v.name);
    existing.set(v.name, v);
  }
  const ids = new Map<string, string>(),
    vars = new Map<string, Variable>();
  const variables: {
    action: string;
    id: string;
    name: string;
    variableCollectionId: string;
    resolvedType: string;
  }[] = [];
  for (const v of local.variables) {
    if (
      !v ||
      typeof v.id !== 'string' ||
      !/^--[A-Za-z_][\w-]*$/.test(v.id) ||
      !['primitive', 'semantic', 'component'].some(
        (level) => v.name === level + '/' + v.id.slice(2),
      ) ||
      vars.has(v.id) ||
      !['STRING', 'FLOAT', 'COLOR'].includes(v.resolvedType)
    )
      throw Error('Invalid or duplicate variable.');
    const prev = existing.get(v.name);
    if (prev && prev.resolvedType !== v.resolvedType) throw Error('Type conflict: ' + v.name);
    const id = prev?.id ?? 'tn_var_' + ids.size;
    ids.set(v.id, id);
    vars.set(v.id, v);
    if (!prev)
      variables.push({
        action: 'CREATE',
        id,
        name: v.name,
        variableCollectionId,
        resolvedType: v.resolvedType,
      });
  }
  const variableModeValues: { variableId: string; modeId: string; value: Value }[] = [];
  const changes: { name: string; mode: Mode; before: Value | null; after: Value }[] = [];
  for (const v of local.variables)
    for (const mode of modes) {
      const modeId = modeIds.get(mode)!;
      const before = existing.get(v.name)?.valuesByMode?.[modeId] ?? null;
      const value = valueFor(v, mode, ids, vars);
      if (same(before, value)) continue;
      changes.push({ name: v.name, mode, before, after: value });
      variableModeValues.push({ variableId: ids.get(v.id)!, modeId, value });
    }
  return {
    changes,
    payload: { variableCollections, variableModes, variables, variableModeValues },
  };
}
