import {
  inspectInlineStyles,
  inspectJsxClasses,
  tailwindClassProperties,
  transformJSXBatch,
  type JSXMutation,
} from '@tenaoshi/ast-writer';
import { sourceSyntax, type SourceSyntax, type TailwindTheme } from '@tenaoshi/core';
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
  inspectInlineStyles: typeof inspectInlineStyles;
  inspectClasses(
    code: string,
    line: number,
    column: number,
  ): ReturnType<typeof inspectJsxClasses> & {
    classProperties(theme: TailwindTheme): ReturnType<typeof tailwindClassProperties>;
  };
  transform(
    source: string,
    edits: JSXMutation[],
    options: SourceWriterOptions,
  ): ReturnType<typeof transformJSXBatch>;
}

const jsxWriter: SourceWriter = {
  syntax: 'jsx',
  inspectInlineStyles,
  inspectClasses(code, line, column) {
    return {
      ...inspectJsxClasses(code, line, column),
      classProperties: (theme) => tailwindClassProperties(code, line, column, theme),
    };
  },
  transform: transformJSXBatch,
};

export function sourceWriterFor(file: string): SourceWriter {
  const syntax = sourceSyntax(file);
  if (!syntax) throw new Error('UNSUPPORTED_OPERATION: Unsupported source file type.');
  if (syntax === 'jsx') return jsxWriter;
  const writer = templateWriters[syntax];
  return {
    syntax,
    inspectInlineStyles: (code, line, column) =>
      inspectTemplateInlineStyles(writer, code, line, column),
    inspectClasses(code, line, column) {
      let literal = '';
      try {
        literal = writer.readClass(code, line, column) ?? '';
      } catch {
        // A bound class is not evidence of a static utility.
      }
      const usedClasses = new Set(literal.split(/\s+/).filter(Boolean));
      const tag =
        code
          .split(/\r?\n/)
          [line - 1]?.slice(column - 1)
          .match(/^<([\w:.-]+)/)?.[1] ?? 'layer';
      return {
        staticClasses: [...usedClasses],
        usedClasses,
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
      );
    },
  };
}
