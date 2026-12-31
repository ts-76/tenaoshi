import {
  inspectInlineStyles,
  inspectJsxClasses,
  jsxRowReader,
  tailwindClassProperties,
  transformJSXBatch,
  type JSXMutation,
} from '@tenaoshi/ast-writer';
import { vueStyleBinding } from '@tenaoshi/adapter-vue';
import { svelteStyleBinding } from '@tenaoshi/adapter-svelte';
import { astroStyleBinding } from '@tenaoshi/adapter-astro';
import { onlyDynamicColor } from './dynamic-color.js';
import { htmlRepairReason, htmlSource } from './html-source.js';
import { templateStructureAt } from './template-structure.js';
import {
  blockedSource,
  sharedSourceReason,
  staticStructureReason,
  type RowReader,
  type SourceCapabilities,
  sourceSyntax,
  type SourceSyntax,
  type TailwindTheme,
} from '@tenaoshi/core';
import {
  inspectTemplateInlineStyles,
  templateWriters,
  transformTemplateBatch,
} from './template-mutations.js';

export type SourceWriterOptions = Required<NonNullable<Parameters<typeof transformJSXBatch>[2]>>;

/** Work on a single digest-checked snapshot. Coordinates are one-based and
 * failures propagate to the transaction before any file is persisted. */
export interface SourceWriter {
  syntax: SourceSyntax;
  readRow?: RowReader;
  inspectInlineStyles: typeof inspectInlineStyles;
  inspectClasses(
    code: string,
    line: number,
    column: number,
  ): ReturnType<typeof inspectJsxClasses> & {
    insertable: boolean;
    htmlRepaired?: boolean;
    literalText?: string;
    mixedText?: boolean;
    styleRestriction?: string;
    dynamicColor?: boolean;
    classProperties(theme: TailwindTheme): ReturnType<typeof tailwindClassProperties>;
  };
  transform(
    source: string,
    edits: JSXMutation[],
    options: SourceWriterOptions,
  ): ReturnType<typeof transformJSXBatch>;
}

function jsxWriter(attribute: 'className' | 'class'): SourceWriter {
  return {
    syntax: 'jsx',
    readRow: jsxRowReader(attribute === 'class'),
    inspectInlineStyles: (code, line, column) => inspectInlineStyles(code, line, column, attribute),
    inspectClasses(code, line, column) {
      const info = inspectJsxClasses(code, line, column, attribute);
      return {
        ...info,
        dynamicColor: onlyDynamicColor(info.solidStyle),
        insertable:
          /^[a-z]/.test(info.tag) &&
          !/^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(
            info.tag,
          ),
        classProperties: (theme) => tailwindClassProperties(code, line, column, theme, attribute),
      };
    },
    transform: (source, edits, options) => transformJSXBatch(source, edits, options, attribute),
  };
}

export function sourceWriterFor(
  file: string,
  solid = false,
  verifiedSlot?: { line: number; column: number },
): SourceWriter {
  const syntax = sourceSyntax(file);
  if (!syntax) throw new Error('UNSUPPORTED_OPERATION: Unsupported source file type.');
  if (syntax === 'jsx') return jsxWriter(solid ? 'class' : 'className');
  const writer = templateWriters[syntax];
  return {
    syntax,
    readRow: writer.row?.read,
    inspectInlineStyles: (code, line, column) =>
      inspectTemplateInlineStyles(writer, code, line, column),
    inspectClasses(code, line, column) {
      const html = syntax === 'html' ? htmlSource(code) : undefined;
      let literal = '';
      let classEditable = false;
      let textEditable = false;
      let literalText: string | undefined;
      let literalEdge: SourceCapabilities['literalEdge'];
      let mixedText = false;
      let styleRestriction: string | undefined;
      try {
        writer.readStyle(code, line, column);
      } catch (error) {
        if (!(error instanceof Error && error.message.startsWith('UNSUPPORTED_OPERATION: ')))
          throw error;
        styleRestriction = error.message.slice('UNSUPPORTED_OPERATION: '.length);
      }
      const reserved = new Set<string>();
      try {
        const value = writer.readClass(code, line, column, reserved);
        literal = value ?? '';
        if (value !== null) {
          writer.setClass(code, line, column, literal);
          classEditable = true;
        }
      } catch {
        // A bound class is not evidence of a static utility.
      }
      try {
        writer.setText(code, line, column, 'Text', (value, whole, edge) => {
          literalEdge = edge;
          literalText = value;
          mixedText = !whole;
        });
        textEditable = true;
      } catch {
        // Dynamic text can still have an editable class.
      }
      const staticClasses = new Set(literal.split(/\s+/).filter(Boolean));
      const usedClasses = new Set([...staticClasses, ...reserved]);
      const tag =
        code
          .split(/\r?\n/)
          [line - 1]?.slice(column - 1)
          .match(/^<([\w:.-]+)/)?.[1] ?? 'layer';
      return {
        ...templateStructureAt(
          code,
          writer.list,
          line,
          column,
          html?.structurePath ?? writer.structurePath,
        ),
        repeated: writer.repeated(code, line, column),
        htmlRepaired: html && !html.valid(line, column),
        classEditable,
        textEditable,
        literalText,
        mixedText,
        literalEdge,
        styleRestriction,
        dynamicColor:
          !!styleRestriction &&
          classEditable &&
          syntax !== 'html' &&
          onlyDynamicColor(
            { vue: vueStyleBinding, svelte: svelteStyleBinding, astro: astroStyleBinding }[syntax](
              code,
              line,
              column,
            ),
          ),
        staticClasses: [...staticClasses],
        usedClasses,
        dynamicClasses: [...reserved],
        tag,
        component: '',
        imports: [],
        classProperties(theme) {
          if (!literal) return [];
          // Classify the extracted literal without interpreting its contents as code.
          const element = `<div className={${JSON.stringify(literal)}} />`;
          return tailwindClassProperties(element, 1, 1, theme).map((entry) => ({
            ...entry,
            origin: 'literal' as const,
          }));
        },
      };
    },
    transform(source, edits, { theme }) {
      return transformTemplateBatch(
        file,
        source,
        edits.map((edit) => ({
          ...edit,
          change: {
            ...edit.change,
            authoringRepresentation:
              edit.authoringRepresentation ?? edit.change.authoringRepresentation,
            breakpoint: edit.breakpoint ?? edit.change.breakpoint,
            pseudoState: edit.pseudoState ?? edit.change.pseudoState,
          },
        })),
        theme,
        verifiedSlot,
      );
    },
  };
}

export function sourceCapabilities(
  writer: SourceWriter,
  info: ReturnType<SourceWriter['inspectClasses']>,
  solid: boolean,
): SourceCapabilities {
  if (info.htmlRepaired) return blockedSource(htmlRepairReason);
  if (info.repeated) return blockedSource(sharedSourceReason, 'shared');
  const blocked: SourceCapabilities['blocked'] = {};
  if (!info.textEditable) blocked.text = 'Select one literal text segment.';
  if (!info.classEditable) blocked.class = 'The class is controlled by an expression.';
  if (info.styleRestriction) blocked.style = blocked.class = info.styleRestriction;
  const jsx = writer.syntax === 'jsx';
  if (!info.insertable)
    blocked.insert = jsx ? 'Choose a container that accepts children.' : staticStructureReason;
  if (!info.directChild)
    blocked.delete = blocked.move = jsx ? 'Select a direct JSX child.' : staticStructureReason;
  if (solid) {
    if (!info.classEditable) blocked.style = blocked.class;
    const reason = 'Keep Solid JSX edits inside one static subtree.';
    if (!info.solidStaticStructure) blocked.insert = reason;
    if (!info.directChild) blocked.delete = blocked.move = reason;
  }
  const dynamicColor = info.dynamicColor && info.staticClasses.length > 0 && !!blocked.style;
  if (dynamicColor)
    blocked.style = 'With a dynamic color, choose an existing external CSS width or height.';
  return {
    scope: 'single',
    blocked,
    ...(blocked.class && jsx && !solid && { canAppendToExpression: true as const }),
    ...(dynamicColor && { dynamicColor: true as const }),
    ...(info.literalEdge && { literalEdge: info.literalEdge }),
    ...(info.mixedText && { mixedText: true }),
    ...(info.textEditable && info.literalText !== undefined && { literalText: info.literalText }),
  };
}
