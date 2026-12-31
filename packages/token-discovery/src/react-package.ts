import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { componentCatalog, type ComponentDoc } from './components.js';
import { wrapper, UnsafeWrapperError } from './component-migration.js';
import { generateTokenPackage, reactPackageManifest } from './distribution.js';
import type { DiscoverySource, TokenFile } from './index.js';
import type { DraftToken, TokenPlan } from './organize.js';

const quote = (s: string) => JSON.stringify(s);
const allowedTags = new Set(
  'a article aside b button code div em fieldset footer form h1 h2 h3 h4 h5 h6 header i label li main nav ol p pre section small span strong ul'.split(
    ' ',
  ),
);

// Reconstruct only the static fields validated by the adoption and migration
// scanners. No project code, import declarations or arbitrary JSX are copied.
function inspect(doc: ComponentDoc, program: t.Program) {
  const { attributes } = wrapper(doc, program);
  const axes = new Map<string, string[]>();

  for (const { property, prop, values } of doc.fields) {
    if (
      property === '__proto__' ||
      values.some((v) =>
        typeof v.value === 'number'
          ? !Number.isFinite(v.value)
          : /[;{}\\]|url\s*\(|@import/i.test(v.value),
      )
    )
      return;
    if (prop) {
      const labels = values.map((v) => v.label).sort();
      if (axes.has(prop) && JSON.stringify(labels) !== JSON.stringify(axes.get(prop))) return;
      axes.set(prop, labels);
    }
  }
  return {
    doc,
    axes,
    attributes,
    name: doc.name,
    classes: doc.fields.some((field) => field.property === 'className'),
  };
}
function emit({ doc, axes, attributes }: NonNullable<ReturnType<typeof inspect>>) {
  const style: string[] = [];
  let classes = '';
  for (const { property, prop, values } of doc.fields) {
    let expression = JSON.stringify(values[0].value);
    if (prop) {
      const table = Object.fromEntries(values.map((v) => [v.label, v.value]));
      expression =
        '({__proto__:null,...' + JSON.stringify(table) + '})[input[' + quote(prop) + ']]';
    }
    if (property === 'className') classes = expression;
    else style.push(quote(property) + ': ' + expression);
  }
  const props = attributes.map((attr) => {
    if (t.isJSXSpreadAttribute(attr)) return '...rest';
    if (t.isJSXIdentifier(attr.name, { name: 'className' })) return 'className: ' + classes;
    return 'style: {' + style.join(', ') + '}';
  });
  const keys = [...axes.keys()].map(quote);
  const type = 'ComponentPropsWithoutRef<' + quote(doc.tag) + '>';
  const variants = [...axes].map(
    ([name, values]) => quote(name) + ': ' + values.map(quote).join(' | '),
  );
  const input = variants.length
    ? 'Omit<' + type + ', ' + keys.join(' | ') + '> & { ' + variants.join('; ') + ' }'
    : type;
  return {
    js:
      'export function ' +
      doc.name +
      '(input) {\n  const rest = { ...input };\n' +
      keys.map((key) => '  delete rest[' + key + '];\n').join('') +
      '  return createElement(' +
      quote(doc.tag) +
      ', { ' +
      props.join(', ') +
      ' });\n}',
    types: 'export declare function ' + doc.name + '(props: ' + input + '): ReactElement;',
    name: doc.name,
    classes: !!classes,
  };
}

type Options = NonNullable<Parameters<typeof reactPackageManifest>[0]> & {
  components?: readonly string[];
};
type Reason = 'private' | 'name' | 'duplicate' | 'element' | 'props' | 'styles' | 'behavior';

export type ReactPackageReview = {
  eligible: { name: string; file: string; classes: boolean; variables: string[] }[];
  omitted: { name: string; file: string; reason: Reason; dependencies: string[] }[];
};

function rejection(doc: ComponentDoc, exported: Map<string, number>): Reason | undefined {
  if (!doc.exportName) return 'private';
  if ((exported.get(doc.name) ?? 0) > 1) return 'duplicate';
  if (
    !/^[A-Z][\w$]{0,127}$/.test(doc.name) ||
    ['ReactElement', 'ComponentPropsWithoutRef', 'Omit'].includes(doc.name)
  )
    return 'name';
  if (!allowedTags.has(doc.tag)) return 'element';
  if (!doc.forwardsChildren) return 'props';
  if (!doc.adoption) return 'styles';
}

// Keep the review separate from the archive. Source paths and omitted names
// are useful in the editor, but must not leak into distributed files.
export function reviewWrappers(
  plan: TokenPlan,
  tokens: DraftToken[],
  sources: Iterable<DiscoverySource>,
  options?: Options,
  portable = false,
) {
  const files = [...sources];
  const catalog = componentCatalog(files);
  if (plan.limited || plan.skipped || catalog.limited || catalog.skipped)
    throw Error(
      portable
        ? 'Component packages require a complete scan.'
        : 'React packages require a complete scan.',
    );
  const source = new Map(
    files.map((f) => [
      f.file.replaceAll('\\', '/').replace(/^(?:\.\/)+/, ''),
      'code' in f ? f.code : f.css,
    ]),
  );
  const programs = new Map<string, t.Program>();
  const components = [];
  const review: ReactPackageReview = { eligible: [], omitted: [] };
  const exported = new Map<string, number>();
  for (const doc of catalog.components)
    if (doc.exportName) exported.set(doc.name, (exported.get(doc.name) ?? 0) + 1);
  const base = generateTokenPackage(plan, tokens);
  const defined = new Set(
    Array.from(
      base.find((f) => f.name === 'tokens.css')!.content.matchAll(/(--[\w-]+):/g),
      (m) => m[1],
    ),
  );
  for (const doc of catalog.components) {
    const { name, file } = doc;
    const omit = (reason: Reason) =>
      review.omitted.push({
        name,
        file,
        reason,
        dependencies: doc.dependencies?.map((d) => d.name) ?? [],
      });
    const reason = rejection(doc, exported);
    if (reason) {
      omit(reason);
      continue;
    }
    if (
      portable &&
      doc.fields.some(
        ({ property, prop }) =>
          !/^[-a-zA-Z][\w-]*$/.test(property) ||
          (prop &&
            (prop.startsWith('$') ||
              ['class', 'constructor', 'prototype', 'toString', 'hasOwnProperty'].includes(prop))),
      )
    ) {
      omit('styles');
      continue;
    }
    let program = programs.get(doc.file);
    if (!program) {
      program = parse(source.get(doc.file)!, {
        sourceType: 'module',
        plugins: ['jsx', 'typescript'],
      }).program;
      programs.set(doc.file, program);
    }
    try {
      const result = inspect(doc, program);
      if (!result) {
        omit('styles');
        continue;
      }
      const variables = new Set<string>();
      for (const field of doc.fields) {
        if (field.property === 'className') continue;
        for (const { value } of field.values) {
          for (const [, key] of String(value).matchAll(/var\(\s*(--[\w-]+)/gi))
            if (!defined.has(key)) variables.add(key);
        }
      }
      review.eligible.push({ name, file, classes: result.classes, variables: [...variables] });
      components.push(result);
    } catch (error) {
      if (!(error instanceof UnsafeWrapperError)) throw error;
      omit('behavior');
    }
  }
  const requested = options?.components;
  if (
    requested !== undefined &&
    (!Array.isArray(requested) ||
      requested.length > components.length ||
      new Set(requested).size !== requested.length)
  )
    throw Error(portable ? 'Invalid component selection.' : 'Invalid React component selection.');
  const selected =
    requested === undefined ? components : components.filter((c) => requested.includes(c.name));
  if (requested !== undefined && selected.length !== requested.length)
    throw Error(portable ? 'Invalid component selection.' : 'Invalid React component selection.');
  return { selected, review, base, total: catalog.components.length };
}

export function prepareReactPackage(
  plan: TokenPlan,
  tokens: DraftToken[],
  sources: Iterable<DiscoverySource>,
  options?: Options,
): { files: TokenFile[]; review: ReactPackageReview } {
  const {
    selected: wrappers,
    review,
    base,
    total,
  } = reviewWrappers(plan, tokens, sources, options);
  const selected = wrappers.map(emit);
  if (!selected.length) return { files: [], review };
  return {
    review,
    files: [
      reactPackageManifest(options),
      {
        name: 'index.js',
        content:
          "import { createElement } from 'react';\n\n" +
          selected.map((c) => c.js).join('\n\n') +
          '\n',
      },
      {
        name: 'index.d.ts',
        content:
          "import type { ComponentPropsWithoutRef, ReactElement } from 'react';\n" +
          selected.map((c) => c.types).join('\n') +
          '\n',
      },
      ...base
        .filter((f) => ['index.js', 'index.d.ts', 'tokens.css'].includes(f.name))
        .map((f) => ({ ...f, name: f.name.replace(/^index\./, 'tokens.') })),
      {
        name: 'README.md',
        content: [
          '# React components',
          '',
          'Run `npm pack` in this directory and install the archive in a React 18+ app.',
          'Import named components from the package, CSS from its /tokens.css subpath and token maps from /tokens.',
          'Review static styles, global CSS dependencies and native element behavior before use.',
          'Components omitted: ' + (total - selected.length),
          '',
          ...selected.map(
            (c) => '- ' + c.name + (c.classes ? ' (provide matching class styles)' : ''),
          ),
          '',
        ].join('\n'),
      },
    ],
  };
}

export function generateReactPackage(
  plan: TokenPlan,
  tokens: DraftToken[],
  sources: Iterable<DiscoverySource>,
  options?: Options,
): TokenFile[] {
  const { files } = prepareReactPackage(plan, tokens, sources, options);
  if (!files.length) throw Error('No supported exported React wrappers found.');
  return files;
}
