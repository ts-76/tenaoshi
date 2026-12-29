import { stampNextSource } from './next-source.js';

interface LoaderContext {
  mode: string;
  resourcePath: string;
  rootContext: string;
  callback(error: null, code: string, map: object): void;
}

/** Development-only webpack and Turbopack loader. Never label generated JSX with original coordinates. */
export default function nextLoader(this: LoaderContext, source: string) {
  if (this.mode !== 'development') return source;
  const result = stampNextSource(this.rootContext, this.resourcePath, source);
  if (!result) return source;
  this.callback(null, result.code, JSON.parse(result.map.toString()));
}
