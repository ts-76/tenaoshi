import { validateTokenDraft, type DraftToken, type TokenPlan } from './organize.js';

function builder(plan: TokenPlan, current: DraftToken[]) {
  validateTokenDraft(plan, current);
  const tokens = [...current],
    ids = new Set(tokens.map((t) => t.id)),
    names = new Set(tokens.map((t) => t.name));
  const existing = new Set(plan.reservedNames ?? plan.entries.flatMap((e) => e.existing));
  let n = 1;
  function append(name: string, level: DraftToken['level'], light: string, dark?: string) {
    while (ids.has('auto' + n)) n++;
    const id = 'auto' + n++;
    ids.add(id);
    names.add(name);
    tokens.push({ id, name, level, light, ...(dark ? { dark } : {}) });
    return id;
  }
  return { tokens, names, existing, append };
}

export function suggestTokenDraft(plan: TokenPlan, current: DraftToken[] = [], minUses = 2) {
  if (!Number.isInteger(minUses) || minUses < 1) throw Error('Invalid minimum usage.');
  const { tokens, names, existing, append } = builder(plan, current);
  const used = new Set(
    current
      .filter((t) => t.level === 'primitive')
      .flatMap((t) => [t.light, t.dark, ...(t.merge ?? [])]),
  );
  const roles = new Map<string, { id: string; count: number; tied: boolean }>();
  for (const e of [...plan.entries].sort((a, b) => b.count - a.count)) {
    if (tokens.length >= 200) break;
    if (e.count < minUses || used.has(e.key) || names.has(e.suggested)) continue;
    const id = append(e.suggested, 'primitive', e.key);
    for (const role of e.roles ?? []) {
      const best = roles.get(role.name);
      if (!best || role.count > best.count)
        roles.set(role.name, { id, count: role.count, tied: false });
      else if (role.count === best.count) best.tied = true;
    }
  }
  for (const [name, role] of [...roles].sort((a, b) => b[1].count - a[1].count)) {
    if (tokens.length >= 200) break;
    if (!role.tied && !existing.has(name) && !names.has(name)) append(name, 'semantic', role.id);
  }
  validateTokenDraft(plan, tokens);
  return tokens;
}

function luminance(hex: string) {
  if (!/^#[\da-f]{6}$/i.test(hex)) throw Error('Expected an opaque hex color.');
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function themePalette(brand: string) {
  const light = brand.toLowerCase();
  const ink = (color: string) => (contrastRatio(color, '#ffffff') >= 4.5 ? '#ffffff' : '#000000');
  const onLight = ink(light);
  const dark =
    '#' +
    [1, 3, 5]
      .map((i) => Math.round(parseInt(light.slice(i, i + 2), 16) * 0.65 + 255 * 0.35).toString(16))
      .join('');
  return [
    ['surface', '#ffffff', '#151515'],
    ['text', '#151515', '#ffffff'],
    ['action', light, dark],
    ['on-action', onLight, ink(dark)],
  ];
}
export function buildTheme(plan: TokenPlan, current: DraftToken[], brand: string) {
  const { tokens, names, existing, append } = builder(plan, current);
  if (current.length + 8 > 200) throw Error('Token limit exceeded.');
  for (const [role, a, b] of themePalette(brand)) {
    const primitive = '--brand-' + role,
      semantic = '--color-' + role;
    if ([primitive, semantic].some((n) => names.has(n) || existing.has(n)))
      throw Error('Theme name already in use.');
    const id = append(primitive, 'primitive', 'custom:color:' + a, 'custom:color:' + b);
    append(semantic, 'semantic', id);
  }
  validateTokenDraft(plan, tokens);
  return tokens;
}
