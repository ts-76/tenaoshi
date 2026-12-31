import { astroStyleBlocks } from '@tenaoshi/adapter-astro';
import { svelteStyleBlocks } from '@tenaoshi/adapter-svelte';
import { vueStyleBlocks } from '@tenaoshi/adapter-vue';
import { sourceSyntax } from '@tenaoshi/core';

/** Original style index and half-open UTF-16 range of the CSS body in the component. */
export function componentStyleBlocks(
  file: string,
  code: string,
): { start: number; end: number; index: number }[] {
  try {
    switch (sourceSyntax(file)) {
      case 'vue':
        return vueStyleBlocks(code);
      case 'svelte':
        return svelteStyleBlocks(code);
      case 'astro':
        return astroStyleBlocks(code);
      default:
        return [];
    }
  } catch {
    // Parser errors and uncertain positions must not become writable ranges.
    return [];
  }
}
