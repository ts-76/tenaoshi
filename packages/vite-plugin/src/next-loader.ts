import { readFileSync, realpathSync } from 'node:fs';
import { relative, isAbsolute, sep } from 'node:path';
import { stampJSX } from './stamp-jsx.js';

interface LoaderContext {
  mode: string;
  resourcePath: string;
  rootContext: string;
  callback(error: null, code: string, map: object): void;
}

/** Development-only webpack pre-loader. Never label generated JSX with original coordinates. */
export default function nextLoader(this: LoaderContext, source: string) {
  if (this.mode !== 'development' || !/\.(?:jsx?|tsx)$/.test(this.resourcePath)) return source;
  const file = realpathSync(this.resourcePath);
  const local = relative(realpathSync(this.rootContext), file);
  if (
    isAbsolute(local) ||
    local.split(sep).some((part) => part.startsWith('.') || part === 'node_modules') ||
    readFileSync(file, 'utf8') !== source
  )
    return source;
  const result = stampJSX(source, file, 'data-gl-source', local.split(sep).join('/'));
  this.callback(null, result.code, JSON.parse(result.map.toString()));
}
