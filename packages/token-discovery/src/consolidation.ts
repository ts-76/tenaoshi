import { parse } from '@babel/parser';
import traverse from '@babel/traverse';
import * as t from '@babel/types';
import type { DiscoverySource } from './index.js';
import { componentCatalog } from './components.js';
import { standardizeComponents } from './standardize.js';

export type Consolidation = { file: string; left: string; right: string; name: string };
function reject(): never {
  throw Error('Choose identical local components used only as JSX tags and a new name.');
}

const parseModule = (source: string) =>
  parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'] });

// Keep the earliest declaration in place. Comparing complete declarations except
// the binding also checks defaults, type annotations, local helpers and hooks.
export function planConsolidation(sources: Iterable<DiscoverySource>, selection: Consolidation) {
  return planLocalConsolidation(sources, selection);
}

type Declaration = { stmt: t.Statement; id: t.Identifier; text: string };
type VariantBuilder = (
  before: string,
  declarations: Declaration[],
) => {
  declaration: string;
  opening: (element: t.JSXOpeningElement, original: string) => string;
};

export function planLocalConsolidation(
  sources: Iterable<DiscoverySource>,
  selection: Consolidation | { file: string; name: string; members: string[] },
  buildVariant?: VariantBuilder,
) {
  const { file, name } = selection;
  const members = 'members' in selection ? selection.members : [selection.left, selection.right];
  const input = [...sources];
  const matching = input.filter((s) => s.file === file);
  if (
    matching.length !== 1 ||
    !/[.][jt]sx$/i.test(file) ||
    !/^[A-Z][a-zA-Z0-9]{0,127}$/.test(name) ||
    members.includes(name) ||
    new Set(members).size !== members.length
  )
    reject();
  const catalog = componentCatalog(input);
  if (
    catalog.limited ||
    catalog.skipped ||
    ('members' in selection
      ? !buildVariant ||
        members.length !== 4 ||
        members.some(
          (member) =>
            !catalog.components.some(
              (doc) => doc.file === file && doc.name === member && !doc.exportName,
            ),
        )
      : !standardizeComponents(catalog).candidates.some(
          (pair) =>
            pair.identicalBody === !buildVariant &&
            pair.left.file === file &&
            pair.right.file === file &&
            pair.left.name === selection.left &&
            pair.right.name === selection.right,
        ))
  )
    reject();
  const source = matching[0];
  const before = 'code' in source ? source.code : source.css;
  const ast = parseModule(before);
  if (
    !ast.program.body.some(
      (s) =>
        t.isImportDeclaration(s) ||
        t.isExportNamedDeclaration(s) ||
        t.isExportDefaultDeclaration(s),
    )
  )
    reject();
  const declarations = ast.program.body.flatMap((stmt) => {
    const decl =
      t.isVariableDeclaration(stmt) && stmt.kind === 'const' && stmt.declarations.length === 1
        ? stmt.declarations[0]
        : undefined;
    const id = t.isFunctionDeclaration(stmt)
      ? stmt.id
      : decl && t.isArrowFunctionExpression(decl.init)
        ? decl.id
        : undefined;
    if (!t.isIdentifier(id) || !members.includes(id.name)) return [];
    const text =
      before.slice(stmt.start!, id.start!) + before.slice(id.start! + id.name.length, stmt.end!);
    if (before.slice(id.start!, id.start! + id.name.length) !== id.name) reject();
    return [{ stmt, id, text }];
  });
  if (
    declarations.length !== members.length ||
    (!buildVariant && declarations[0].text !== declarations[1].text)
  )
    reject();
  const [keep, ...remove] = declarations;
  const variant = buildVariant?.(before, declarations);
  const edits = [
    variant
      ? { start: keep.stmt.start!, end: keep.stmt.end!, text: variant.declaration }
      : { start: keep.id.start!, end: keep.id.start! + keep.id.name.length, text: name },
    ...remove.map(({ stmt }) => ({ start: stmt.start!, end: stmt.end!, text: '' })),
  ];
  const used = new Set<string>();
  let replacements = 0;
  traverse(ast, {
    Identifier({ node }) {
      if (node.name === name || node.name === 'eval') reject();
      if (members.includes(node.name) && !declarations.some((d) => d.id === node)) reject();
    },
    JSXIdentifier(path) {
      const { node, parent } = path;
      if (node.name === name) reject();
      if (!members.includes(node.name)) return;
      if (
        (!t.isJSXOpeningElement(parent) && !t.isJSXClosingElement(parent)) ||
        parent.name !== node ||
        !declarations.some((d) => d.id === path.scope.getBinding(node.name)?.identifier) ||
        declarations.some((d) => node.start! >= d.stmt.start! && node.end! <= d.stmt.end!)
      )
        reject();
      if (t.isJSXOpeningElement(parent)) {
        used.add(node.name);
        replacements++;
      }
      const text =
        variant && t.isJSXOpeningElement(parent) ? variant.opening(parent, node.name) : name;
      edits.push({ start: node.start!, end: node.end!, text });
    },
  });
  if (used.size !== members.length || replacements > 100) reject();
  let content = before;
  for (const edit of edits.sort((a, b) => b.start - a.start))
    content = content.slice(0, edit.start) + edit.text + content.slice(edit.end);
  // Removing a declaration between two expressions can join them through ASI.
  if (parseModule(content).program.body.length !== ast.program.body.length - remove.length)
    reject();
  return { changes: [{ file, before, content }], replacements };
}
