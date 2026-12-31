import { categoryOf, values } from './values.js';
import {
  componentSnapshot,
  publicBindings,
  type ComponentSnapshot,
} from './component-compatibility.js';
import { css, expand, type TokenFile } from './export.js';
import type { TokenPlan, DraftToken } from './organize.js';
import type { ComponentCatalog, ComponentDoc } from './components.js';

type Row = ReturnType<typeof expand>[number];
function escape(value: string | number) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
function tokenId(name: string) {
  return 'token-' + escape(name.slice(2));
}

function sample(row: Row, mode: 'light' | 'dark') {
  const cell = row[mode];
  if (!cell)
    return (
      '<div class="' +
      mode +
      '"><small>' +
      (mode === 'light' ? 'Light' : 'Dark') +
      '</small>—</div>'
    );
  const value = escape(cell.value);
  let preview = '';
  // expand validates scalar values. Only allow known CSS property names here.
  if (!/^(--|\$)/.test(value)) {
    switch (row.category) {
      case 'color':
        preview = '<i style="background-color:' + value + '"></i>';
        break;
      case 'spacing':
        preview = '<i class="space" style="width:' + value + '"></i>';
        break;
      case 'radius':
        preview = '<i style="border-radius:' + value + '"></i>';
        break;
      case 'font-size':
      case 'font-weight':
      case 'line-height':
        preview =
          '<span style="' +
          row.category +
          ':' +
          value +
          '">Aa 123' +
          (row.category === 'line-height' ? '<br>Aa 123' : '') +
          '</span>';
    }
  }
  return (
    '<div class="' +
    mode +
    '"><small>' +
    (mode === 'light' ? 'Light' : 'Dark') +
    '</small><div class="sample">' +
    preview +
    '</div><code>' +
    value +
    '</code>' +
    (cell.ref
      ? '<small><a href="#' + tokenId(cell.ref) + '">← ' + escape(cell.ref) + '</a></small>'
      : '') +
    '</div>'
  );
}
function tokenCard(row: Row) {
  return (
    '<article tabindex="-1" id="' +
    tokenId(row.name) +
    '" data-category="' +
    escape(row.category) +
    '"><small>' +
    escape(row.category) +
    ' · ' +
    escape(row.level) +
    '</small><h3><code>' +
    escape(row.name) +
    '</code></h3><div class="pair">' +
    sample(row, 'light') +
    sample(row, 'dark') +
    '</div><footer><code>var(' +
    escape(row.name) +
    ')</code></footer></article>'
  );
}
function location(site: Pick<ComponentDoc, 'file' | 'line' | 'column'>) {
  return escape(site.file) + ':' + escape(site.line) + ':' + escape(site.column);
}
function apiReference(api: ComponentDoc['api']) {
  if (!api) return '';
  const rows = api.props.map(({ name, required, values, uses, primitive }) => {
    const status = required ? 'Required' : api.limited ? 'Unconfirmed' : 'Optional';
    const type = values.length
      ? values.map((value) => '<code>' + escape(JSON.stringify(value)) + '</code>').join(' | ')
      : escape(primitive ?? '—');
    return `<tr><th scope="row"><code>${escape(name)}</code></th><td>${status}</td><td>${type}</td><td>${escape(uses)}</td></tr>`;
  });
  const issues = api.diagnostics.map(({ kind, prop, value, expected, ...site }) => {
    const label = {
      'unknown-prop': 'Unknown prop',
      'invalid-variant': 'Unexpected variant',
      'missing-prop': 'Missing prop',
      'prop-name': 'Check prop spelling',
      'variant-name': 'Check variant spelling',
    }[kind];
    const actual = value === undefined ? '' : '=' + escape(JSON.stringify(value));
    const suggestion = expected?.length === 1 ? ' → <code>' + escape(expected[0]) + '</code>' : '';
    return `<li>${escape(label)} · <code>${escape(prop)}${actual}</code>${suggestion}<small>${location(site)}</small></li>`;
  });
  return (
    (api.limited ? '<p>Partial API. Some props or usage details could not be verified.</p>' : '') +
    (rows.length
      ? `<table><caption>Props</caption><thead><tr><th>Prop</th><th>Presence</th><th>Type or choices</th><th>Uses</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
      : '') +
    (issues.length
      ? `<details><summary>API diagnostics · ${issues.length}</summary><ul>${issues.join('')}</ul></details>`
      : '')
  );
}

function componentKey({ file, name }: Pick<ComponentDoc, 'file' | 'name'>) {
  return JSON.stringify([file, name]);
}
function componentCard(
  doc: ComponentDoc,
  index: number,
  tokenNames: Set<string>,
  targets: Map<string, number | null>,
) {
  const dependencies = doc.dependencies?.map((dependency) => {
    const target = targets.get(componentKey(dependency));
    const name = escape(dependency.name);
    const link = target == null ? name : `<a href="#component-${target}">${name}</a>`;
    return `<li>${link} · ${escape(dependency.uses)}<small>${escape(dependency.file)}</small></li>`;
  });
  const groups = new Map<string | undefined, ComponentDoc['fields']>();
  for (const field of doc.fields) {
    const group = groups.get(field.prop) ?? [];
    group.push(field);
    groups.set(field.prop, group);
  }
  const fields = Array.from(groups, ([prop, group]) => {
    const options = [
      ...new Set(group.flatMap((field) => field.values.map((value) => value.label))),
    ];
    const control = prop
      ? '<label>' +
        escape(prop) +
        '<select aria-label="' +
        escape(prop) +
        '"><option>All variants</option>' +
        options.map((option) => '<option>' + escape(option) + '</option>').join('') +
        '</select></label>'
      : '';
    const items = group
      .map(
        (field) =>
          '<dt>' +
          escape(field.property) +
          '</dt><dd>' +
          field.values
            .map(({ label, value }) => {
              const text = (label ? escape(label) + ' = ' : '') + escape(value);
              const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(String(value))?.[1];
              const code =
                ref && tokenNames.has(ref)
                  ? '<a href="#' + tokenId(ref) + '">' + text + '</a>'
                  : text;
              return '<code data-option="' + (options.indexOf(label) + 1) + '">' + code + '</code>';
            })
            .join('') +
          '</dd>',
      )
      .join('');
    return '<div class="axis">' + control + '<dl>' + items + '</dl></div>';
  }).join('');
  return (
    '<article tabindex="-1" id="component-' +
    index +
    '"><small>' +
    location(doc) +
    '</small><h3><a href="#component-' +
    index +
    '">' +
    escape(doc.name) +
    '</a></h3><code>' +
    escape(doc.signature) +
    '</code>' +
    apiReference(doc.api) +
    (fields ? '<h4>Variants and styles</h4>' + fields : '') +
    (doc.example ? '<h4>Example</h4><pre><code>' + escape(doc.example) + '</code></pre>' : '') +
    (dependencies?.length ? '<h4>Dependencies</h4><ul>' + dependencies.join('') + '</ul>' : '') +
    (doc.duplicates.length
      ? '<p>Similar components · ' + doc.duplicates.map(escape).join(', ') + '</p>'
      : '') +
    (doc.uses.length
      ? '<details><summary>Usage · ' +
        doc.uses.length +
        '</summary><ul>' +
        doc.uses.map((site) => '<li>' + location(site) + '</li>').join('') +
        '</ul></details>'
      : '<small>No usage detected</small>') +
    '</article>'
  );
}

// Only this static handler runs. No project data is interpolated into the script.
const search = `const search = document.querySelector('input');
const mode = document.getElementById('mode');
const category = document.getElementById('category');
const cards = Array.from(document.querySelectorAll('article'), el => [el, el.textContent.toLowerCase()]);
function filter() {
  const query = search.value.trim().toLowerCase();
  let matches = 0;
  for (const [card, text] of cards) {
    card.hidden = !text.includes(query) || (category.value !== 'all' && card.dataset.category !== category.value);
    if (!card.hidden) matches++;
  }
  const filtered = query || category.value !== 'all';
  for (const section of document.querySelectorAll('section')) {
    section.hidden = filtered && !section.querySelector('article:not([hidden])');
  }
  document.getElementById('results').textContent = filtered ? matches + ' results' : '';
}
function reveal() {
  search.value = '';
  category.value = 'all';
  filter();
}
search.addEventListener('input', filter);
category.addEventListener('change', filter);
mode.addEventListener('change', () => { document.body.dataset.mode = mode.value; });
document.addEventListener('change', event => {
  const select = event.target;
  const preview = select.closest('.variant-preview');
  if (preview) {
    for (const sample of preview.querySelectorAll('[data-sample]')) {
      const theme = sample.dataset.sample;
      const styles = Array.from(preview.querySelectorAll('select'), axis => axis.selectedOptions[0].dataset[theme]);
      sample.style.cssText = [preview.dataset[theme], ...styles].join(';');
    }
    return;
  }
  const axis = select.closest('.axis');
  if (!axis) return;
  for (const item of axis.querySelectorAll('[data-option]')) {
    item.hidden = select.selectedIndex > 0 && Number(item.dataset.option) !== select.selectedIndex;
  }
  for (const group of axis.querySelectorAll('dd')) {
    group.previousElementSibling.hidden = group.hidden = !group.querySelector('code:not([hidden])');
  }
});
document.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (link && document.getElementById(link.hash.slice(1))?.closest('[hidden]')) reveal();
});`;
const digest = 'T14F45eJNtR640F3rBsavaTxO6fn1T7B3Ra6fgxHU9s=';

export function designSystemSite(
  plan: TokenPlan,
  tokens: DraftToken[],
  catalog: ComponentCatalog,
  options: { brand?: string } = {},
): TokenFile {
  const rows = expand(plan, tokens);
  const names = new Set(rows.map((row) => row.name));
  const targets = new Map<string, number | null>();
  catalog.components.forEach((doc, index) => {
    const key = componentKey(doc);
    targets.set(key, targets.has(key) ? null : index);
  });
  const partial = plan.limited || plan.skipped || catalog.limited || catalog.skipped;
  const cards = catalog.components.map((doc, index) => componentCard(doc, index, names, targets));
  return { name: 'design-system.html', content: renderSite(rows, cards, options.brand, !!partial) };
}

type PublicEntry = ComponentSnapshot['components'][number];
type Styles = { light: string[]; dark: string[] };
const emptyStyles = (): Styles => ({ light: [], dark: [] });

// Reconstruct only recognized CSS scalars on an inert sample, never project markup or classes.
function variantPreview(
  doc: ComponentDoc,
  props: PublicEntry['props'],
  label: string,
  tokens: Map<string, Row>,
) {
  if (!props || !/^[a-z]+$/.test(doc.tag)) return '';
  const base = emptyStyles();
  const axes = new Map<string, Map<string, Styles>>();
  for (const { property, prop, values: choices } of doc.fields) {
    const key = property.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
    const category = categoryOf(key);
    if (!category) continue;
    const declared = prop ? props.find((p) => p.name === prop)?.values : undefined;
    if (
      prop &&
      (!declared?.length ||
        choices.length !== declared.length ||
        !declared.every((name) => choices.some((c) => c.label === name)))
    )
      continue;
    const options = new Map<string, Styles>();
    for (const choice of choices) {
      const raw = choice.value;
      const text =
        typeof raw === 'number' && raw && category !== 'line-height' && category !== 'font-weight'
          ? raw + 'px'
          : String(raw);
      const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(text);
      const styles = emptyStyles();
      for (const theme of ['light', 'dark'] as const) {
        const value = ref ? tokens.get(ref[1])?.[theme]?.value : text;
        if (!value) continue;
        const parsed = values(category, value);
        if (!parsed.length) continue;
        styles[theme].push(key + ':' + (category === 'color' ? parsed[0] : value.trim()));
      }
      if (styles.light.length && styles.dark.length) options.set(choice.label, styles);
    }
    if (options.size !== choices.length) continue;
    const axis = prop ? (axes.get(prop) ?? new Map<string, Styles>()) : null;
    for (const [name, styles] of options) {
      const result = axis ? (axis.get(name) ?? emptyStyles()) : base;
      result.light.push(...styles.light);
      result.dark.push(...styles.dark);
      axis?.set(name, result);
    }
    if (axis && prop) axes.set(prop, axis);
  }
  if (!axes.size) return '';
  const data = (styles: Styles) =>
    `data-light="${escape(styles.light.join(';'))}" data-dark="${escape(styles.dark.join(';'))}"`;
  const controls = [...axes]
    .map(([name, axis]) => {
      const options = [...axis]
        .map(([value, styles]) => `<option ${data(styles)}>${escape(value)}</option>`)
        .join('');
      return `<label>${escape(name)}<select aria-label="${label} · ${escape(name)}">${options}</select></label>`;
    })
    .join('');
  const samples = (['light', 'dark'] as const)
    .map((theme) => {
      const style = [
        ...base[theme],
        ...[...axes.values()].flatMap((axis) => [...axis.values()][0][theme]),
      ].join(';');
      return `<div class="${theme}"><small>${theme === 'light' ? 'Light' : 'Dark'}</small><div class="sample"><span data-sample="${theme}" style="${escape(style)}">${label}</span></div></div>`;
    })
    .join('');
  return `<div class="variant-preview" ${data(base)}><h4>Style preview</h4>${controls}<div class="pair">${samples}</div></div>`;
}

// Render only the public contract. Do not pass source records to the shared page.
function publicCard(
  { component, props }: PublicEntry,
  index: number,
  doc: ComponentDoc,
  tokens: Map<string, Row>,
) {
  const label = component === 'default' ? 'Default export' : escape(component);
  const heading = `<h3><a href="#component-${index}">${label}</a></h3>`;
  const fields = props
    ?.map(({ name, required, type, values }) => {
      const choices = values.length
        ? values.map((value) => '<code>' + escape(JSON.stringify(value)) + '</code>').join(' | ')
        : escape(type);
      return `<dt><code>${escape(name)}</code> · ${required ? 'Required' : 'Optional'}</dt><dd>${choices}</dd>`;
    })
    .join('');
  const details = fields
    ? '<h4>Props</h4><dl>' + fields + '</dl>'
    : props
      ? '<p>No declared props.</p>'
      : '<p>Prop declarations unavailable.</p>';
  return `<article tabindex="-1" id="component-${index}">${heading}${variantPreview(doc, props, label, tokens)}${details}</article>`;
}

export function publicDesignSystemSite(
  plan: TokenPlan,
  tokens: DraftToken[],
  catalog: ComponentCatalog,
  options: { brand?: string } = {},
): TokenFile[] {
  if (plan.limited || plan.skipped || catalog.limited || catalog.skipped)
    throw Error('Public documentation requires a complete scan.');
  const rows = expand(plan, tokens);
  const definitions = new Map(rows.map((row) => [row.name, row]));
  const exported = new Map(
    catalog.components.flatMap((doc) =>
      publicBindings(doc).map((name) => [JSON.stringify([doc.file, name]), doc] as const),
    ),
  );
  const cards = componentSnapshot(catalog)
    .components.sort((a, b) => a.component.localeCompare(b.component))
    .map((entry, index) =>
      publicCard(
        entry,
        index,
        exported.get(JSON.stringify([entry.file, entry.component]))!,
        definitions,
      ),
    );
  const instructions = `<details><summary>Using these tokens</summary>
<p>Download <a href="./tokens.css" download>tokens.css</a> and load it in your page. Set <code>data-theme="dark"</code> on a container to switch themes.</p>
<pre><code>&lt;link rel="stylesheet" href="./tokens.css"&gt;</code></pre>
<p>Use the <code>var(…)</code> expression from a token card in your CSS. The component reference lists public declarations only. Component implementations are distributed separately.</p></details>`;
  return [
    { name: 'index.html', content: renderSite(rows, cards, options.brand, false, instructions) },
    { name: 'tokens.css', content: css(rows, false) + '\n' },
  ];
}

function renderSite(
  rows: Row[],
  cards: string[],
  brand: string | undefined,
  partial: boolean,
  instructions = '',
) {
  const categories = [...new Set(rows.map((row) => row.category))].sort();
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${digest}'; base-uri 'none'; form-action 'none'">
<title>Design system${brand ? ' · ' + escape(brand) : ''}</title>
<style>
*{box-sizing:border-box}
body{margin:auto;max-width:1200px;padding:4vw;color:#192839;background:#f5f7fa;font:16px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}
h1{font-size:clamp(2rem,6vw,4rem);letter-spacing:-.05em;margin:0 0 .3em}
nav,header,header label,.axis label{display:flex;align-items:center;flex-wrap:wrap;gap:1rem}
a,summary{color:#075798;font-weight:600;text-underline-offset:4px;cursor:pointer}
input,select{font:inherit;max-width:100%;width:26rem;padding:.7rem 1rem;border:1px solid #8295ac;border-radius:8px}
main{margin-top:2rem}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:1rem}
#components .grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,450px),1fr))}
article{min-width:0;padding:1rem;background:white;border:1px solid #d6dee7;border-radius:12px;break-inside:avoid}
h3,h4,dl{margin:.4rem 0 .8rem}small{display:block;opacity:.8}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border:1px solid #d6dee7;border-radius:8px;overflow:hidden}
.pair>div{padding:12px}.dark,pre{background:#192839;color:white}
.sample{height:64px;overflow:hidden;display:grid;align-items:center;grid-template-columns:minmax(0,1fr)}
i{display:block;height:40px;max-width:100%;background:#6d98df;box-shadow:inset 0 0 0 1px #8887}
.space{height:12px}pre{white-space:pre-wrap;padding:1rem;border-radius:6px}
dt{font-weight:600}dd{margin:0 0 .5rem}details{margin-top:1rem}
[hidden],body[data-mode="light"] .dark,body[data-mode="dark"] .light{display:none}
body:is([data-mode="light"],[data-mode="dark"]) .pair{grid-template-columns:minmax(0,1fr)}
a{color:#075798}.dark a{color:#a9ddff}
select{width:auto;background:white;color:inherit;min-width:0}
header label,.axis label{gap:.5rem;font-weight:600;min-width:0}
header{padding:1rem 0;border-block:1px solid #ccd6e3}
nav{margin-bottom:1.5rem}
article:target,:focus-visible{outline:3px solid #2878cf;outline-offset:3px}
article,section{scroll-margin:1rem}
footer{margin-top:1rem;color:#425876;user-select:all}
pre,code{font-size:.92rem}
table{width:100%;border-collapse:collapse;table-layout:fixed;text-align:left;font-size:.9rem;margin-block:1rem}
caption{text-align:left;font-size:1rem;font-weight:700;margin-bottom:.4rem}
th,td{padding:.45rem .25rem;border-bottom:1px solid #d6dee7;vertical-align:top}
thead th{background:#eef4fa}thead th:last-child{width:14%}
td:last-child,th:last-child{text-align:right}
.variant-preview{margin-bottom:1rem}
.variant-preview label{display:inline-flex;max-width:100%;gap:.6rem;align-items:center;margin:0 .5rem .7rem 0}
.variant-preview .sample{justify-items:center;height:auto;min-height:72px;max-height:180px;overflow:auto}
.axis{border-top:1px solid #d6dee7;padding-top:.8rem}
.axis dd{display:flex;flex-wrap:wrap;gap:.4rem}
.axis code{padding:.2rem .45rem;border-radius:4px;background:#eef4fa}
@media(max-width:540px){header>*{width:100%}header select{flex:1}.pair>div{padding:8px}}
@media print{header,nav{display:none}}
</style></head><body id="top">
${brand ? '<strong>Brand · ' + escape(brand) + '</strong>' : ''}
<h1>Design system</h1>
<nav aria-label="Sections"><a href="#tokens">Tokens · ${rows.length}</a><a href="#components">Components · ${cards.length}</a></nav>${instructions}
<header><input type="search" aria-label="Search tokens and components" placeholder="Search tokens and components">
<label>Token category<select id="category"><option value="all">All categories</option>${categories.map((c) => '<option>' + escape(c) + '</option>').join('')}</select></label>
<label>Preview mode<select id="mode"><option value="both">Side by side</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
<output id="results" aria-live="polite"></output></header>
${partial ? '<p>Partial scan. Some project sources or values may be missing.</p>' : ''}
<main><section id="tokens"><h2>Tokens</h2><div class="grid">${rows.map(tokenCard).join('\n')}</div></section>
<section id="components"><h2>Components</h2><div class="grid">${cards.join('\n') || '<p>No components detected.</p>'}</div></section></main><a href="#top">Back to top</a>
<script>${search}</script></body></html>
`;
}
