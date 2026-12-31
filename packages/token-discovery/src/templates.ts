import type { ComponentDoc } from './components.js';
import { declareSfc } from './sfc-api.js';
import { Parser } from 'htmlparser2';
import { parse } from '@babel/parser';
import * as t from '@babel/types';
import postcss from 'postcss';
import * as scss from 'postcss-scss';
import { scanUtilities, type AddOccurrence } from './tailwind.js';

export const isTemplate = (file: string) => /\.(?:vue|svelte|astro)$/i.test(file);
type Element = {
  tag: string;
  line: number;
  column: number;
  offset: number;
  attrs: Record<string, string>;
  root: boolean;
  duplicateStyle: boolean;
};
export function readTemplate(file: string, code: string) {
  const elements: Element[] = [],
    scripts: { text: string; instance: boolean }[] = [],
    styles: { text: string; offset: number; lang: string }[] = [];
  const front = /\.astro$/i.test(file)
    ? /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(code)
    : null;
  if (front) scripts.push({ text: front[1], instance: false });
  const start = front?.[0].length ?? 0;
  const lines = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === '\n') lines.push(i + 1);
  function location(offset: number) {
    let a = 0,
      b = lines.length;
    while (a + 1 < b) {
      const mid = (a + b) >> 1;
      if (lines[mid] <= offset) a = mid;
      else b = mid;
    }
    return { line: a + 1, column: offset - lines[a] + 1 };
  }
  let instance = false;
  const vue = /\.vue$/i.test(file);
  let depth = 0,
    inTemplate = false,
    roots = 0;
  const styleKeys = new Set<string>();
  let duplicate = false;
  let block: { tag: string; offset: number; lang: string } | undefined;
  const parser = new Parser(
    {
      onopentagname() {
        styleKeys.clear();
        duplicate = false;
      },
      onattribute(name) {
        if (name === 'class' || name === 'style') {
          if (styleKeys.has(name)) duplicate = true;
          styleKeys.add(name);
        }
      },
      onopentag(tag, attrs, implied) {
        depth++;
        if (vue && tag === 'template' && depth === 1) inTemplate = true;
        const root = vue ? inTemplate && depth === 2 : depth === 1;
        if (root && tag !== 'style' && tag !== 'script') roots++;
        if (implied) return;
        if (tag === 'style' || tag === 'script') {
          if (attrs.src) throw SyntaxError('External template block');
          instance = /\.vue$/i.test(file)
            ? Object.hasOwn(attrs, 'setup')
            : /\.svelte$/i.test(file) &&
              attrs.context !== 'module' &&
              !Object.hasOwn(attrs, 'module');
          block = { tag, offset: start + parser.endIndex + 1, lang: attrs.lang ?? 'css' };
        } else if (
          (!vue || inTemplate) &&
          tag !== 'template' &&
          tag !== 'slot' &&
          !tag.startsWith('svelte:')
        ) {
          const offset = start + parser.startIndex;
          elements.push({
            tag,
            attrs,
            offset,
            root,
            duplicateStyle: duplicate,
            ...location(offset),
          });
        }
      },
      onclosetag(tag, implied) {
        depth--;
        if (depth === 0) inTemplate = false;
        if (!block || block.tag !== tag) return;
        if (implied) throw SyntaxError('Unclosed template block');
        const text = code.slice(block.offset, start + parser.startIndex);
        if (tag === 'script') scripts.push({ text, instance });
        else styles.push({ ...block, text });
        block = undefined;
      },
    },
    {
      lowerCaseTags: false,
      lowerCaseAttributeNames: false,
      recognizeSelfClosing: true,
      decodeEntities: false,
    },
  );
  parser.end(code.slice(start));
  return { elements, scripts, styles, location, roots };
}

function inline(el: Element) {
  const style = el.attrs.style;
  if (!style || /[{}]/.test(style)) return [];
  const rule = postcss.parse('x{' + style + '}').first;
  return rule?.type === 'rule' ? rule.nodes.flatMap((n) => (n.type === 'decl' ? [n] : [])) : [];
}

export function scanTemplate(file: string, code: string, add: AddOccurrence) {
  const { elements, styles, location } = readTemplate(file, code);
  for (const el of elements) {
    const { line, column, tag, attrs } = el;
    const site = { file, line, column, selector: '<' + tag + '>' };
    if (attrs.class && !/[{}]/.test(attrs.class) && scanUtilities(attrs.class, site, add) === false)
      return;
    for (const d of inline(el))
      if (
        add({ ...site, property: d.prop, value: d.value }, d.value, undefined, el.offset) === false
      )
        return;
  }
  for (const { lang, text, offset } of styles) {
    if (!['css', 'scss'].includes(lang)) throw SyntaxError('Unsupported style language');
    const sheet = lang === 'scss' ? scss.parse(text) : postcss.parse(text);
    let stop = false;
    sheet.walk((node) => {
      const parent = node.parent;
      if (parent?.type !== 'rule' || !('selector' in parent) || !node.source?.start) return;
      const site = {
        file,
        ...location(offset + node.source.start.offset),
        selector: parent.selector.slice(0, 160),
      };
      if (node.type === 'decl')
        stop =
          add(
            { ...site, property: node.prop, value: node.value },
            node.value,
            undefined,
            offset + (parent.source?.start?.offset ?? 0),
          ) === false;
      if (node.type === 'atrule' && node.name === 'apply')
        stop = scanUtilities(node.params, site, add) === false;
      if (stop) return false;
    });
    if (stop) return;
  }
}

export function templateDoc(file: string, code: string) {
  const { elements, scripts, roots } = readTemplate(file, code);
  const name =
    file
      .split('/')
      .pop()!
      .split('.')[0]
      .replace(/(?:^|[-_])([a-z])/g, (_, c) => c.toUpperCase())
      .replace(/[^\w$]/g, '') || 'Component';
  const imports = new Map<string, string>();
  const props: string[] = [];
  const instances: t.Program[] = [];
  const vue = /\.vue$/i.test(file);
  let unknownProps = false;
  for (const { text: script, instance } of scripts) {
    const ast = parse(script, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
    if (instance) instances.push(ast.program);
    else if (vue) unknownProps = true; // A normal script can also declare Options API props.
    for (const stmt of ast.program.body) {
      if (t.isImportDeclaration(stmt) && stmt.importKind !== 'type') {
        for (const item of stmt.specifiers)
          if (t.isImportDefaultSpecifier(item)) imports.set(item.local.name, stmt.source.value);
      }
      if (
        instance &&
        t.isExportNamedDeclaration(stmt) &&
        t.isVariableDeclaration(stmt.declaration) &&
        stmt.declaration.kind === 'let'
      )
        props.push(script.slice(stmt.declaration.start!, stmt.declaration.end!));
      if (
        (instance || /\.astro$/i.test(file)) &&
        t.isTSInterfaceDeclaration(stmt) &&
        stmt.id.name === 'Props'
      )
        props.push(script.slice(stmt.body.start!, stmt.body.end!));
    }
    if (!instance) continue;
    t.traverseFast(ast, (n) => {
      if (vue && t.isCallExpression(n) && t.isIdentifier(n.callee, { name: 'defineModel' }))
        unknownProps = true;
      if (t.isCallExpression(n) && t.isIdentifier(n.callee, { name: 'defineProps' }))
        props.push(script.slice(n.start!, n.end!));
      if (
        t.isVariableDeclarator(n) &&
        t.isCallExpression(n.init) &&
        t.isIdentifier(n.init.callee, { name: '$props' })
      )
        props.push(script.slice(n.id.start!, n.id.end!));
    });
  }
  const uses = elements.flatMap(({ tag, line, column, attrs }) => {
    const from =
      imports.get(tag) ??
      (/\.vue$/i.test(file) && tag.includes('-')
        ? imports.get(tag.replace(/(?:^|-)([a-z])/g, (_, c) => c.toUpperCase()))
        : undefined);
    return from ? [{ site: { file, line, column }, attrs, name: 'default', from }] : [];
  });
  const el = elements[0];
  const fields = el
    ? inline(el).map((d) => ({
        property: d.prop.replace(/-([a-z])/g, (_, c) => c.toUpperCase()),
        values: [{ label: '', value: d.value }],
      }))
    : [];
  if (el?.attrs.class && !/[{}]/.test(el.attrs.class))
    fields.push({ property: 'className', values: [{ label: '', value: el.attrs.class }] });
  const doc: ComponentDoc = {
    name,
    file,
    line: el?.line ?? 1,
    column: el?.column ?? 1,
    tag: el?.tag ?? '',
    fields,
    signature: props.join(', ').slice(0, 1200),
    example: '<' + name + ' />',
    uses: [],
    duplicates: [],
  };
  // SFCs retain their default binding even without a script or a props declaration.
  if (vue || /\.svelte$/i.test(file)) {
    doc.exportName = 'default';
    if (instances.length === 1) declareSfc(instances[0], doc);
    if (unknownProps || instances.length > 1)
      doc.api = { props: [], diagnostics: [], ...doc.api, closed: false, limited: true };
  }
  return { doc, uses, elements, roots };
}
