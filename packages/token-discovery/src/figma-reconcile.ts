import { exportTokens } from './export.js';
import { figmaSyncPlan } from './figma-sync.js';
import { normalizeColor } from './colors.js';
import { customEntry, draftEntries, type DraftToken, type TokenPlan } from './organize.js';

export type FigmaChoices = Partial<Record<string, 'draft' | 'figma'>>;
type Change = ReturnType<typeof figmaSyncPlan>['changes'][number];
type Value = Change['before'];
type Remote = {
  meta: {
    variables: Record<
      string,
      { id: string; name: string; remote?: boolean; variableCollectionId: string }
    >;
    variableCollections: Record<string, { name: string; id: string; remote?: boolean }>;
  };
};
type Variable = { name: string; category: string; valuesByMode: Record<string, Value> };
function signature(value: Value) {
  if (value && typeof value === 'object') {
    if ('type' in value) return JSON.stringify(['ref', value.id]);
    return JSON.stringify([value.r, value.g, value.b, value.a ?? 1]);
  }
  return JSON.stringify(value);
}
function literal(value: Value, category: string, localValue: string) {
  if (value === null) return;
  let raw: string | undefined;
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Figma FLOAT has no unit. The local mode distinguishes a length from a multiplier.
    const unitless =
      category === 'font-weight' || (category === 'line-height' && !localValue.endsWith('px'));
    raw = String(value) + (unitless ? '' : 'px');
  } else if (typeof value === 'string') raw = value;
  else if (typeof value === 'object' && !('type' in value) && category === 'color') {
    const channels = [value.r, value.g, value.b, value.a ?? 1];
    if (channels.every((c) => Number.isFinite(c) && c >= 0 && c <= 1))
      raw = normalizeColor(
        'rgb(' +
          channels
            .slice(0, 3)
            .map((c) => c * 255)
            .join(' ') +
          ' / ' +
          channels[3] +
          ')',
      );
  }
  if (!raw) return;
  const key = 'custom:' + category + ':' + raw;
  return customEntry(key, '')?.key;
}
function key(c: Change) {
  return c.name + ':' + c.mode;
}

/** Only the intersection can be pulled. New draft variables may be created in Figma.
 * Remote-only names remain untouched. The base is the last synced Tenaoshi export. */
export function reconcileFigma(
  plan: TokenPlan,
  rows: DraftToken[],
  remote: unknown,
  base?: unknown,
  choices: FigmaChoices = {},
) {
  const local = JSON.parse(exportTokens(plan, rows, 'figma')[0].content) as {
    variables: Variable[];
  };
  const entries = draftEntries(plan, rows);
  const delta = figmaSyncPlan(local, remote).changes;
  const byName = new Map(rows.map((row) => [row.name, row]));
  const variables = new Map(local.variables.map((v) => [v.name, v]));
  const baseDelta = base === undefined ? [] : figmaSyncPlan(base, remote).changes;
  const previous = new Map(baseDelta.map((change) => [key(change), change]));
  const baseVars = new Map(
    (base === undefined ? [] : (base as { variables: Variable[] }).variables).map((v) => [
      v.name,
      v,
    ]),
  );
  const { variableCollections, variables: existing } = (remote as Remote).meta;
  const collection = Object.values(variableCollections).find(
    (c) => !c.remote && c.name === 'Tenaoshi',
  );
  const targets = new Map<string, string>();
  for (const v of Object.values(existing)) {
    if (!collection || v.remote || v.variableCollectionId !== collection.id) continue;
    if (!v.id || typeof v.id !== 'string' || targets.has(v.id))
      throw Error('Ambiguous Figma variable ID.');
    targets.set(v.id, v.name);
  }
  const changes = delta.map((change) => {
    const { name, mode, before } = change;
    const token = '--' + name.slice(name.indexOf('/') + 1);
    const id = token + ':' + mode;
    const row = byName.get(token);
    const variable = variables.get(name)!;
    const old = baseVars.get(name);
    const kind: 'create' | 'pull' | 'push' | 'conflict' =
      before === null
        ? 'create'
        : !old
          ? 'conflict'
          : !previous.has(key(change))
            ? 'push'
            : signature(old.valuesByMode[mode]) === signature(variable.valuesByMode[mode])
              ? 'pull'
              : 'conflict';
    let incoming: string | undefined;
    if (row && name === row.level + '/' + token.slice(2)) {
      if (row.level === 'primitive')
        incoming = literal(before, variable.category, entries.get(row[mode] ?? row.light)!.value);
      else if (
        before &&
        typeof before === 'object' &&
        'type' in before &&
        before.type === 'VARIABLE_ALIAS'
      ) {
        const target = targets.get(before.id);
        if (target && variables.get(target)?.category === variable.category) {
          const ref = byName.get('--' + target.slice(target.indexOf('/') + 1));
          if (ref?.level === (row.level === 'semantic' ? 'primitive' : 'semantic'))
            incoming = ref.id;
        }
      }
    }
    const decision =
      choices[id] ??
      (kind === 'pull'
        ? incoming
          ? 'figma'
          : undefined
        : kind === 'conflict'
          ? undefined
          : 'draft');
    if (decision !== undefined && decision !== 'draft' && (decision !== 'figma' || !incoming))
      throw Error('Invalid sync choice.');
    return {
      id,
      token,
      mode,
      kind,
      decision,
      incoming,
      draft: variable.valuesByMode[mode],
      figma: before,
      base: old?.valuesByMode[mode],
    };
  });
  if (changes.some((c) => !c.decision)) return { changes };
  const pulls = new Map(
    changes.filter((c) => c.decision === 'figma').map((c) => [c.id, c.incoming!]),
  );
  const tokens = rows.map((row) => {
    const light = pulls.get(row.name + ':light') ?? row.light;
    const dark = pulls.get(row.name + ':dark') ?? row.dark ?? row.light;
    if (light === row.light && dark === (row.dark ?? row.light)) return row;
    return { ...row, light, ...(dark !== light || row.dark ? { dark } : {}) };
  });
  const file = exportTokens(plan, tokens, 'figma')[0];
  // A pull must round-trip exactly and must not introduce unreviewed writes.
  const outgoing = figmaSyncPlan(JSON.parse(file.content), remote).changes;
  const expected = delta.filter((_, i) => changes[i].decision === 'draft');
  if (
    outgoing.length !== expected.length ||
    outgoing.some(
      (c, i) => key(c) !== key(expected[i]) || signature(c.after) !== signature(expected[i].after),
    )
  )
    throw Error('Cannot safely round-trip these values.');
  return { changes, tokens, file };
}
