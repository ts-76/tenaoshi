import { reviewWrappers, type ReactPackageReview } from './react-package.js';
import { frameworkPackageManifest, type PortableFramework } from './distribution.js';
import { vueComponent } from './vue-component.js';
import { svelteComponent } from './svelte-component.js';
import type { DiscoverySource, TokenFile } from './index.js';
import type { DraftToken, TokenPlan } from './organize.js';

type Options = { name?: string; version?: string; components?: readonly string[] };
export function prepareFrameworkPackage(
  framework: PortableFramework,
  plan: TokenPlan,
  tokens: DraftToken[],
  sources: Iterable<DiscoverySource>,
  options?: Options,
): { files: TokenFile[]; review: ReactPackageReview } {
  const manifest = frameworkPackageManifest(framework, options);
  const { selected, review, base } = reviewWrappers(plan, tokens, sources, options, true);
  if (!selected.length) return { files: [], review };
  const vue = framework === 'vue';
  const modules: TokenFile[] = [];
  const exports: string[] = [];
  const types: string[] = [];
  for (const { doc, axes, name } of selected) {
    // Numeric file names avoid collisions on case-insensitive file systems.
    const path = 'components/' + modules.length + (vue ? '.js' : '.svelte');
    modules.push({ name: path, content: vue ? vueComponent(doc) : svelteComponent(doc) });
    exports.push('export { default as ' + name + ' } from "./' + path + '";');
    const keys = [...axes.keys()].map((key) => JSON.stringify(key));
    const props =
      '{ ' +
      [...axes]
        .map(
          ([key, values]) =>
            JSON.stringify(key) + ': ' + values.map((v) => JSON.stringify(v)).join(' | '),
        )
        .join('; ') +
      ' }';
    const attrs = vue
      ? 'import("vue").NativeElements[' + JSON.stringify(doc.tag) + ']'
      : 'import("svelte/elements").SvelteHTMLElements[' + JSON.stringify(doc.tag) + ']';
    const input = keys.length ? 'Omit<' + attrs + ', ' + keys.join(' | ') + '> & ' + props : attrs;
    types.push(
      'export declare const ' +
        name +
        ': ' +
        (vue ? 'import("vue").DefineComponent' : 'import("svelte").Component') +
        '<' +
        input +
        '>;',
    );
  }
  return {
    review,
    files: [
      manifest,
      { name: 'index.js', content: exports.join('\n') + '\n' },
      { name: 'index.d.ts', content: types.join('\n') + '\n' },
      ...modules,
      ...base
        .filter((f) => ['index.js', 'index.d.ts', 'tokens.css'].includes(f.name))
        .map((f) => ({ ...f, name: f.name.replace(/^index\./, 'tokens.') })),
      {
        name: 'README.md',
        content: [
          vue ? '# Vue 3 components' : '# Svelte 5 components',
          '',
          'Run `npm pack` here and install the archive in your app. Import the named components from the package and load its /tokens.css subpath once. Token maps are available from /tokens.',
          vue
            ? 'Use the default slot for content.'
            : 'Use a Svelte 5 bundler to compile the included .svelte sources. Pass content as children.',
          'Supply any global classes and external variables. Check the static styles and native attributes in your app before publishing.',
          '',
          ...selected.map(
            ({ name, classes }) => '- ' + name + (classes ? ' (requires class styles)' : ''),
          ),
          '',
        ].join('\n'),
      },
    ],
  };
}
export function generateFrameworkPackage(
  ...args: Parameters<typeof prepareFrameworkPackage>
): TokenFile[] {
  const { files } = prepareFrameworkPackage(...args);
  if (!files.length) throw Error('No supported exported wrappers found.');
  return files;
}
