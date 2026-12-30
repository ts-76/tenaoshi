import * as t from '@babel/types';
import type { ComponentCatalog, ComponentDoc, ComponentUse } from './components.js';

type Site = ComponentUse;
export type ComponentApiIssue = Site & {
  kind: 'unknown-prop' | 'invalid-variant' | 'missing-prop' | 'prop-name' | 'variant-name';
  prop: string;
  value?: string;
  expected?: string[];
};
export type ComponentApi = {
  /** The prop declaration is complete even if a dynamic JSX use limits diagnostics. */
  closed?: boolean;
  props: {
    name: string;
    required: boolean;
    primitive?: 'string' | 'number' | 'boolean';
    values: string[];
    uses: number;
  }[];
  /** Indexes into the declared string choices in prop order. No arbitrary usage values. */
  variantUses?: { site: Site; choices: number[] }[];
  diagnostics: ComponentApiIssue[];
  limited: boolean;
};

export function componentApiReport(catalog: ComponentCatalog) {
  const reports = catalog.components.flatMap((d) => (d.api ? [d.api] : []));
  return {
    components: reports.length,
    diagnostics: reports.reduce((total, api) => total + api.diagnostics.length, 0),
    limited: catalog.limited || catalog.skipped > 0 || reports.some((api) => api.limited),
  };
}

// Only closed, local object types support negative claims about missing or unknown props.
export function apiDeclarations(program: t.Program) {
  const types = new Map<string, t.TSType | undefined>();
  for (const stmt of program.body) {
    const node = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
    if (!t.isTSTypeAliasDeclaration(node) && !t.isTSInterfaceDeclaration(node)) continue;
    const name = node.id.name;
    types.set(
      name,
      types.has(name) || node.typeParameters
        ? undefined
        : t.isTSInterfaceDeclaration(node)
          ? node.extends?.length
            ? undefined
            : t.tsTypeLiteral(node.body.body)
          : node.typeAnnotation,
    );
  }
  function resolve(type?: t.TSType) {
    if (t.isTSTypeReference(type) && t.isIdentifier(type.typeName))
      return types.get(type.typeName.name);
    return type;
  }
  return (param: t.Node | undefined, doc: ComponentDoc) => {
    if (!t.isObjectPattern(param) && !t.isIdentifier(param)) return;
    const type = t.isTSTypeAnnotation(param.typeAnnotation)
      ? resolve(param.typeAnnotation.typeAnnotation)
      : undefined;
    const members = t.isTSTypeLiteral(type) ? type.members : undefined;
    const props: ComponentApi['props'] = [];
    let closed = !!members;
    for (const item of members ?? []) {
      if (
        !t.isTSPropertySignature(item) ||
        item.computed ||
        (!t.isIdentifier(item.key) && !t.isStringLiteral(item.key))
      ) {
        closed = false;
        continue;
      }
      const name = t.isIdentifier(item.key) ? item.key.name : item.key.value;
      if (props.length >= 64 || name.length > 128) {
        closed = false;
        break;
      }
      const annotation = resolve(item.typeAnnotation?.typeAnnotation);
      const nodes = t.isTSUnionType(annotation) ? annotation.types : [annotation];
      const values =
        nodes.length <= 64
          ? nodes.flatMap((n) =>
              t.isTSLiteralType(n) && t.isStringLiteral(n.literal) && n.literal.value.length <= 128
                ? [n.literal.value]
                : [],
            )
          : [];
      const primitive = t.isTSBooleanKeyword(annotation)
        ? ('boolean' as const)
        : t.isTSStringKeyword(annotation)
          ? ('string' as const)
          : t.isTSNumberKeyword(annotation)
            ? ('number' as const)
            : undefined;
      props.push({
        ...(primitive && { primitive }),
        name,
        required: !item.optional,
        values: values.length === nodes.length ? values : [],
        uses: 0,
      });
    }
    if (!members && t.isObjectPattern(param)) {
      for (const item of param.properties) {
        if (props.length >= 64) break;
        if (
          !t.isObjectProperty(item) ||
          item.computed ||
          !t.isIdentifier(item.key) ||
          item.key.name.length > 128
        )
          continue;
        const name = item.key.name;
        const axes = doc.fields.filter((field) => field.prop === name);
        const values = [...new Set(axes.flatMap((field) => field.values.map((v) => v.label)))];
        props.push({ name, required: false, values: values.length <= 64 ? values : [], uses: 0 });
      }
    }
    if (!props.length && !closed && !param.typeAnnotation) return;
    doc.api = { props, closed, limited: !closed, diagnostics: [] };
    return closed;
  };
}

type Attribute = Site & { name: string; value?: string };
export function apiUsage(node: t.JSXOpeningElement, parent: t.Node, site: Site) {
  const attrs = new Map<string, Attribute>();
  let spread = false;
  for (const attr of node.attributes) {
    if (
      !t.isJSXAttribute(attr) ||
      !t.isJSXIdentifier(attr.name) ||
      attrs.size >= 64 ||
      attr.name.name.length > 128
    ) {
      spread = true;
      continue;
    }
    const expr = t.isJSXExpressionContainer(attr.value) ? attr.value.expression : attr.value;
    const value = t.isStringLiteral(expr) && expr.value.length <= 128 ? expr.value : undefined;
    attrs.set(attr.name.name, {
      name: attr.name.name,
      file: site.file,
      line: attr.loc!.start.line,
      column: attr.loc!.start.column + 1,
      value,
    });
  }
  if (
    t.isJSXElement(parent) &&
    parent.children.some((c) =>
      !t.isJSXText(c)
        ? !(t.isJSXExpressionContainer(c) && t.isJSXEmptyExpression(c.expression))
        : !!c.value.trim() || !c.value.includes('\n'),
    )
  )
    attrs.set('children', { ...site, name: 'children' });
  return { attrs, spread };
}

function spelling(name: string, choices: string[]) {
  const normalize = (s: string) => s.replace(/[-_]/g, '').toLowerCase();
  const matches = choices.filter((s) => normalize(s) === normalize(name));
  return matches.length === 1 ? matches : undefined;
}

export function checkApi(
  api: ComponentApi,
  closed: boolean,
  site: Site,
  usage?: ReturnType<typeof apiUsage>,
) {
  if (!usage) {
    api.limited = true;
    return;
  }
  const { attrs, spread } = usage;
  api.limited ||= spread;
  if (!spread) {
    const variants = api.props.filter((p) => p.values.length);
    if (variants.length) {
      const choices = variants.map((p) => {
        const attr = attrs.get(p.name);
        if (!attr) return p.required ? -1 : -2;
        return attr.value === undefined ? -1 : p.values.indexOf(attr.value);
      });
      if (!choices.includes(-1)) (api.variantUses ??= []).push({ site, choices });
    }
  }
  const issue = (item: ComponentApiIssue) => {
    if (site.binding !== undefined) item.binding = site.binding;
    if (api.diagnostics.length < 50) api.diagnostics.push(item);
    else api.limited = true;
  };
  const names = api.props.map((p) => p.name);
  const misspelled = new Set<string>();
  for (const { name, file, line, column, value } of attrs.values()) {
    const prop = api.props.find((p) => p.name === name);
    const at = { file, line, column, prop: name };
    if (!prop) {
      if (!closed || name === 'key' || name === 'ref' || /^(data|aria)-/.test(name)) continue;
      const expected = spelling(name, names);
      if (expected) misspelled.add(expected[0]);
      issue(expected ? { ...at, kind: 'prop-name', expected } : { ...at, kind: 'unknown-prop' });
      continue;
    }
    prop.uses++;
    if (!prop.values.length || spread) continue;
    if (value === undefined) {
      api.limited = true;
      continue;
    }
    if (!prop.values.includes(value)) {
      const expected = spelling(value, prop.values);
      issue({
        ...at,
        kind: expected ? 'variant-name' : 'invalid-variant',
        value,
        expected: expected ?? prop.values,
      });
    }
  }
  if (closed && !spread)
    for (const prop of api.props)
      if (prop.required && !attrs.has(prop.name) && !misspelled.has(prop.name))
        issue({ ...site, kind: 'missing-prop', prop: prop.name });
}
