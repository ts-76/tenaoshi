import { parse } from '@babel/parser';
import traverse from '@babel/traverse';
import * as t from '@babel/types';
import {
  literalArrayRow,
  inlineJsonRow,
  indexSourceLines,
  createRowWriter,
  type RowReader,
} from '@tenaoshi/core';

// Accept only a direct return of a native list (possibly under native elements).
// The literal checks bind the data, key and text to the same callback parameter.
export function jsxRowReader(solid: boolean): RowReader {
  return (code, line, column, key) => {
    const offset = indexSourceLines(code).offsetAt(line, column);
    let result: ReturnType<RowReader>;
    traverse(parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript'] }), {
      JSXElement(path) {
        const list = path.node;
        if (
          !t.isJSXIdentifier(list.openingElement.name, { name: 'ul' }) ||
          list.start! >= offset ||
          list.end! <= offset
        )
          return;
        let parent = path.parentPath;
        while (parent.isJSXElement()) {
          const name = parent.node.openingElement.name;
          if (!t.isJSXIdentifier(name) || !/^[a-z]/.test(name.name)) return;
          parent = parent.parentPath;
        }
        if (!parent.isReturnStatement() && !parent.isArrowFunctionExpression()) return;
        if (
          path.findParent((p) => p.isLoop() || p.isCallExpression() || p.isJSXExpressionContainer())
        )
          return;
        const source = code.slice(list.start!, list.end!);
        const match = solid
          ? /^<ul>\s*<For each=\{(\[.*\]|[A-Za-z_]\w*)\}>\s*\{row\s*=>\s*(<li data-row-key=\{row\.id\}>\{row\.text\}<\/li>)\}\s*<\/For>\s*<\/ul>$/.exec(
              source,
            )
          : /^<ul>\s*\{(\[.*\]|[A-Za-z_]\w*)\.map\(row\s*=>\s*(<li key=\{row\.id\} data-row-key=\{row\.id\}>\{row\.text\}<\/li>)\)\}\s*<\/ul>$/.exec(
              source,
            );
        if (!match || list.start! + source.indexOf(match[2]) !== offset) return;
        if (solid) {
          const binding = path.scope.getBinding('For')?.path;
          if (
            !binding?.isImportSpecifier() ||
            !t.isIdentifier(binding.node.imported, { name: 'For' }) ||
            binding.node.importKind === 'type' ||
            !binding.parentPath.isImportDeclaration() ||
            binding.parentPath.node.importKind === 'type' ||
            binding.parentPath.node.source.value !== 'solid-js'
          )
            return;
        }
        if (match[1].startsWith('[')) {
          result = inlineJsonRow(match[1], list.start! + source.indexOf('['), key);
        } else {
          const binding = path.scope.getBinding(match[1]);
          const declaration = binding?.path;
          const reference = binding?.referencePaths[0];
          if (
            !binding?.constant ||
            binding.kind !== 'const' ||
            binding.referencePaths.length !== 1 ||
            !declaration?.isVariableDeclarator() ||
            !declaration.parentPath.isVariableDeclaration() ||
            declaration.parentPath.parentPath.isExportNamedDeclaration() ||
            !t.isIdentifier(declaration.node.id, { name: match[1] }) ||
            !t.isArrayExpression(declaration.node.init) ||
            declaration.node.end! >= list.start! ||
            !reference ||
            reference.node.start !== list.start! + source.indexOf('{') + 1 ||
            /\beval\b/.test(code)
          )
            return;
          result = literalArrayRow(declaration.node.init, 0, key);
        }
        path.stop();
      },
    });
    return result;
  };
}
export function editJsxRow(solid: boolean) {
  return createRowWriter(
    jsxRowReader(solid),
    (code, start, end, text) => code.slice(0, start) + text + code.slice(end),
  );
}
