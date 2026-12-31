import type { DraftToken } from './organize.js';
import type { BrandSet } from './project.js';
import type { TokenPolicy } from './governance.js';

export type ProjectSnapshot = {
  tokens: DraftToken[];
  policy: TokenPolicy | null;
  brands?: BrandSet | null;
};

export type ProjectChange = {
  brand: string;
  token?: string;
  kind: 'active' | 'brand' | 'policy' | 'token';
  breaking: boolean;
  fields: {
    field: 'brand' | 'policy' | 'level' | 'light' | 'dark' | 'override' | 'merge';
    before?: string;
    after?: string;
  }[];
};

function brands(project: ProjectSnapshot) {
  const active = project.brands?.active ?? 'Default';
  const all = new Map<string, ProjectSnapshot>();
  all.set(active, project);
  for (const brand of project.brands?.others ?? []) all.set(brand.name, brand);
  return { active, all };
}

function policyValue(policy: TokenPolicy | null | undefined) {
  if (!policy) return;
  const { naming, deprecated, exceptions } = policy;
  const sorted = [...exceptions]
    .map(({ token, file, property, expires, reason }) => ({
      token,
      file,
      property,
      expires,
      reason,
    }))
    .sort(
      (a, b) =>
        a.token.localeCompare(b.token) ||
        a.file.localeCompare(b.file) ||
        a.property.localeCompare(b.property),
    );
  return JSON.stringify({
    naming,
    deprecated: Object.fromEntries(
      Object.keys(deprecated)
        .sort()
        .map((k) => [k, deprecated[k]]),
    ),
    exceptions: sorted,
  });
}

// Compare public names and resolved values, not local IDs. During editing a
// reference can temporarily be missing or cyclic, so never recurse unbounded.
function tokenValues(tokens: DraftToken[]) {
  const ids = new Map(tokens.map((t) => [t.id, t]));
  function resolve(row: DraftToken, mode: 'light' | 'dark') {
    const seen = new Set<string>();
    let token: DraftToken | undefined = row;
    let alias: string | undefined;
    while (token && !seen.has(token.id)) {
      seen.add(token.id);
      const value: string = token[mode] ?? token.light;
      if (token.level === 'primitive') {
        const scalar = value.replace(/^custom:/, '');
        const category = scalar.split(':')[0];
        const parts =
          category === 'typography'
            ? scalar
                .slice('typography:'.length)
                .split(' / ')
                .map((value) => value !== '–')
            : [];
        return { category, parts, display: alias ? alias + ' → ' + scalar : scalar };
      }
      token = ids.get(value);
      alias ??= token?.name ?? '? ' + value;
    }
    return { category: undefined, parts: [], display: (alias ?? '') + ' → ?' };
  }
  return new Map(
    tokens.map((row) => {
      const light = resolve(row, 'light');
      const dark = resolve(row, 'dark');
      return [
        row.name,
        {
          modes: { light, dark },
          level: row.level,
          light: light.display,
          dark: dark.display,
          override: row.dark === undefined ? undefined : '✓',
          merge: row.merge?.length ? [...row.merge].sort().join(', ') : undefined,
        },
      ];
    }),
  );
}

const modes = ['light', 'dark'] as const;
type Values = ReturnType<typeof tokenValues>;

// Match expand(): absent typography parts emit initial (or no declaration).
// Compare CSS names, since a scalar may also supply a former composite part.
function cssSurface(values: Values, mode: (typeof modes)[number]) {
  const variables = new Map<string, string>();
  for (const [name, row] of values) {
    const { category, parts } = row.modes[mode];
    if (category === 'typography') {
      for (const [i, part] of ['font-size', 'font-weight', 'line-height'].entries())
        if (parts[i]) variables.set(name + '-' + part, part);
    } else if (category) variables.set(name, category);
  }
  return variables;
}

function activeBreaks(before: Values, after: Values) {
  const fields: ProjectChange['fields'] = [];
  for (const field of modes) {
    const next = cssSurface(after, field);
    const lost = [...cssSurface(before, field)].filter(([name, type]) => next.get(name) !== type);
    if (lost.length)
      fields.push({
        field,
        before: lost.map(([name, type]) => name + ' (' + type + ')').join(', '),
        after: lost.map(([name]) => name + ' (' + (next.get(name) ?? '∅') + ')').join(', '),
      });
  }
  return fields;
}

function union<T>(a: Map<string, T>, b: Map<string, T>) {
  return new Set([...a.keys(), ...b.keys()]);
}

/** A rename is a removal and an addition because consumers address tokens by name. */
export function diffProjects(before: ProjectSnapshot, after: ProjectSnapshot): ProjectChange[] {
  const changes: ProjectChange[] = [];
  const a = brands(before),
    b = brands(after);
  const empty = !before.brands && !before.tokens.length && !before.policy;
  if (!empty && a.active !== b.active) {
    const losses = activeBreaks(tokenValues(before.tokens), tokenValues(after.tokens));
    changes.push({
      kind: 'active',
      brand: b.active,
      breaking: losses.length > 0,
      fields: [{ field: 'brand', before: a.active, after: b.active }, ...losses],
    });
  }
  for (const brand of union(a.all, b.all)) {
    const from = a.all.get(brand),
      to = b.all.get(brand);
    if (empty && !to) continue;
    if (!from || !to) {
      changes.push({
        kind: 'brand',
        brand,
        breaking: !to,
        fields: [{ field: 'brand', before: from && brand, after: to && brand }],
      });
    }
    if (!to) continue;
    const prev = policyValue(from?.policy),
      next = policyValue(to.policy);
    if (prev !== next)
      changes.push({
        kind: 'policy',
        brand,
        breaking: false,
        fields: [{ field: 'policy', before: prev, after: next }],
      });
    const old = tokenValues(from?.tokens ?? []),
      current = tokenValues(to.tokens);
    for (const token of union(old, current)) {
      const left = old.get(token),
        right = current.get(token);
      const fields: ProjectChange['fields'] = [];
      for (const field of ['level', 'light', 'dark', 'override', 'merge'] as const) {
        if (left?.[field] !== right?.[field])
          fields.push({ field, before: left?.[field], after: right?.[field] });
      }
      if (fields.length)
        changes.push({
          kind: 'token',
          brand,
          token,
          breaking:
            !right ||
            (!!left &&
              modes.some((mode) => {
                const oldMode = left.modes[mode],
                  newMode = right.modes[mode];
                return (
                  !!oldMode.category &&
                  (oldMode.category !== newMode.category ||
                    oldMode.parts.some((present, i) => present && !newMode.parts[i]))
                );
              })),
          fields,
        });
    }
  }
  return changes.sort((a, b) => Number(b.breaking) - Number(a.breaking));
}
