import * as t from '@babel/types';
import { apiDeclarations, type apiUsage } from './component-api.js';
import type { ComponentDoc } from './components.js';

function macro(node: t.Node | undefined | null, name: string): node is t.CallExpression {
  return t.isCallExpression(node) && t.isIdentifier(node.callee, { name });
}

// Runtime prop validators and defaults are not type declarations.
function runtimeProps(node: t.Node | undefined) {
  const members: t.TSPropertySignature[] = [];
  if (t.isArrayExpression(node)) {
    for (const key of node.elements) {
      if (!t.isStringLiteral(key)) return;
      const prop = t.tsPropertySignature(key);
      prop.optional = true;
      members.push(prop);
    }
  } else if (t.isObjectExpression(node)) {
    for (const field of node.properties) {
      if (
        !t.isObjectProperty(field) ||
        field.computed ||
        (!t.isIdentifier(field.key) && !t.isStringLiteral(field.key))
      )
        return;
      let required = false;
      let ctor: t.Node | undefined = field.value;
      if (t.isObjectExpression(field.value)) {
        ctor = undefined;
        for (const option of field.value.properties) {
          if (
            !t.isObjectProperty(option) ||
            option.computed ||
            (!t.isIdentifier(option.key) && !t.isStringLiteral(option.key))
          )
            return;
          const name = t.isIdentifier(option.key) ? option.key.name : option.key.value;
          if (name === 'required') {
            if (!t.isBooleanLiteral(option.value)) return;
            required = option.value.value;
          }
          if (name === 'type') ctor = option.value;
        }
      } else if (!t.isIdentifier(ctor) && !t.isNullLiteral(ctor) && !t.isArrayExpression(ctor))
        return;
      const type = t.isIdentifier(ctor, { name: 'String' })
        ? t.tsStringKeyword()
        : t.isIdentifier(ctor, { name: 'Number' })
          ? t.tsNumberKeyword()
          : t.isIdentifier(ctor, { name: 'Boolean' })
            ? t.tsBooleanKeyword()
            : t.tsUnknownKeyword();
      const prop = t.tsPropertySignature(field.key, t.tsTypeAnnotation(type));
      prop.optional = !required;
      members.push(prop);
    }
  } else return;
  return t.tsTypeLiteral(members);
}

// Reuse the JSX contract reader for typed macros and Svelte's legacy declarations.
// Never infer variant values from default expressions or execute a validator.
export function declareSfc(program: t.Program, doc: ComponentDoc) {
  const vue = /\.vue$/i.test(doc.file);
  const legacy: t.TSPropertySignature[] = [];
  const params: t.Node[] = [];
  let partial = false;
  function typed(type: t.TSType) {
    const param = t.identifier('props');
    param.typeAnnotation = t.tsTypeAnnotation(type);
    params.push(param);
  }
  for (const stmt of program.body) {
    if (!vue && t.isExportNamedDeclaration(stmt)) {
      const decl = stmt.declaration;
      if (stmt.specifiers.length && stmt.exportKind !== 'type') partial = true;
      if (!t.isVariableDeclaration(decl) || decl.kind !== 'let') continue;
      for (const { id, init } of decl.declarations) {
        if (!t.isIdentifier(id)) {
          partial = true;
          continue;
        }
        const prop = t.tsPropertySignature(
          t.identifier(id.name),
          t.isTSTypeAnnotation(id.typeAnnotation) ? id.typeAnnotation : null,
        );
        prop.optional = !!init;
        legacy.push(prop);
      }
      continue;
    }
    const calls = t.isVariableDeclaration(stmt)
      ? stmt.declarations
      : t.isExpressionStatement(stmt)
        ? [{ init: stmt.expression, id: undefined }]
        : [];
    for (const { init, id } of calls) {
      if (!vue) {
        if (macro(init, '$props') && id) params.push(id);
        continue;
      }
      const call = macro(init, 'withDefaults') ? init.arguments[0] : init;
      if (!macro(call, 'defineProps')) continue;
      const type = call.typeArguments?.params[0] ?? runtimeProps(call.arguments[0]);
      if (type && t.isTSType(type)) typed(type);
      else if (id && t.isObjectPattern(id)) params.push(id);
      else partial = true;
    }
  }
  if (legacy.length) typed(t.tsTypeLiteral(legacy));
  if (!params.length && !partial) return;
  if (params.length === 1) apiDeclarations(program)(params[0], doc);
  doc.api ??= { closed: false, limited: true, props: [], diagnostics: [] };
  const names = new Set(doc.api.props.map((p) => p.name));
  if (partial || names.size !== doc.api.props.length) {
    doc.api.closed = false;
    doc.api.limited = true;
  }
}

type Site = ComponentDoc['uses'][number];
export function templateUsage(
  site: Site,
  attributes: Record<string, string>,
): ReturnType<typeof apiUsage> {
  const vue = /\.vue$/i.test(site.file);
  const attrs: ReturnType<typeof apiUsage>['attrs'] = new Map();
  let spread = false;
  for (const [raw, text] of Object.entries(attributes)) {
    if (attrs.size >= 64 || raw.length > 128 || /[{}[\]]/.test(raw) || raw === 'v-bind') {
      spread = true;
      break;
    }
    const bound = vue && /^(?:v-bind:|:)/.test(raw);
    const name = vue
      ? raw.replace(/^(?:v-bind:|:)/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      : raw;
    if (attrs.has(name)) spread = true;
    const value = !bound && text && text.length <= 128 && !/[{}&]/.test(text) ? text : undefined;
    attrs.set(name, { ...site, name, value });
  }
  return { attrs, spread };
}
