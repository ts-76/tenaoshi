import { css, expand, type TokenFile } from './export.js';
import type { DraftToken, TokenPlan } from './organize.js';

type Rows = ReturnType<typeof expand>;
const categories = {
  color: ['colors', 'color'],
  spacing: ['spacing', 'spacing'],
  radius: ['borderRadius', 'radius'],
  'font-size': ['fontSize', 'text'],
  'font-weight': ['fontWeight', 'font-weight'],
  'line-height': ['lineHeight', 'leading'],
} as const;

function utilityKey(row: Rows[number]) {
  const prefix = '--' + categories[row.category][1] + '-';
  return row.name.startsWith(prefix) ? row.name.slice(prefix.length) : row.name.slice(2);
}

function variables(rows: Rows, inline: boolean) {
  return css(rows, inline).replace('[data-theme="dark"] {', '.dark, [data-theme="dark"] {');
}

function preset(rows: Rows): TokenFile[] {
  const extend: Record<string, Record<string, string>> = {};
  for (const row of rows) {
    const section = categories[row.category][0];
    const map = (extend[section] ??= {});
    const key = utilityKey(row);
    if (!key || key === 'prototype' || key in map)
      throw Error('Invalid or duplicate Tailwind preset key: ' + key);
    map[key] = 'var(' + row.name + ')';
  }
  return [
    {
      name: 'tailwind.preset.json',
      content: JSON.stringify({ theme: { extend } }, null, 2) + '\n',
    },
    { name: 'tokens.css', content: variables(rows, false) + '\n' },
  ];
}

// Prefer explicit shadcn slots over inferred names. Leave missing slots to the host theme.
const roles: Record<string, string[]> = {
  background: ['surface', 'surface-default'],
  foreground: ['text', 'text-primary'],
  primary: ['action', 'surface-primary'],
  'primary-foreground': ['on-action', 'on-primary'],
  secondary: ['surface-secondary'],
  'secondary-foreground': ['on-secondary'],
  muted: ['surface-muted'],
  'muted-foreground': ['text-muted'],
  accent: [],
  'accent-foreground': ['on-accent'],
  card: ['surface-card'],
  'card-foreground': ['on-card'],
  popover: [],
  'popover-foreground': [],
  destructive: ['surface-danger', 'surface-error'],
  'destructive-foreground': ['on-danger', 'on-error'],
  border: ['border-default'],
  input: [],
  ring: ['outline-focus'],
};
function shadcn(rows: Rows): TokenFile[] {
  const theme = variables(rows, true);
  const slots: string[] = [];
  const bindings: string[] = [];
  function bind(slot: string, row: Rows[number]) {
    slots.push('  --' + slot + ': var(--tn-source-' + row.name.slice(2) + ');');
  }
  const colors = new Map(rows.filter((r) => r.category === 'color').map((r) => [utilityKey(r), r]));
  for (const [slot, aliases] of Object.entries(roles)) {
    const match = [slot, ...aliases].map((key) => colors.get(key)).find(Boolean);
    if (!match) continue;
    bind(slot, match);
    if (!colors.has(slot)) bindings.push('  --color-' + slot + ': var(--' + slot + ');');
  }
  const radius = ['--radius', '--radius-control', '--radius-container']
    .map((name) => rows.find((r) => r.name === name && r.category === 'radius'))
    .find(Boolean);
  if (radius) bind('radius', radius);
  const blocks = [theme];
  // Declare aliases again at each mode boundary so a nested .dark resolves its own source.
  if (slots.length)
    blocks.push(
      ':root, .dark, [data-theme="light"], [data-theme="dark"] {\n' + slots.join('\n') + '\n}',
    );
  if (bindings.length) blocks.push('@theme inline {\n' + bindings.join('\n') + '\n}');
  return [{ name: 'shadcn.css', content: blocks.join('\n\n') + '\n' }];
}
export function frameworkFiles(
  plan: TokenPlan,
  tokens: DraftToken[],
  format: 'shadcn' | 'tailwind3',
): TokenFile[] {
  const rows = expand(plan, tokens);
  for (const row of rows) {
    if (!utilityKey(row)) throw Error('Empty Tailwind utility name: ' + row.name);
    for (const cell of [row.light, row.dark]) {
      if (cell?.value.startsWith('--'))
        throw Error('Resolve the CSS reference before framework export: ' + cell.value);
    }
  }
  return format === 'shadcn' ? shadcn(rows) : preset(rows);
}
