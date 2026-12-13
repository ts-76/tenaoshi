import { computeNodeHash } from '@tenaoshi/core';
import { createHash } from 'node:crypto';
import { parse } from '@babel/parser';
import { traverseFast } from '@babel/types';
import MagicString from 'magic-string';
import { basename, resolve } from 'node:path';

export function stampJSX(
  code: string,
  filename: string,
  sourceAttribute: string,
  projectFile?: string,
) {
  const revision = createHash('sha256').update(code).digest('hex');
  const file = resolve(filename).replace(/\\/g, '/');
  const attributeFile = (projectFile ?? file).replace(
    /[&"<>\r\n\u2028\u2029]/g,
    (char) => `&#${char.charCodeAt(0)};`,
  );
  const ast = parse(code, {
    sourceType: 'module',
    sourceFilename: file,
    plugins: ['jsx', 'typescript'],
  });
  const text = new MagicString(code);
  // MagicString advances lines on LF. Normalize other single-code-unit separators
  // for the map only, keeping offsets, authored source and runtime text intact.
  const mapSource = code.replace(/\r(?!\n)|[\u2028\u2029]/g, '\n');
  const mapText = mapSource === code ? text : new MagicString(mapSource);

  traverseFast(ast, (element) => {
    if (element.type !== 'JSXElement') return;
    const node = element.openingElement;
    if (!node.loc) return;
    // In Next, component props can be forwarded to an unrelated host element.
    if (projectFile && (node.name.type !== 'JSXIdentifier' || !/^[a-z]/.test(node.name.name)))
      return;
    if (
      node.attributes.some(
        (attr) =>
          attr.type === 'JSXAttribute' &&
          (attr.name.name === sourceAttribute || attr.name.name === sourceAttribute + '-revision'),
      )
    ) {
      if (projectFile) throw new Error('Reserved Tenaoshi source attribute in ' + projectFile);
      return;
    }
    const anchor = node.attributes.at(-1) ?? node.typeParameters ?? node.typeArguments ?? node.name;
    if (anchor.end == null) return;
    const { line, column } = node.loc.start;
    const hash = projectFile ? ':' + computeNodeHash(code.slice(element.start!, element.end!)) : '';
    const stamp = ` ${sourceAttribute}="${attributeFile}:${line}:${column + 1}${hash}" ${sourceAttribute}-revision="${revision}"`;
    text.appendLeft(anchor.end, stamp);
    if (mapText !== text) mapText.appendLeft(anchor.end, stamp);
  });

  const map = mapText.generateMap({ source: basename(file), includeContent: true, hires: true });
  map.sourcesContent = [code];
  return { code: text.toString(), map };
}
