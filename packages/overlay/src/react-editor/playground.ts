import type { ComponentDoc, TokenDashboard } from '@tenaoshi/token-discovery';

export function playground(doc: ComponentDoc, edits: Map<string, string | null>) {
  const props = doc.api?.props ?? [];
  const axes = new Map(
    doc.fields.flatMap((f) => (f.prop ? [[f.prop, f.values.map((v) => v.label)] as const] : [])),
  );
  for (const p of props) if (p.values.length) axes.set(p.name, p.values);
  const controls = [
    ...new Set([...axes.keys(), ...props.filter((p) => p.primitive).map((p) => p.name)]),
  ]
    .filter((name) => /^[A-Za-z_$][\w$-]*$/.test(name) && name !== '__proto__')
    .map((name) => {
      const prop = props.find((p) => p.name === name);
      const choices = axes.get(name);
      const kind = choices ? 'choice' : prop?.primitive;
      const initial = choices?.[0] ?? (kind === 'boolean' ? 'false' : kind === 'number' ? '0' : '');
      const optional = prop?.required === false;
      const value = edits.has(name) ? edits.get(name) : optional && !choices ? null : initial;
      return { name, kind, choices, optional, initial, value };
    });
  const selected = (name: string) => controls.find((c) => c.name === name)?.value;
  const variants = props.filter((p) => p.values.length);
  const matches =
    doc.api?.variantUses
      ?.filter(({ choices }) =>
        variants.every((prop, i) => {
          const value = selected(prop.name);
          return value == null ? choices[i] === -2 : prop.values[choices[i]] === value;
        }),
      )
      .map(({ site }) => site) ?? [];
  const missing = props
    .filter((p) => p.required && !controls.some((c) => c.name === p.name))
    .map((p) => p.name);
  const attributes = controls.flatMap(({ name, kind, value }) => {
    if (value == null) return [];
    if (kind === 'number' && (!value.trim() || !Number.isFinite(Number(value)))) {
      missing.push(name);
      return [];
    }
    if (kind === 'choice' && /^[\w-]+$/.test(value)) return [' ' + name + '="' + value + '"'];
    const literal =
      kind === 'boolean' ? value === 'true' : kind === 'number' ? Number(value) : value;
    return [' ' + name + '={' + JSON.stringify(literal).replaceAll('<', '\\u003c') + '}'];
  });
  const example = '<' + doc.name + attributes.join('') + ' />';
  return { controls, selected, matches, hasVariants: !!variants.length, missing, example };
}

export function category(prop: string) {
  if (/^(color|backgroundColor|borderColor)$/.test(prop)) return 'color';
  if (/^(padding|margin|gap)(Top|Right|Bottom|Left)?$/.test(prop)) return 'spacing';
  if (prop === 'borderRadius') return 'radius';
  if (prop === 'fontSize') return 'font-size';
  if (prop === 'lineHeight') return 'line-height';
  if (prop === 'fontWeight') return 'font-weight';
}

export type PlaygroundItem = {
  doc: ComponentDoc;
  labels: Map<string, string | null>;
  tokens: Map<string, string>;
  text: string;
};

export function sampleStyles(
  doc: ComponentDoc,
  graph: NonNullable<TokenDashboard['audit']>['graph'],
  selected: ReturnType<typeof playground>['selected'],
  tokens: PlaygroundItem['tokens'],
  dark: boolean,
) {
  const style: Record<string, string | number> = {};
  const mode: 'dark' | 'light' = dark ? 'dark' : 'light';
  const properties = new Set<string>();
  let classes = '';
  const fields = [...doc.fields];
  for (const property of [
    'color',
    'backgroundColor',
    'padding',
    'borderRadius',
    'fontSize',
    'lineHeight',
    'fontWeight',
  ]) {
    if (
      !fields.some((f) => f.property === property) &&
      graph.some((row) => row.category === category(property))
    )
      fields.push({ property, values: [] });
  }
  for (const field of fields) {
    const prop = field.property;
    const raw = field.values.find((v) => !field.prop || v.label === selected(field.prop))?.value;
    if (prop === 'className') {
      classes = String(raw ?? '');
      continue;
    }
    if (!category(prop)) continue;
    properties.add(prop);
    const ref =
      typeof raw === 'string' ? /^var\(\s*(--[\w-]+)\s*(?:,[^()]*)?\)$/.exec(raw)?.[1] : undefined;
    const name = tokens.get(prop) || ref;
    const value = name ? graph.find((row) => row.name === name)?.[mode]?.value : raw;
    // Only literal colors and dimensions reach the editor. No project classes, URLs or arbitrary CSS.
    if (typeof value === 'number' && Number.isFinite(value)) style[prop] = value;
    if (
      typeof value === 'string' &&
      (/^(?:#[a-f\d]{3,8}|[a-z]+|(?:rgb|rgba|hsl|hsla|oklch)\([\d.% ,/+-]+\))$/i.test(value) ||
        (value.trim().split(/\s+/).length <= 4 &&
          value
            .trim()
            .split(/\s+/)
            .every((v) => /^\d+(?:\.\d+)?(?:px|rem|em|%)?$/.test(v))))
    )
      style[prop] = value;
  }

  return { style, properties, classes, mode };
}
