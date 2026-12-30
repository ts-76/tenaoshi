type Modes = { light: string; dark?: string };
type Variable = {
  name: string;
  type: 'COLOR' | 'FLOAT';
  values: Record<string, unknown>;
  modes: Modes;
  scopes: unknown;
};
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512;
}

function collectionModes(
  collection: Record<string, unknown>,
  warnings: string[],
): Modes | undefined {
  const { modes, defaultModeId } = collection;
  if (!Array.isArray(modes) || !modes.length) return;
  const ids = new Set<string>();
  let light: string | undefined, dark: string | undefined;
  for (const item of modes) {
    if (!object(item) || !id(item.modeId) || ids.has(item.modeId) || typeof item.name !== 'string')
      return;
    ids.add(item.modeId);
    const name = item.name.trim().toLowerCase();
    if (name === 'light') {
      if (light) return;
      light = item.modeId;
    }
    if (name === 'dark') {
      if (dark) return;
      dark = item.modeId;
    }
  }
  if (modes.length === 1) return { light: modes[0].modeId };
  if (!light && id(defaultModeId) && ids.has(defaultModeId) && defaultModeId !== dark)
    light = defaultModeId;
  if (!light) return;
  if (modes.length > (dark ? 2 : 1))
    warnings.push(
      'Ignored additional Figma modes: ' +
        (id(collection.name) ? collection.name : light).slice(0, 80),
    );
  return { light, dark };
}

// Variable IDs are opaque, collection-local mode IDs must never be used to
// resolve an alias in a different collection.
export function figmaVariables(data: unknown, warnings: string[]) {
  if (
    !object(data) ||
    data.error ||
    !object(data.meta) ||
    !object(data.meta.variableCollections) ||
    !object(data.meta.variables)
  )
    throw Error('Expected a Figma local variables response.');
  const collections = new Map<string, Modes>();
  for (const [key, c] of Object.entries(data.meta.variableCollections)) {
    if (!id(key) || !object(c) || c.id !== key || c.remote || c.isExtension) continue;
    const modes = collectionModes(c, warnings);
    if (modes) collections.set(key, modes);
  }
  const variables = new Map<string, Variable>();
  const candidates = Object.entries(data.meta.variables);
  if (candidates.length > 2000) throw Error('Too many import candidates.');
  for (const [key, v] of candidates) {
    const modes =
      object(v) && id(v.variableCollectionId) && collections.get(v.variableCollectionId);
    if (
      !id(key) ||
      !object(v) ||
      v.id !== key ||
      v.remote ||
      !modes ||
      !id(v.name) ||
      !object(v.valuesByMode) ||
      (v.resolvedType !== 'COLOR' && v.resolvedType !== 'FLOAT')
    ) {
      warnings.push(
        'Unsupported Figma variable or collection: ' +
          (object(v) && id(v.name) ? v.name : key).slice(0, 80),
      );
      continue;
    }
    const name =
      '--' +
      v.name
        .trim()
        .replace(/^--/, '')
        .replace(/[\s/]+/g, '-')
        .toLowerCase();
    variables.set(key, {
      name,
      type: v.resolvedType,
      values: v.valuesByMode,
      modes,
      scopes: v.scopes,
    });
  }
  function read(v: Variable, mode: string) {
    if (!Object.hasOwn(v.values, mode)) return;
    const value = v.values[mode];
    if (object(value) && value.type === 'VARIABLE_ALIAS') {
      if (id(value.id) && variables.get(value.id)?.type === v.type)
        return { ref: 'figma:' + value.id };
      return;
    }
    if (v.type === 'FLOAT') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return;
      if (
        (Array.isArray(v.scopes) && v.scopes.includes('OPACITY')) ||
        /(^|-)opacity(-|$)/.test(v.name)
      )
        return;
      return /(^|-)(font-?weight|weight|line-?height|leading)(-|$)/.test(v.name)
        ? String(value)
        : value + 'px';
    }
    if (!object(value)) return;
    const { r, g, b, a = 1 } = value;
    if (![r, g, b, a].every((x) => typeof x === 'number' && x >= 0 && x <= 1)) return;
    return 'rgb(' + [r, g, b].map((x) => Number(x) * 255).join(' ') + ' / ' + a + ')';
  }
  return Array.from(variables, ([key, v]) => ({
    path: 'figma:' + key,
    name: v.name,
    light: read(v, v.modes.light),
    ...(v.modes.dark ? { dark: read(v, v.modes.dark) } : {}),
  }));
}
