import type { templateDoc } from './templates.js';
import * as t from '@babel/types';
import type { ComponentCatalog, ComponentDoc } from './components.js';

type Site = ComponentDoc['uses'][number];
export type ComponentAdoption = {
  uses: number;
  candidates: Site[];
  limited: boolean;
  percent: number | null;
};
const eligible = (file: string) =>
  /\.(?:[jt]sx|vue|svelte)$/i.test(file) &&
  !/(?:^|\/)(?:__tests__|tests?|__mocks__|fixtures|stories|e2e)\/|\.(?:test|spec|stories|story|cy)\.(?:[jt]sx|vue|svelte)$/i.test(
    file,
  );
const framework = (file: string) =>
  /\.vue$/i.test(file) ? 'vue' : /\.svelte$/i.test(file) ? 'svelte' : 'jsx';
const share = (uses: number, candidates: number, limited: boolean) =>
  limited || (!uses && !candidates) ? null : Math.round((100 * uses) / (uses + candidates));

export function componentAdoption(catalog: ComponentCatalog) {
  let uses = 0,
    candidates = 0,
    components = 0,
    templates = false,
    limited = catalog.limited || catalog.skipped > 0;
  for (const doc of catalog.components) {
    if (!doc.adoption) continue;
    if (framework(doc.file) !== 'jsx' && (doc.adoption.uses || doc.adoption.candidates.length))
      templates = true;
    uses += doc.adoption.uses;
    candidates += doc.adoption.candidates.length;
    limited ||= doc.adoption.limited;
    components++;
  }
  return {
    uses,
    candidates,
    components,
    limited,
    ...(templates ? { templates: true as const } : {}),
    percent: share(uses, candidates, limited),
  };
}

// Keep the full style shape. A partial sample from dynamic JSX is not comparable.
function style(node: t.JSXOpeningElement, doc?: ComponentDoc) {
  const values = new Map<string, string | number>();
  function add(key: string, value: t.Node) {
    if (values.has(key) || values.size >= 32) return false;
    const field = doc?.fields.find((f) => f.property === key);
    if (doc && !field) return false;
    if (field?.prop) values.set(key, '');
    else if (
      (t.isStringLiteral(value) && value.value.trim() && value.value.length <= 256) ||
      t.isNumericLiteral(value)
    )
      values.set(key, value.value);
    else return false;
    return true;
  }
  let styled = false;
  for (const attr of node.attributes) {
    if (t.isJSXSpreadAttribute(attr)) {
      if (doc?.forwardsChildren && t.isIdentifier(attr.argument, { name: 'props' })) continue;
      return;
    }
    if (!t.isJSXIdentifier(attr.name)) continue;
    const key = attr.name.name;
    if (key !== 'className' && key !== 'style') continue;
    const value = t.isJSXExpressionContainer(attr.value) ? attr.value.expression : attr.value;
    if (!value) return;
    if (key === 'className') {
      if (!add(key, value)) return;
    } else {
      if (styled || !t.isObjectExpression(value)) return;
      styled = true;
      for (const item of value.properties)
        if (
          !t.isObjectProperty(item) ||
          item.computed ||
          !t.isIdentifier(item.key) ||
          item.key.name === 'className' ||
          !add(item.key.name, item.value)
        )
          return;
    }
  }
  if (values.size && (!doc || values.size === doc.fields.length)) return values;
}

function matches(doc: ComponentDoc, values: Map<string, string | number>) {
  const axes = new Map<string, Set<string>>();
  for (const field of doc.fields) {
    const value = values.get(field.property);
    if (!field.prop) {
      if (field.values[0].value !== value) return false;
      continue;
    }
    const previous = axes.get(field.prop);
    const labels = new Set(
      field.values
        .filter((v) => v.value === value && (!previous || previous.has(v.label)))
        .map((v) => v.label),
    );
    if (!labels.size) return false;
    axes.set(field.prop, labels);
  }
  return true;
}

export function adoptionScanner() {
  const groups = new Map<string, ComponentDoc[]>();
  const entries: { site: Site; key: string; values: Map<string, string | number> | undefined }[] =
    [];
  let capped = false;
  function visit(node: t.JSXOpeningElement, site: Site, doc?: ComponentDoc) {
    if (!eligible(site.file) || !t.isJSXIdentifier(node.name) || !/^[a-z]/.test(node.name.name))
      return;
    const values = style(node, doc);
    if (!values) return;
    register(
      JSON.stringify(['jsx', node.name.name, ...[...values.keys()].sort()]),
      site,
      values,
      doc,
    );
  }
  function visitTemplate(
    file: string,
    { doc, uses, elements, roots }: ReturnType<typeof templateDoc>,
  ) {
    if (!eligible(file)) return;
    const imported = new Set(uses.map(({ site }) => site.line + ':' + site.column));
    for (const { tag, attrs, line, column, root, duplicateStyle } of elements) {
      if (
        !/^[a-z][a-z0-9]*$/.test(tag) ||
        tag === 'component' ||
        duplicateStyle ||
        imported.has(line + ':' + column)
      )
        continue;
      const cls = attrs.class?.trim(),
        style = attrs.style?.trim();
      if (!cls && !style) continue;
      if (
        (cls?.length ?? 0) > 256 ||
        (style?.length ?? 0) > 1024 ||
        /[{}&]/.test((cls ?? '') + (style ?? ''))
      )
        continue;
      if (
        Object.keys(attrs).some(
          (name) =>
            /[{}]/.test(name) ||
            /^(?:v-bind(?:$|[.:])|:|class:|style:|v-pre$|v-html$|v-is$|is$)/.test(name),
        )
      )
        continue;
      // A single native root defines the SFC. Fragments have no single style contract.
      const definition = root && roots === 1;
      register(
        JSON.stringify([framework(file), tag, cls, style]),
        { file, line, column },
        undefined,
        definition ? doc : undefined,
      );
    }
  }
  function register(
    key: string,
    site: Site,
    values: Map<string, string | number> | undefined,
    doc?: ComponentDoc,
  ) {
    if (doc) {
      const list = groups.get(key) ?? [];
      list.push(doc);
      groups.set(key, list);
    } else if (entries.length < 5000) entries.push({ site, key, values });
    else capped = true;
  }
  function finish(partial: boolean) {
    const candidates = new Map<ComponentDoc, Site[]>();
    let budget = 500000;
    scan: for (const { site, key, values } of entries) {
      let found: ComponentDoc | undefined;
      for (const doc of groups.get(key) ?? []) {
        budget--;
        for (const f of doc.fields) budget -= f.values.length;
        if (budget < 0) {
          capped = true;
          break scan;
        }
        if (values && !matches(doc, values)) continue;
        if (found) continue scan;
        found = doc;
      }
      if (!found) continue;
      const list = candidates.get(found) ?? [];
      if (list.length >= 100) {
        capped = true;
        continue;
      }
      list.push(site);
      candidates.set(found, list);
    }
    const limited = partial || capped;
    for (const group of groups.values())
      for (const doc of group) {
        const uses = doc.uses.filter(
          (site) => eligible(site.file) && framework(site.file) === framework(doc.file),
        ).length;
        const sites = candidates.get(doc) ?? [];
        doc.adoption = {
          uses,
          candidates: sites,
          limited,
          percent: share(uses, sites.length, limited),
        };
      }
  }
  return { visit, visitTemplate, finish };
}
