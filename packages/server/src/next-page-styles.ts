import { readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parse } from '@babel/parser';
import { detectProjectAdapters, isGeneratedStylesheet, nextPageEntry } from '@tenaoshi/core';
import type { ProjectPaths } from './project-paths.js';
import { resolveRelativeModule } from './relative-module.js';

function refuse(): never {
  throw new Error(
    'INVALID_TARGET: Cannot verify a single Next.js page stylesheet. Import it directly in the component.',
  );
}

/** The browser URL identifies a route, never a writable file. Follow only
 * static local imports and re-exports from that page to the selected module. */
export function nextPageStylesheet(
  paths: ProjectPaths,
  bundle: string,
  target: string,
  budget: number,
) {
  const entry = nextPageEntry(bundle);
  if (!entry || detectProjectAdapters(paths.root).metaFramework !== 'next') refuse();
  const pages = ['app', 'src/app']
    .flatMap((dir) => ['js', 'jsx', 'tsx'].map((ext) => join(dir, entry + '.' + ext)))
    .filter((name) => statSync(paths.resolve(name, false), { throwIfNoEntry: false })?.isFile());
  if (pages.length !== 1) refuse();
  const page = paths.sourceFile(pages[0]);
  if (page !== join(paths.root, pages[0])) refuse();
  const pending = [page];
  const seen = new Set<string>();
  const sheets = new Set<string>();
  while (pending.length) {
    const file = pending.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (
      seen.size > 32 ||
      (budget -= statSync(file).size) < 0 ||
      isGeneratedStylesheet(relative(paths.root, file))
    )
      refuse();
    const ast = parse(readFileSync(file, 'utf8'), {
      sourceType: 'module',
      plugins: ['jsx', 'typescript'],
    });
    for (const node of ast.program.body) {
      if (node.type === 'ImportDeclaration') {
        if (
          node.importKind === 'type' ||
          (node.specifiers.length &&
            node.specifiers.every(
              (item) => item.type === 'ImportSpecifier' && item.importKind === 'type',
            ))
        )
          continue;
      } else if (
        (node.type !== 'ExportNamedDeclaration' && node.type !== 'ExportAllDeclaration') ||
        node.exportKind === 'type' ||
        (node.type === 'ExportNamedDeclaration' &&
          node.specifiers.every(
            (item) => item.type === 'ExportSpecifier' && item.exportKind === 'type',
          ))
      )
        continue;
      const specifier = node.source?.value;
      if (!specifier) continue;
      const local = /^\.{1,2}\//.test(specifier);
      if (/\.(?:css|scss|sass)(?:[?#]|$)/i.test(specifier)) {
        if (
          !local ||
          file !== page ||
          node.type !== 'ImportDeclaration' ||
          node.specifiers.length ||
          !/\.css$/i.test(specifier) ||
          /\.module\.css$/i.test(specifier)
        )
          refuse();
        const original = resolve(dirname(file), specifier);
        const css = paths.sourceFile(original);
        if (css !== original || isGeneratedStylesheet(relative(paths.root, css))) refuse();
        sheets.add(css);
      } else if (local) {
        paths.resolve(resolve(dirname(file), specifier), false);
        const dependency = resolveRelativeModule(file, specifier, (candidate) =>
          paths.sourceFile(candidate),
        );
        if (!dependency) refuse();
        if (pending.length >= 128) refuse();
        pending.push(dependency);
      }
    }
  }
  if (!seen.has(target) || sheets.size !== 1) refuse();
  return [...sheets][0];
}
