// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { parse, type ParserOptions } from '@babel/parser';
import {
  cloneNode,
  traverseFast,
  type JSXElement,
  type JSXOpeningElement,
  type Node,
} from '@babel/types';
import { print } from 'recast';

type TypeArguments = NonNullable<JSXOpeningElement['typeArguments']>;
const copiedTypeArguments = new WeakMap<JSXOpeningElement, TypeArguments>();

/** Parse TSX with Babel, keeping the tokens Recast uses to preserve source formatting. */
export const tsxParser = {
  parse(source: string, options?: Pick<ParserOptions, 'sourceType' | 'strictMode'>) {
    return parse(source, {
      sourceType: options?.sourceType ?? 'module',
      strictMode: options?.strictMode ?? false,
      allowImportExportEverywhere: true,
      allowReturnOutsideFunction: true,
      tokens: true,
      plugins: [
        'jsx',
        'typescript',
        'decorators-legacy',
        'decoratorAutoAccessors',
        'doExpressions',
        'exportDefaultFrom',
        'functionBind',
        'functionSent',
        'throwExpressions',
        'v8intrinsic',
      ],
    });
  },
};

export function cloneJsxElement(element: JSXElement): JSXElement {
  const originals: TypeArguments[] = [];
  traverseFast(element, (node) => {
    if (node.type === 'JSXOpeningElement' && node.typeArguments) {
      originals.push(copiedTypeArguments.get(node) ?? node.typeArguments);
    }
  });
  const copy = cloneNode(element);
  if (!originals.length) return copy;
  // A deep clone loses Recast's original text for nested type arguments.
  // Keep it available to the printer without sharing nodes in the Babel tree.
  let index = 0;
  traverseFast(copy, (node) => {
    if (node.type === 'JSXOpeningElement' && node.typeArguments) {
      copiedTypeArguments.set(node, originals[index++]);
    }
  });
  return copy;
}

export function printTsx(node: Node, options?: Parameters<typeof print>[1]) {
  const adapted: (JSXOpeningElement & { typeParameters?: TypeArguments })[] = [];
  try {
    traverseFast(node, (child) => {
      if (child.type !== 'JSXOpeningElement' || !child.typeArguments) return;
      // Recast 0.24 still uses Babel 7's JSX field when it prints a changed or new tag.
      Object.defineProperty(child, 'typeParameters', {
        value: copiedTypeArguments.get(child) ?? child.typeArguments,
        configurable: true,
      });
      adapted.push(child);
    });
    return print(node, options);
  } finally {
    for (const child of adapted) delete child.typeParameters;
  }
}
