// Keep registration data independent of Node, compilers and writer implementations.
const syntaxExtensions = {
  jsx: ['jsx', 'tsx', 'js', 'ts'],
  vue: ['vue'],
  svelte: ['svelte'],
  astro: ['astro'],
  html: ['html'],
} as const;

export type SourceSyntax = keyof typeof syntaxExtensions;

const syntaxes = new Map<string, SourceSyntax>();
for (const syntax of Object.keys(syntaxExtensions) as SourceSyntax[]) {
  for (const ext of syntaxExtensions[syntax]) syntaxes.set(ext, syntax);
}

export function sourceSyntax(file: string): SourceSyntax | undefined {
  const dot = file.lastIndexOf('.');
  return dot < 0 ? undefined : syntaxes.get(file.slice(dot + 1).toLowerCase());
}

// Several adapters can share a grammar. The order only defines the legacy project
// summary, never the JSX writer. No adapter packages import each other via core.
export const sourceAdapters = [
  { id: 'react', syntax: 'jsx', dependencies: ['react', 'next'] },
  { id: 'vue', syntax: 'vue', dependencies: ['vue', 'nuxt'] },
  { id: 'astro', syntax: 'astro', dependencies: ['astro'] },
  { id: 'svelte', syntax: 'svelte', dependencies: ['svelte', '@sveltejs/kit'] },
  { id: 'solid', syntax: 'jsx', dependencies: ['solid-js', 'vite-plugin-solid'] },
  { id: 'html', syntax: 'html', dependencies: [] },
] as const satisfies readonly {
  id: string;
  syntax: SourceSyntax;
  dependencies: readonly string[];
}[];

export type SourceAdapterId = (typeof sourceAdapters)[number]['id'];
export type JsxFramework = Extract<(typeof sourceAdapters)[number], { syntax: 'jsx' }>['id'];

/** SvelteKit's conventional private modules, relative to the project root. */
export function isKitServerSource(file: string): boolean {
  return /(?:^|\/)(?:lib\/server\/|\+server\.|[^/]+\.server\.)/i.test(file.replaceAll('\\', '/'));
}
