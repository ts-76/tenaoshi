// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { htmlRepairReason, htmlSource } from './html-source.js';
import { editTemplateStructure, type StructurePath } from './template-structure.js';
import { layoutStyles, updateClassString, type JSXMutation } from '@tenaoshi/ast-writer';
import {
  matchesLiteralEdge,
  camelToKebab,
  kebabToCamel,
  sourceSyntax,
  sharedSourceReason,
  type createRowWriter,
  type RowReader,
  type SourceSyntax,
  type TailwindTheme,
} from '@tenaoshi/core';
import {
  vueSlotOwner,
  singleVueSlot,
  vueRow,
  editVueRow,
  listVueElements,
  vueStructurePath,
  repeatedVueElement,
  readVueClass,
  readVueStyle,
  editVueStyle,
  updateVueSFCClass,
  updateVueSFCText,
} from '@tenaoshi/adapter-vue';
import {
  astroRow,
  editAstroRow,
  listAstroElements,
  inAstroExpression,
  astroStructurePath,
  astroPositions,
  readAstroClassAt,
  readAstroStyleAt,
  setAstroClassAt,
  editAstroStyleAt,
  setAstroTextAt,
} from '@tenaoshi/adapter-astro';
import {
  svelteSlotOwner,
  singleSvelteSlot,
  svelteRow,
  editSvelteRow,
  listSvelteElements,
  svelteStructurePath,
  repeatedSvelteElement,
  readSvelteClassAt,
  readSvelteStyleAt,
  setSvelteClassAt,
  editSvelteStyleAt,
  setSvelteTextAt,
} from '@tenaoshi/adapter-svelte';
import postcss from 'postcss';

type Edit = Pick<JSXMutation, 'line' | 'column' | 'change'>;
/** How one template language finds an element by the position of its opening tag and rewrites it. */
export interface TemplateWriter {
  label: string;
  slot?: { owner: typeof vueSlotOwner; single: typeof singleVueSlot };
  row?: { read: RowReader; edit: ReturnType<typeof createRowWriter> };
  structurePath: StructurePath;
  repeated(code: string, line: number, column: number): boolean;
  list(code: string): { line: number; column: number }[];
  readClass(code: string, line: number, column: number, reserved?: Set<string>): string | null;
  setClass(code: string, line: number, column: number, classes: string): string;
  readStyle(code: string, line: number, column: number): string | null;
  editStyle(
    code: string,
    line: number,
    column: number,
    edit: (value: string) => string | null,
  ): string;
  setText(
    code: string,
    line: number,
    column: number,
    text: string,
    literal?: (value: string, whole: boolean, edge?: 'start' | 'end') => void,
  ): string;
}

const vueId = (line: number, column: number) => `vue:${line}:${column}`;
export const templateWriters: Record<Exclude<SourceSyntax, 'jsx'>, TemplateWriter> = {
  vue: {
    label: 'Vue',
    slot: { owner: vueSlotOwner, single: singleVueSlot },
    row: { read: vueRow, edit: editVueRow },
    structurePath: vueStructurePath,
    repeated: repeatedVueElement,
    list: listVueElements,
    readClass: (code, line, column, reserved) => readVueClass(code, vueId(line, column), reserved),
    setClass: (code, line, column, classes) =>
      updateVueSFCClass(code, vueId(line, column), classes),
    readStyle: (code, line, column) => readVueStyle(code, vueId(line, column)),
    editStyle: (code, line, column, edit) => editVueStyle(code, vueId(line, column), edit),
    setText: (code, line, column, text, literal) =>
      updateVueSFCText(code, vueId(line, column), text, literal),
  },
  svelte: {
    label: 'Svelte',
    slot: { owner: svelteSlotOwner, single: singleSvelteSlot },
    row: { read: svelteRow, edit: editSvelteRow },
    structurePath: svelteStructurePath,
    repeated: repeatedSvelteElement,
    list: listSvelteElements,
    readClass: readSvelteClassAt,
    setClass: setSvelteClassAt,
    readStyle: readSvelteStyleAt,
    editStyle: editSvelteStyleAt,
    setText: setSvelteTextAt,
  },
  astro: {
    label: 'Astro',
    row: { read: astroRow, edit: editAstroRow },
    repeated: inAstroExpression,
    structurePath: astroStructurePath,
    list: astroPositions,
    readClass: readAstroClassAt,
    setClass: setAstroClassAt,
    readStyle: readAstroStyleAt,
    editStyle: editAstroStyleAt,
    setText: (code, line, column, text, literal) =>
      setAstroTextAt(code, line, column, text, false, literal),
  },
  // Plain HTML uses the same tag scanner; it has no expressions, so braces in text are literal.
  html: {
    label: 'HTML',
    structurePath: (code, offset) => htmlSource(code).structurePath(code, offset),
    repeated: () => false,
    list: listAstroElements,
    readClass: (code, line, column) => readAstroClassAt(code, line, column, undefined, true),
    setClass: (code, line, column, classes) => setAstroClassAt(code, line, column, classes, true),
    readStyle: readAstroStyleAt,
    editStyle: editAstroStyleAt,
    setText: (code, line, column, text) => setAstroTextAt(code, line, column, text, true),
  },
};

function parseInlineDeclarations(style: string) {
  const unsupported = () =>
    new Error('UNSUPPORTED_OPERATION: style must contain unambiguous CSS declarations.');
  let root;
  try {
    root = postcss.parse(`a{${style}}`);
  } catch {
    throw unsupported();
  }
  const rule = root.first;
  if (root.nodes.length !== 1 || rule?.type !== 'rule' || rule.selector !== 'a')
    throw unsupported();
  const declarations = new Map<string, { key: string; node: postcss.Declaration }>();
  for (const node of rule.nodes) {
    if (node.type === 'comment') continue;
    if (node.type !== 'decl' || !/^(?:--[\w-]+|-?[a-z][\w-]*)$/i.test(node.prop))
      throw unsupported();
    const name = node.prop.startsWith('--') ? node.prop : node.prop.toLowerCase();
    if (declarations.has(name)) throw unsupported();
    const key = name.startsWith('--') ? name : kebabToCamel(name);
    declarations.set(name, { key, node });
  }
  return { rule, declarations };
}

export function inspectTemplateInlineStyles(
  writer: TemplateWriter,
  code: string,
  line: number,
  column: number,
) {
  const style = writer.readStyle(code, line, column);
  if (style === null)
    throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
  const { declarations } = parseInlineDeclarations(style);
  let staticClasses: string[] | undefined;
  try {
    staticClasses = writer.readClass(code, line, column)?.split(/\s+/).filter(Boolean);
  } catch {
    /* Keep style inspection available when className is dynamic. */
  }
  let textEditable = true;
  try {
    writer.setText(code, line, column, 'Text');
  } catch {
    textEditable = false;
  }
  return {
    declarations: Object.fromEntries(
      [...declarations.values()].map(({ key, node }) => [
        key,
        node.value + (node.important ? ' !important' : ''),
      ]),
    ),
    textEditable,
    staticClasses,
  };
}

function removeTemplateStyles(style: string, keys: unknown, removeEmptyAttribute: boolean) {
  if (
    !Array.isArray(keys) ||
    !keys.length ||
    keys.length > 64 ||
    keys.some(
      (key) =>
        typeof key !== 'string' || !/^(?:-?[a-zA-Z][\w-]*|--[\w-]+)$/.test(key) || key.length > 128,
    )
  ) {
    throw new Error('INVALID_VALUE: At least one inline style key is required.');
  }
  const { rule, declarations } = parseInlineDeclarations(style);
  for (const key of keys)
    declarations.get(declarations.has(key) ? key : camelToKebab(key))?.node.remove();
  if (!rule.nodes.length && removeEmptyAttribute) return null;
  const printed = rule.toString();
  return printed.slice(printed.indexOf('{') + 1, -1);
}

export function transformTemplateBatch(
  file: string,
  source: string,
  edits: Edit[],
  theme: TailwindTheme,
  verifiedSlot?: { line: number; column: number },
) {
  const syntax = sourceSyntax(file);
  if (!syntax || syntax === 'jsx')
    throw new Error(
      'UNSUPPORTED_OPERATION: Tenaoshi cannot save edits to this file type yet. Edit it in source.',
    );
  const writer = templateWriters[syntax];
  if (edits.some(({ change }) => change.row !== undefined && change.type !== 'text'))
    throw new Error('UNSUPPORTED_OPERATION: Review only the text of a keyed row.');
  if (
    edits.some(({ change }) =>
      ['insert', 'delete', 'reorder-sibling', 'reparent'].includes(change.type),
    )
  )
    return editTemplateStructure(source, edits, writer.list, writer.structurePath);
  const checkHTML = syntax === 'html' ? htmlSource(source).valid : undefined;
  const before = writer.list(source);
  let code = source;
  // Later positions first: an edit never moves a target that is still to come.
  const ordered = [...edits].sort((a, b) => b.line - a.line || b.column - a.column);
  for (const { line, column, change } of ordered) {
    if (!before.some((node) => node.line === line && node.column === column)) {
      throw new Error(`NODE_NOT_FOUND: No template element exists at ${line}:${column}.`);
    }
    if (checkHTML && !checkHTML(line, column))
      throw new Error('UNSUPPORTED_OPERATION: ' + htmlRepairReason);
    const owner = writer.slot?.owner(source, line, column);
    const verifiedText =
      change.type === 'text' &&
      ((typeof owner === 'object' && owner?.fixedText) ||
        (verifiedSlot?.line === line && verifiedSlot.column === column));
    if (owner !== undefined && (!verifiedText || change.row))
      throw new Error('UNSUPPORTED_OPERATION: Verify the default slot before editing its text.');
    if (change.row !== undefined) {
      if (!writer.row || change.type !== 'text' || !change.row || edits.length !== 1)
        throw new Error('UNSUPPORTED_OPERATION: Review one keyed row at a time.');
      code = writer.row.edit(code, line, column, change.row.key, change.row.text, change.value);
      continue;
    }
    const pageText = syntax === 'astro' && verifiedText;
    if (!pageText && writer.repeated(source, line, column))
      throw new Error('UNSUPPORTED_OPERATION: ' + sharedSourceReason);
    // A dynamic style can override the proposed utility or external rule.
    if (change.type !== 'text') writer.readStyle(code, line, column);
    const readClass = () => writer.readClass(code, line, column) ?? '';
    const tailwind = (values: Record<string, unknown>) => {
      const current = readClass();
      let classes = current;
      for (const [property, value] of Object.entries(values)) {
        const next = updateClassString(
          classes,
          property,
          value,
          change.breakpoint,
          change.pseudoState,
          theme,
        );
        if (property !== 'className') {
          const literal = writer.label === 'Vue' || writer.label === 'Svelte' ? /["&]/ : /"/;
          const previous = new Set(classes.split(/\s+/));
          if (next.split(/\s+/).some((token) => !previous.has(token) && literal.test(token))) {
            throw new Error(
              'UNSUPPORTED_OPERATION: The ' +
                property +
                ' utility would be escaped in this template.',
            );
          }
        }
        classes = next;
      }
      if (classes !== current) code = writer.setClass(code, line, column, classes);
    };
    const values =
      change.value && typeof change.value === 'object' && !Array.isArray(change.value)
        ? change.value
        : null;
    if ((change as any).variant)
      throw new Error('UNSUPPORTED_OPERATION: Variant edits need a JSX cva className.');
    switch (change.type) {
      case 'class':
        if (!change.property) throw new Error('INVALID_OPERATION: Class edits need a property.');
        tailwind({ [change.property]: change.value });
        break;
      case 'multi-class':
        if (!values) throw new Error('INVALID_OPERATION: Expected class properties.');
        tailwind(values);
        break;
      case 'append-class': {
        const current = readClass();
        const name = change.value;
        if (typeof name !== 'string' || name.length > 127 || !/^[a-zA-Z_][\w-]*$/.test(name)) {
          throw new Error('INVALID_VALUE: Expected a simple layer class.');
        }
        if (!current.split(/\s+/).includes(name)) {
          code = writer.setClass(
            code,
            line,
            column,
            [current.trimEnd(), name].filter(Boolean).join(' '),
          );
        }
        break;
      }
      case 'remove-style':
        code = writer.editStyle(code, line, column, (style) =>
          removeTemplateStyles(style, change.value, change.removeEmptyAttribute === true),
        );
        break;
      case 'style':
        if (!values) throw new Error('INVALID_OPERATION: Expected style properties.');
        tailwind(values);
        break;
      case 'layout': {
        const styles = layoutStyles(change.value, change.layoutPosition);
        tailwind(styles);
        break;
      }
      case 'text':
        if (typeof change.value !== 'string')
          throw new Error('INVALID_OPERATION: Text must be a string.');
        code = writer.setText(code, line, column, change.value, (literal, whole, edge) => {
          if (
            edge &&
            (!change.wholeLiteral ||
              !matchesLiteralEdge(change.renderedText, edge, literal) ||
              !change.value.trim())
          )
            throw new Error('UNSUPPORTED_OPERATION: The rendered text does not match the literal.');
          if (!whole && change.wholeLiteral === false)
            throw new Error('UNSUPPORTED_OPERATION: Edit the fixed text in Properties.');
        });
        break;
      default:
        throw new Error(
          `UNSUPPORTED_OPERATION: ${writer.label} templates do not support "${change.type}" edits yet. Edit this in source.`,
        );
    }
  }
  return componentRemaps(file, source, code, before);
}

export function componentRemaps(
  file: string,
  source: string,
  code: string,
  previous?: { line: number; column: number }[],
) {
  const syntax = sourceSyntax(file);
  if (!syntax || syntax === 'jsx') throw new Error('INVALID_TARGET: Expected a template.');
  const writer = templateWriters[syntax];
  const before = previous ?? writer.list(source);
  const after = writer.list(code);
  if (after.length !== before.length)
    throw new Error('INVALID_OUTPUT: The template structure changed unexpectedly.');
  // Template stamps carry no content hash; a constant keeps remapped references parseable and consistent.
  return {
    code,
    removed: [],
    remaps: before.map((node, index) => ({
      oldLine: node.line,
      oldColumn: node.column,
      oldHash: '00000000',
      newHash: '00000000',
      newCoordinates: after[index],
    })),
  };
}
