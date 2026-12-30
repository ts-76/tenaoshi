import type { ComponentDoc } from '@tenaoshi/token-discovery';
import { category, playground, sampleStyles, type PlaygroundItem } from './playground.js';

type Graph = Parameters<typeof sampleStyles>[1];
type State = { items: PlaygroundItem[]; active: number; dark: boolean; stacked: boolean };
export const maxCompositionBytes = 512 * 1024;

function invalid(): never {
  throw Error('Invalid or incompatible composition.');
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    record(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k))
  );
}

export function restoreComposition(content: string, docs: ComponentDoc[], graph: Graph): State {
  if (new TextEncoder().encode(content).length > maxCompositionBytes) invalid();
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    invalid();
  }
  if (
    !exact(data, ['kind', 'version', 'active', 'dark', 'stacked', 'items']) ||
    data.kind !== 'tenaoshi-composition' ||
    data.version !== 1 ||
    typeof data.dark !== 'boolean' ||
    typeof data.stacked !== 'boolean' ||
    !Array.isArray(data.items) ||
    data.items.length > 12 ||
    typeof data.active !== 'number' ||
    !Number.isInteger(data.active) ||
    data.active < 0 ||
    data.active >= Math.max(data.items.length, 1)
  )
    invalid();
  const items = data.items.map((row: unknown) => {
    if (
      !exact(row, ['file', 'name', 'text', 'props', 'tokens']) ||
      typeof row.text !== 'string' ||
      row.text.length > 1024 ||
      !record(row.tokens)
    )
      invalid();
    const matches = docs.filter((doc) => doc.file === row.file && doc.name === row.name);
    if (matches.length !== 1) invalid();
    const doc = matches[0];
    const labels = new Map<string, string | null>();
    const controls = playground(doc, labels).controls;
    if (
      !exact(
        row.props,
        controls.map((c) => c.name),
      )
    )
      invalid();
    for (const { name, kind, choices, optional } of controls) {
      const value = row.props[name];
      if (value === null && optional) {
        labels.set(name, null);
        continue;
      }
      if (
        typeof value !== 'string' ||
        value.length > 256 ||
        (choices && !choices.includes(value)) ||
        (kind === 'boolean' && value !== 'true' && value !== 'false') ||
        (kind === 'number' && (!value.trim() || !Number.isFinite(Number(value))))
      )
        invalid();
      labels.set(name, value);
    }
    const tokens = new Map<string, string>();
    const { properties } = sampleStyles(
      doc,
      graph,
      playground(doc, labels).selected,
      tokens,
      false,
    );
    for (const [prop, token] of Object.entries(row.tokens)) {
      if (
        !properties.has(prop) ||
        typeof token !== 'string' ||
        !graph.some((entry) => entry.name === token && entry.category === category(prop))
      )
        invalid();
      tokens.set(prop, token);
    }
    return { doc, labels, tokens, text: row.text };
  });
  return { items, active: data.active, stacked: data.stacked, dark: data.dark };
}

export function compositionContent({ items, active, dark, stacked }: State) {
  return (
    JSON.stringify({
      kind: 'tenaoshi-composition',
      version: 1,
      active,
      dark,
      stacked,
      items: items.map(({ doc, labels, tokens, text }) => ({
        file: doc.file,
        name: doc.name,
        text,
        props: Object.fromEntries(
          playground(doc, labels).controls.map(({ name, value }) => [name, value]),
        ),
        tokens: Object.fromEntries([...tokens].filter(([, value]) => value)),
      })),
    }) + '\n'
  );
}

export function compositionFile(state: State, docs: ComponentDoc[], graph: Graph) {
  const content = compositionContent(state);
  restoreComposition(content, docs, graph);
  return { name: 'composition.json', content };
}

// Reproduce the resolved static preview, never project markup or class names.
export function compositionHtml({ items, dark, stacked }: State, graph: Graph) {
  const spans = items.map(({ doc, labels, tokens, text }) => {
    const { style } = sampleStyles(doc, graph, playground(doc, labels).selected, tokens, dark);
    const css = Object.entries(style)
      .map(([key, value]) => {
        const property = key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
        const unit =
          typeof value === 'number' && key !== 'lineHeight' && key !== 'fontWeight' ? 'px' : '';
        return property + ':' + value + unit;
      })
      .join(';');
    return (
      '<span style="' +
      css +
      '">' +
      text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') +
      '</span>'
    );
  });
  return {
    name: 'composition.html',
    content: [
      '<!doctype html><html lang="en"><head><meta charset="utf-8">',
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">',
      '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Composition</title>',
      '<style>body{display:flex;align-items:center;justify-content:safe center;gap:12px;margin:0;padding:12px;min-height:100vh;box-sizing:border-box;font:16px system-ui;flex-direction:' +
        (stacked ? 'column' : 'row') +
        ';' +
        (dark ? 'background:#181b22;color:#f4f4f4' : 'background:#f5f6f8;color:#172033') +
        '}span{display:inline-flex;flex-shrink:0;border:1px solid transparent}</style></head><body>',
      ...spans,
      '</body></html>',
      '',
    ].join('\n'),
  };
}
