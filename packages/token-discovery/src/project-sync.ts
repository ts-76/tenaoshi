import type { DraftToken, TokenPlan } from './organize.js';
import { diffProjects, type ProjectSnapshot } from './project-diff.js';
import { exportProject, restoreProject } from './project.js';

// Compare immediate alias targets by public name. A change to a primitive
// must not introduce a conflict on every alias that uses it.
function byName(tokens: DraftToken[]) {
  const names = new Map(tokens.map((t) => [t.id, t.name]));
  return new Map(
    tokens.map((t) => {
      const ref = (key: string) => (t.level === 'primitive' ? key : names.get(key)!);
      return [
        t.name,
        { ...t, light: ref(t.light), dark: t.dark === undefined ? undefined : ref(t.dark) },
      ];
    }),
  );
}
function signature(token?: DraftToken) {
  if (!token) return;
  const scalar = (value?: string) => value?.replace(/^custom:/, '');
  return JSON.stringify([
    token.level,
    scalar(token.light),
    scalar(token.dark),
    [...(token.merge ?? [])].sort(),
  ]);
}
type Conflict = { name: string; base?: DraftToken; draft?: DraftToken; incoming?: DraftToken };
type SyncResult = { conflicts: Conflict[]; merged?: ProjectSnapshot; error?: string };

/** Merge active-brand tokens only. A common project export is supplied explicitly. */
export function syncTokenProjects(
  plan: TokenPlan,
  draft: ProjectSnapshot,
  base: string,
  incoming: string,
  choices: Record<string, 'draft' | 'incoming'> = {},
): SyncResult {
  exportProject(plan, draft.tokens, draft.policy, draft.brands);
  const [before, remote] = [base, incoming].map((text) => restoreProject(plan, text));
  for (const project of [before, remote]) {
    const brand = project.version === 2 ? project.brands.active : 'Default';
    if (
      brand !== (draft.brands?.active ?? 'Default') ||
      diffProjects({ tokens: [], policy: project.policy }, { tokens: [], policy: draft.policy })
        .length > 0
    )
      throw Error('Sync requires the same active brand and token policy.');
  }
  const ancestor = byName(before.tokens),
    local = byName(draft.tokens),
    other = byName(remote.tokens);
  const conflicts: Conflict[] = [];
  const selected: DraftToken[] = [];
  let unresolved = false;
  for (const name of new Set([...local.keys(), ...other.keys(), ...ancestor.keys()])) {
    const a = ancestor.get(name),
      l = local.get(name),
      r = other.get(name);
    const initial = signature(a),
      current = signature(l),
      next = signature(r);
    let token = l;
    if (current !== next && next !== initial) {
      if (current === initial) token = r;
      else {
        conflicts.push({ name, base: a, draft: l, incoming: r });
        if (choices[name] === 'incoming') token = r;
        else if (choices[name] !== 'draft') unresolved = true;
      }
    }
    if (token) selected.push(token);
  }
  if (unresolved) return { conflicts };
  // Never reuse a local id for an unrelated addition, even if its original
  // token was removed during this merge.
  const reserved = new Set(draft.tokens.map((t) => t.id));
  let counter = 0;
  const ids = new Map<string, string>();
  for (const t of selected) {
    let id = local.get(t.name)?.id;
    if (!id) {
      id = t.id;
      while (reserved.has(id)) id = 'sync-' + ++counter;
      reserved.add(id);
    }
    ids.set(t.name, id);
  }
  try {
    const tokens = selected.map((t) => {
      const ref = (key: string) => {
        if (t.level === 'primitive') return key;
        const id = ids.get(key);
        if (!id) throw Error('Invalid token reference.');
        return id;
      };
      const token: DraftToken = { ...t, id: ids.get(t.name)!, light: ref(t.light) };
      if (t.dark !== undefined) token.dark = ref(t.dark);
      else delete token.dark;
      return token;
    });
    exportProject(plan, tokens, draft.policy, draft.brands);
    return { conflicts, merged: { tokens, policy: draft.policy, brands: draft.brands ?? null } };
  } catch (error) {
    return { conflicts, error: String(error) };
  }
}
