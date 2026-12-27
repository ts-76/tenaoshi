import { createRequire } from 'node:module';
import type { parse } from '@vue/compiler-sfc';

const require = createRequire(import.meta.url);

export function parseVueSFC(...args: Parameters<typeof parse>): ReturnType<typeof parse> {
  const compiler: typeof import('@vue/compiler-sfc') = require('@vue/compiler-sfc');
  return compiler.parse(...args);
}
