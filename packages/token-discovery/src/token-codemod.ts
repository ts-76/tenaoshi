import { cssReferences } from './css-references.js';
import { parse } from '@babel/parser';
import { traverseFast } from '@babel/types';
import postcss from 'postcss';

const namePattern = /^--[A-Za-z_][\w-]{0,61}(?:-(?:font-size|font-weight|line-height))?$/;

// Only direct native style literals have a predictable CSS interpretation.
// Collect before editing: a nested JSX attribute can precede the outer style.
function inlineValues(code: string) {
  const ast = parse(code, { sourceType: 'unambiguous', plugins: ['jsx', 'typescript'] });
  const values: { start: number; raw: string }[] = [];
  traverseFast(ast, (node) => {
    if (
      node.type !== 'JSXOpeningElement' ||
      node.name.type !== 'JSXIdentifier' ||
      !/^[a-z][a-z0-9]*$/.test(node.name.name)
    )
      return;
    if (node.attributes.some((attr) => attr.type === 'JSXSpreadAttribute')) return;
    const styles = node.attributes.filter(
      (attr) => attr.type === 'JSXAttribute' && attr.name.name === 'style',
    );
    const attr = styles[0];
    if (
      styles.length !== 1 ||
      attr.type !== 'JSXAttribute' ||
      attr.value?.type !== 'JSXExpressionContainer'
    )
      return;
    const object = attr.value.expression;
    if (object.type !== 'ObjectExpression') return;
    const keys = new Set<string>();
    const literals: typeof values = [];
    for (const item of object.properties) {
      if (item.type !== 'ObjectProperty' || item.computed) return;
      const key =
        item.key.type === 'Identifier'
          ? item.key.name
          : item.key.type === 'StringLiteral'
            ? item.key.value
            : null;
      if (key === null || keys.has(key)) return;
      keys.add(key);
      if (key.startsWith('--')) continue;
      const v = item.value;
      if (v.type !== 'StringLiteral' && !(v.type === 'TemplateLiteral' && !v.expressions.length))
        continue;
      const start = v.start! + 1;
      const raw = code.slice(start, v.end! - 1);
      // Escaped literals can have different CSS syntax after JS decoding.
      if (!raw.includes('\\')) literals.push({ start, raw });
    }
    for (const literal of literals) values.push(literal);
  });
  return values.sort((a, b) => a.start - b.start);
}

/** Rewrite CSS consumers and optionally JSX style literals. The new token sheet may be external, so the
 * caller must review targets. Never edit custom property definitions or aliases. */
export function migrateTokenReferences(
  sources: { file: string; css: string }[],
  replacements: Record<string, string>,
  options: { jsx?: boolean } = {},
) {
  if (!replacements || typeof replacements !== 'object' || Array.isArray(replacements))
    throw Error('Invalid token replacements.');
  const mapping = new Map(Object.entries(replacements));
  if (!mapping.size) throw Error('Select at least one replacement.');
  for (const [source, target] of mapping) {
    if (
      !namePattern.test(source) ||
      typeof target !== 'string' ||
      !namePattern.test(target) ||
      mapping.has(target)
    )
      throw Error('Invalid or chained token replacement.');
  }
  const seen = new Set<string>();
  const files: { file: string; css: string; count: number }[] = [];
  let count = 0;
  for (const { file, css } of sources) {
    const jsx = options.jsx === true && /\.[jt]sx$/i.test(file);
    if (!jsx && !/\.css$/i.test(file)) continue;
    if (seen.has(file)) throw Error('Duplicate CSS source.');
    seen.add(file);
    let cursor = 0,
      output = '',
      changes = 0;
    function edit(start: number, raw: string) {
      for (const match of cssReferences(raw)) {
        const target = mapping.get(match[1]);
        if (!target) continue;
        const offset = start + match.index + match[0].length - match[1].length;
        if (offset < cursor || !css.startsWith(match[1], offset))
          throw Error('Ambiguous CSS offsets in ' + file);
        output += css.slice(cursor, offset) + target;
        cursor = offset + match[1].length;
        changes++;
      }
    }
    if (jsx) {
      for (const { start, raw } of inlineValues(css)) edit(start, raw);
    } else {
      const bom = css.startsWith('\ufeff') ? 1 : 0;
      const sheet = postcss.parse(css.slice(bom), { from: file, map: false });
      sheet.walkDecls((decl) => {
        if (decl.prop.startsWith('--') || decl.prop.includes('\\')) return;
        const start =
          bom + decl.source!.start!.offset + decl.prop.length + (decl.raws.between?.length ?? 0);
        const raw = decl.raws.value?.raw ?? decl.value;
        edit(start, raw);
      });
    }

    if (changes) {
      files.push({ file, css: output + css.slice(cursor), count: changes });
      count += changes;
    }
  }
  return { files, count };
}
