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
