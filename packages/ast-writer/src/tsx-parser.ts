// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { parse, type ParserOptions } from '@babel/parser';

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
