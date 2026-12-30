import { parse } from '@babel/parser';
import traverse from '@babel/traverse';
import * as t from '@babel/types';
import { componentCatalog } from './components.js';
import { relativeComponentImport } from './component-migration.js';
import { standardizeComponents } from './standardize.js';
import type { DiscoverySource } from './index.js';

export type CrossFileConsolidation = {
  file: string;
  left: string;
  right: string;
  rightFile: string;
};
function reject(): never {
  throw Error(
    'Choose two standalone exports with identical implementations and unambiguous imports.',
  );
}
const parseModule = (code: string) =>
  parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript'] });

// Only standalone exports are interchangeable: a matching body alone can refer
// to different imports, module state, directives or the component's own binding.
function standalone(code: string, name: string) {
  const ast = parseModule(code);
  const { body, directives, interpreter } = ast.program;
  const stmt = body[0];
  if (
    body.length !== 1 ||
    directives.length ||
    interpreter ||
    (!t.isExportNamedDeclaration(stmt) && !t.isExportDefaultDeclaration(stmt))
  )
    reject();
  const node = stmt.declaration;
  const decl =
    t.isVariableDeclaration(node) && node.kind === 'const' && node.declarations.length === 1
      ? node.declarations[0]
      : undefined;
  const id = t.isFunctionDeclaration(node)
    ? node.id
    : decl && t.isArrowFunctionExpression(decl.init)
      ? decl.id
      : undefined;
  if (
    !node ||
    !t.isIdentifier(id, { name }) ||
    code.slice(id.start!, id.start! + name.length) !== name
  )
    reject();
  if (
    ast.comments?.some(
      (c) => (c.start! >= stmt.start! && c.end! <= stmt.end!) || /@jsx|@ts-|@flow/.test(c.value),
    )
  )
    reject();
  traverse(ast, {
    ReferencedIdentifier(path) {
      if (path.node.name === name || !path.scope.hasBinding(path.node.name, { noGlobals: true }))
        reject();
    },
    MetaProperty: reject,
    ImportExpression: reject,
    ThisExpression: reject,
  });
  return {
    stmt,
    binding: t.isExportDefaultDeclaration(stmt) ? 'default' : name,
    signature: code.slice(node.start!, id.start!) + code.slice(id.start! + name.length, node.end!),
  };
}

// Retain the old public surface for unscanned consumers. Direct, single-binding
// relative imports can bypass this forwarding module without renaming local JSX.
export function planCrossFileConsolidation(
  sources: Iterable<DiscoverySource>,
  selection: CrossFileConsolidation,
) {
  const { file, left, right, rightFile } = selection;
  const input = [...sources];
  const files = new Map(input.map((s) => [s.file, 'code' in s ? s.code : s.css]));
  const safe = (path: string) => /^(?:[\w$-]+\/)*[\w$-][\w$.-]*\.[jt]sx$/.test(path);
  if (file === rightFile || !safe(file) || !safe(rightFile) || files.size !== input.length)
    reject();
  const catalog = componentCatalog(input);
  if (
    catalog.skipped ||
    catalog.limited ||
    !standardizeComponents(catalog).candidates.some(
      (p) =>
        p.identicalBody &&
        p.left.file === file &&
        p.left.name === left &&
        p.right.file === rightFile &&
        p.right.name === right,
    )
  )
    reject();
  const before = files.get(rightFile)!;
  const canonical = standalone(files.get(file)!, left);
  const old = standalone(before, right);
  if (old.signature !== canonical.signature) reject();
  const spec = (target: string) =>
    canonical.binding === target ? target : canonical.binding + ' as ' + target;
  const path = relativeComponentImport(rightFile, file, files);
  const content =
    before.slice(0, old.stmt.start!) +
    'export { ' +
    spec(old.binding) +
    ' } from ' +
    JSON.stringify(path) +
    ';' +
    before.slice(old.stmt.end!);
  parseModule(content);
  const changes = [{ file: rightFile, before, content }];
  let replacements = 0;
  for (const [consumer, code] of files) {
    if (consumer === file || consumer === rightFile || !safe(consumer) || !code.includes('import'))
      continue;
    const module = parseModule(code);
    const oldPath = relativeComponentImport(consumer, rightFile, files);
    let updated = code;
    for (const stmt of [...module.program.body].reverse()) {
      if (
        !t.isImportDeclaration(stmt) ||
        stmt.source.value !== oldPath ||
        stmt.importKind === 'type' ||
        stmt.specifiers.length !== 1 ||
        stmt.attributes?.length
      )
        continue;
      const binding = stmt.specifiers[0];
      if (
        t.isImportDefaultSpecifier(binding)
          ? old.binding !== 'default'
          : !t.isImportSpecifier(binding) ||
            binding.importKind === 'type' ||
            !t.isIdentifier(binding.imported, { name: old.binding })
      )
        continue;
      if (module.comments?.some((c) => c.start! > stmt.start! && c.end! < stmt.end!)) continue;
      const target = relativeComponentImport(consumer, file, files);
      const replacement =
        'import { ' + spec(binding.local.name) + ' } from ' + JSON.stringify(target) + ';';
      updated = updated.slice(0, stmt.start!) + replacement + updated.slice(stmt.end!);
      replacements++;
    }
    if (updated !== code) {
      parseModule(updated);
      changes.push({ file: consumer, before: code, content: updated });
      if (changes.length > 50) reject();
    }
  }
  return { changes, replacements };
}
