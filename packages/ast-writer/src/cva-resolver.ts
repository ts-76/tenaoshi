import traverse, { type Binding, type Scope } from '@babel/traverse';
import * as t from '@babel/types';
import type { BindingScope } from './class-expression.js';
import { tsxParser } from './tsx-parser.js';

export interface CvaSource {
  file: string;
  program: t.Program;
  scope: Scope;
}

export type LoadCvaSource = (from: string, specifier: string) => CvaSource | undefined;

export interface ExternalCvaDefinition {
  call: t.CallExpression;
  file: string;
  chainFiles: string[];
  usedElsewhere: true;
}

export function parseCvaSource(file: string, code: string): CvaSource {
  const ast = tsxParser.parse(code);
  let source: CvaSource | undefined;
  traverse(ast, {
    Program(path) {
      source = { file, program: path.node, scope: path.scope };
      path.stop();
    },
  });
  if (!source) throw new Error('INVALID_TARGET: The cva source has no module scope.');
  return source;
}

function importedName(node: t.ImportSpecifier): string {
  return t.isIdentifier(node.imported) ? node.imported.name : node.imported.value;
}

function staticFields(node: t.Node | undefined): node is t.ObjectExpression {
  if (!t.isObjectExpression(node)) return false;
  const keys = new Set<string>();
  for (const field of node.properties) {
    if (!t.isObjectProperty(field) || field.computed) return false;
    const key = t.isIdentifier(field.key)
      ? field.key.name
      : t.isStringLiteral(field.key) || t.isNumericLiteral(field.key)
        ? String(field.key.value)
        : undefined;
    if (key === undefined || key === '__proto__' || keys.has(key)) return false;
    keys.add(key);
  }
  return true;
}

export function isCvaFactory(node: t.Node, scope: BindingScope, allowUnbound = false): boolean {
  if (!t.isIdentifier(node)) return false;
  const binding: Binding | undefined = scope.getBinding(node.name);
  if (!binding) return allowUnbound && node.name === 'cva';
  const specifier = binding.path.node;
  const statement = binding.path.parentPath?.node;
  if (
    binding.constantViolations.length ||
    !t.isImportDeclaration(statement) ||
    statement.importKind === 'type' ||
    !['class-variance-authority', 'cva'].includes(statement.source.value)
  )
    return false;
  return (
    t.isImportDefaultSpecifier(specifier) ||
    (t.isImportSpecifier(specifier) &&
      specifier.importKind !== 'type' &&
      importedName(specifier) === 'cva')
  );
}

function fieldName(field: t.ObjectProperty) {
  if (t.isIdentifier(field.key)) return field.key.name;
  if (t.isStringLiteral(field.key)) return field.key.value;
  if (t.isNumericLiteral(field.key)) return String(field.key.value);
}

function variantValue(node: t.Node) {
  return (
    t.isStringLiteral(node) ||
    t.isBooleanLiteral(node) ||
    t.isNumericLiteral(node) ||
    t.isNullLiteral(node)
  );
}

export function isStaticCvaCall(call: t.CallExpression): boolean {
  const [base, config] = call.arguments;
  if (!t.isStringLiteral(base) || call.arguments.length > 2) return false;
  if (!config) return true;
  if (!staticFields(config)) return false;
  return config.properties.every((field) => {
    if (!t.isObjectProperty(field)) return false;
    const key = fieldName(field);
    if (key === 'variants') {
      return (
        staticFields(field.value) &&
        field.value.properties.every(
          (group) =>
            t.isObjectProperty(group) &&
            staticFields(group.value) &&
            group.value.properties.every(
              (option) => t.isObjectProperty(option) && t.isStringLiteral(option.value),
            ),
        )
      );
    }
    if (key === 'defaultVariants') {
      return (
        staticFields(field.value) &&
        field.value.properties.every(
          (option) => t.isObjectProperty(option) && variantValue(option.value),
        )
      );
    }
    if (key === 'compoundVariants') {
      return (
        t.isArrayExpression(field.value) &&
        field.value.elements.every(
          (entry) =>
            entry &&
            staticFields(entry) &&
            entry.properties.every((option) => {
              if (!t.isObjectProperty(option)) return false;
              const name = fieldName(option);
              return name === 'class' || name === 'className'
                ? t.isStringLiteral(option.value)
                : variantValue(option.value) ||
                    (t.isArrayExpression(option.value) &&
                      option.value.elements.every((item) => item && variantValue(item)));
            }),
        )
      );
    }
    return false;
  });
}

export function staticCvaArguments(call: t.CallExpression): boolean {
  return (
    call.arguments.length === 0 || (call.arguments.length === 1 && staticFields(call.arguments[0]))
  );
}

export function resolveExternalCva(
  name: string,
  scope: BindingScope,
  from: string,
  load: LoadCvaSource,
): ExternalCvaDefinition | undefined {
  const chainFiles: string[] = [];
  const visited = new Set<Binding>();
  const resolveBinding = (
    binding: Binding | undefined,
    file: string,
  ): ExternalCvaDefinition | undefined => {
    if (!binding || visited.has(binding) || visited.size >= 16) return;
    visited.add(binding);
    const { node, parentPath } = binding.path;
    if (
      (t.isImportSpecifier(node) || t.isImportDefaultSpecifier(node)) &&
      parentPath?.isImportDeclaration()
    ) {
      if (
        binding.constantViolations.length ||
        (t.isImportSpecifier(node) && node.importKind === 'type') ||
        parentPath.node.importKind === 'type'
      )
        return;
      const exported = t.isImportSpecifier(node) ? importedName(node) : 'default';
      return resolveExport(file, parentPath.node.source.value, exported);
    }
    if (
      !binding.constant ||
      binding.kind !== 'const' ||
      !t.isVariableDeclarator(node) ||
      !t.isIdentifier(node.id)
    )
      return;
    if (t.isIdentifier(node.init))
      return resolveBinding(binding.path.scope.getBinding(node.init.name), file);
    const call = node.init;
    if (
      chainFiles.length &&
      t.isCallExpression(call) &&
      isCvaFactory(call.callee, binding.path.scope) &&
      isStaticCvaCall(call)
    )
      return { call, file, chainFiles: [...chainFiles], usedElsewhere: true };
  };
  const resolveExport = (
    file: string,
    specifier: string,
    exported: string,
  ): ExternalCvaDefinition | undefined => {
    if (chainFiles.length >= 16) return;
    const source = load(file, specifier);
    if (!source || source.file === from || chainFiles.includes(source.file)) return;
    chainFiles.push(source.file);
    for (const statement of source.program.body) {
      if (exported === 'default' && t.isExportDefaultDeclaration(statement)) {
        const value = statement.declaration;
        if (t.isIdentifier(value))
          return resolveBinding(source.scope.getBinding(value.name), source.file);
        if (
          t.isCallExpression(value) &&
          isCvaFactory(value.callee, source.scope) &&
          isStaticCvaCall(value)
        )
          return {
            call: value,
            file: source.file,
            chainFiles: [...chainFiles],
            usedElsewhere: true,
          };
        return;
      }
      if (!t.isExportNamedDeclaration(statement) || statement.exportKind === 'type') continue;
      if (t.isVariableDeclaration(statement.declaration)) {
        const match = statement.declaration.declarations.some((entry) =>
          t.isIdentifier(entry.id, { name: exported }),
        );
        if (match) return resolveBinding(source.scope.getBinding(exported), source.file);
      }
      for (const entry of statement.specifiers) {
        if (!t.isExportSpecifier(entry) || entry.exportKind === 'type') continue;
        const name = t.isIdentifier(entry.exported) ? entry.exported.name : entry.exported.value;
        if (name !== exported) continue;
        if (statement.source) {
          const local = t.isIdentifier(entry.local) ? entry.local.name : entry.local.value;
          return resolveExport(source.file, statement.source.value, local);
        }
        if (t.isIdentifier(entry.local))
          return resolveBinding(source.scope.getBinding(entry.local.name), source.file);
        return;
      }
    }
  };
  return resolveBinding(scope.getBinding(name), from);
}
