import { detectProjectAdapters } from './detect.js';
import type { Node } from '@babel/types';
import { parse } from '@babel/parser';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

type Status = 'configured' | 'missing' | 'unsupported' | 'review';

function result(status: Status, message: string) {
  return { status, message };
}

export type ViteTarget = {
  beforeInstall?: boolean;
  astro?: boolean;
  frameworkPlugin?: string;
  file?: string;
  source?: string;
  insertion?: { start: number; text: string; importAt?: number };
};

// Check settings outside the plugin list without evaluating any expressions.
function staticSettings(node: Node, path?: string): boolean {
  if (node.type === 'ArrayExpression') return node.elements.every((e) => !!e && staticSettings(e));
  if (node.type !== 'ObjectExpression')
    return ['StringLiteral', 'NumericLiteral', 'BooleanLiteral', 'NullLiteral'].includes(node.type);
  const keys = new Set<string>();
  return node.properties.every((p) => {
    if (p.type !== 'ObjectProperty' || p.computed) return false;
    const key =
      p.key.type === 'Identifier'
        ? p.key.name
        : p.key.type === 'StringLiteral'
          ? p.key.value
          : undefined;
    if (!key || keys.has(key) || key === '__proto__') return false;
    keys.add(key);
    if (key === path) return true;
    if (path === 'vite' && key === 'integrations')
      return p.value.type === 'ArrayExpression' && !p.value.elements.length;
    if (path && (key === 'plugins' || key === 'root')) return false;
    return staticSettings(p.value);
  });
}

// Only accept the documented static plugin list. Never load project code.
export function inspectConfig(
  source: string,
  astro: boolean,
  target?: ViteTarget,
  frameworkPlugin?: string,
) {
  const { body } = parse(source, { sourceType: 'module', plugins: ['typescript'] }).program;
  const imports = body.filter((node) => node.type === 'ImportDeclaration');
  function imported(moduleName: string, name: string) {
    for (const node of imports) {
      if (node.source.value !== moduleName || node.importKind === 'type') continue;
      for (const spec of node.specifiers) {
        if (
          spec.type === 'ImportSpecifier' &&
          spec.importKind !== 'type' &&
          spec.imported.type === 'Identifier' &&
          spec.imported.name === name
        )
          return spec.local.name;
      }
    }
  }
  const plugin = imported('tenaoshi/vite-plugin', 'tenaoshiSourceStamping');
  const frameworkBinding =
    frameworkPlugin === '@sveltejs/vite-plugin-svelte'
      ? imported(frameworkPlugin, 'svelte')
      : imports
          .find((i) => i.source.value === frameworkPlugin && i.importKind !== 'type')
          ?.specifiers.find((s) => s.type === 'ImportDefaultSpecifier')?.local.name;
  const definitions = (astro ? ['astro/config'] : ['vite', 'vite-plus']).map((name) =>
    imported(name, 'defineConfig'),
  );
  const exp = body.find((node) => node.type === 'ExportDefaultDeclaration');
  const configs = new Set(
    imports.flatMap((i) =>
      i.source.value === 'vite' || i.source.value === 'vite-plus'
        ? i.specifiers.flatMap((s) =>
            s.type === 'ImportSpecifier' &&
            s.imported.type === 'Identifier' &&
            s.imported.name === 'UserConfig'
              ? [s.local.name]
              : [],
          )
        : [],
    ),
  );
  let safeConstraint = true;
  function checkConstraint({
    typeAnnotation: type,
  }: Pick<
    Extract<
      ReturnType<typeof import('@babel/parser').parseExpression>,
      { type: 'TSSatisfiesExpression' }
    >,
    'typeAnnotation'
  >) {
    if (
      type.type !== 'TSTypeReference' ||
      type.typeName.type !== 'Identifier' ||
      !configs.has(type.typeName.name)
    )
      safeConstraint = false;
  }
  let expressionRoot = exp?.declaration;
  while (expressionRoot?.type === 'TSSatisfiesExpression') {
    checkConstraint(expressionRoot);
    expressionRoot = expressionRoot.expression;
  }
  if (
    expressionRoot?.type === 'CallExpression' &&
    expressionRoot.callee.type === 'Identifier' &&
    definitions.includes(expressionRoot.callee.name)
  ) {
    let arg = expressionRoot.arguments[0];
    while (arg?.type === 'TSSatisfiesExpression') {
      checkConstraint(arg);
      arg = arg.expression;
    }
    if (target && expressionRoot.arguments.length !== 1) return 'review';
    if (arg?.type !== 'ObjectExpression') return 'review';
    expressionRoot = arg;
  }
  if (expressionRoot?.type !== 'ObjectExpression') return 'review';
  let config: typeof expressionRoot = expressionRoot;
  for (const key of astro ? ['vite', 'plugins'] : ['plugins']) {
    if (config.properties.some((p) => p.type === 'SpreadElement' || p.computed)) return 'review';
    const matches = config.properties.filter(
      (p) =>
        p.type !== 'SpreadElement' &&
        ((p.key.type === 'Identifier' && p.key.name === key) ||
          (p.key.type === 'StringLiteral' && p.key.value === key)),
    );
    if (matches.length > 1) return 'review';
    const property = matches[0];
    if (target && (astro || frameworkPlugin) && !staticSettings(config, key))
      safeConstraint = false;
    // Only propose edits for a single literal export and direct calls to known
    // factories. A wrapper or spread could already register the plugin.
    if (
      target &&
      (key === 'plugins' || !property) &&
      !(astro && plugin) &&
      (!frameworkPlugin ||
        (frameworkBinding &&
          !plugin &&
          imports.filter((i) => i.source.value === frameworkPlugin).length === 1)) &&
      safeConstraint &&
      exp &&
      imports.length + 1 === body.length &&
      (plugin ||
        (!imports.some((i) => i.source.value === 'tenaoshi/vite-plugin') &&
          !source.includes('tenaoshiSourceStamping')))
    ) {
      const factories = new Map(
        imports.flatMap((i) =>
          i.importKind !== 'type' &&
          [
            ...(!frameworkPlugin && !astro
              ? ['@vitejs/plugin-react', '@vitejs/plugin-react-swc']
              : []),
            '@tailwindcss/vite',
            'vite-tsconfig-paths',
          ].includes(i.source.value)
            ? i.specifiers
                .filter((s) => s.type === 'ImportDefaultSpecifier')
                .map((s) => [s.local.name, i.source.value + '#default'] as const)
            : [],
        ),
      );
      if (frameworkBinding && frameworkPlugin)
        factories.set(
          frameworkBinding,
          frameworkPlugin +
            (frameworkPlugin === '@sveltejs/vite-plugin-svelte' ? '#svelte' : '#default'),
        );
      const list =
        property?.type === 'ObjectProperty' && property.value.type === 'ArrayExpression'
          ? property.value
          : undefined;
      const names = list?.elements.map((e) =>
        e?.type === 'CallExpression' && e.callee.type === 'Identifier' ? e.callee.name : undefined,
      );
      if (
        (!names ||
          new Set(names.map((name) => name && factories.get(name))).size === names.length) &&
        (!frameworkPlugin || names?.includes(frameworkBinding)) &&
        (!property ||
          list?.elements.every(
            (e) =>
              e?.type === 'CallExpression' &&
              e.callee.type === 'Identifier' &&
              factories.has(e.callee.name) &&
              (!(astro || frameworkPlugin) || !e.arguments.length),
          ))
      ) {
        const call = (plugin ?? 'tenaoshiSourceStamping') + '()';
        // Keep file directives (e.g. @ts-check) above all imports, but leave
        // JSDoc and next-line directives attached to the original statement.
        const comments = body[0].leadingComments ?? [];
        const headerEnd = comments.reduce(
          (end, comment, index) =>
            /^\s*@ts-(?:no)?check\b/.test(comment.value) ||
            (comment.type === 'CommentLine' && /^\/\s*<reference\s/i.test(comment.value))
              ? index + 1
              : end,
          0,
        );
        // An import before a reference disables it, and one after it can
        // detach a contextual type from the statement it describes.
        if (
          !plugin &&
          comments.slice(0, headerEnd).some(
            (c) =>
              (c.type === 'CommentLine'
                ? /^\/?\s*@ts-(?:ignore|expect-error)/.test(c.value)
                : /^[/*]*\s*@ts-(?:ignore|expect-error)/.test(
                    ('/*' + c.value)
                      .split(/[\r\n\u2028\u2029]/)
                      .at(-1)!
                      .trimStart(),
                  )) ||
              (c.type === 'CommentBlock' &&
                c.value.startsWith('*') &&
                /@(type|satisfies|typedef|template|param|returns?)\b/.test(c.value)),
          )
        )
          return 'review';
        const attached = comments
          .slice(headerEnd)
          .find(
            (comment) =>
              (comment.type === 'CommentBlock' && comment.value.startsWith('*')) ||
              /@ts-(?:ignore|expect-error)|disable-next-line|prettier-ignore|oxfmt-ignore/.test(
                comment.value,
              ),
          );
        target.insertion = {
          start: (list ?? config).start! + 1,
          text: list
            ? call + (list.elements.length ? ', ' : '')
            : key === 'vite'
              ? ' vite: { plugins: [' + call + '] },'
              : ' plugins: [' + call + '],',
          importAt: plugin ? undefined : (attached?.start ?? body[0].start!),
        };
      }
    }
    if (!property) return 'missing';
    if (
      property.type !== 'ObjectProperty' ||
      property.value.type !== (key === 'vite' ? 'ObjectExpression' : 'ArrayExpression')
    )
      return 'review';
    if (property.value.type === 'ObjectExpression') {
      config = property.value;
      continue;
    }
    if (property.value.type !== 'ArrayExpression') return 'review';
    const calls = property.value.elements;
    if (!calls.length) return 'missing';
    // Ordering is only evident for direct calls. A spread or wrapper could
    // hide another registration or run a source transform before stamping.
    const names = calls.map((entry) =>
      entry?.type === 'CallExpression' && entry.callee.type === 'Identifier'
        ? entry.callee.name
        : undefined,
    );
    const first = calls[0];
    if (
      !plugin ||
      names[0] !== plugin ||
      names.includes(undefined) ||
      names.lastIndexOf(plugin) !== 0 ||
      first?.type !== 'CallExpression' ||
      first.arguments.length
    )
      return 'review';
    if (
      frameworkPlugin &&
      (!frameworkBinding || names.filter((name) => name === frameworkBinding).length !== 1)
    )
      return 'review';
    return 'configured';
  }
  return 'review';
}

export function readProjectManifest(manifest: string): {
  dependencies: Record<string, unknown>;
  devCommand: unknown;
} {
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw new Error();
  return {
    dependencies: { ...pkg.dependencies, ...pkg.devDependencies },
    devCommand: pkg.scripts?.dev,
  };
}

export function diagnose(directory: string, target?: ViteTarget) {
  const root = resolve(directory);
  const manifest = join(root, 'package.json');
  if (!existsSync(manifest))
    return result('missing', 'Run doctor in the app directory containing package.json.');
  let deps;
  let dev;
  try {
    ({ dependencies: deps, devCommand: dev } = readProjectManifest(manifest));
  } catch {
    return result('review', 'Check that package.json is readable and contains a JSON object.');
  }
  const astro = !!deps.astro;
  if (deps.nuxt)
    return result(
      'review',
      'Nuxt: keep srcDir. Check vite.plugins, editor: false, an absolute projectRoot matching the CLI directory and the app:mounted hook. See scripts/dashboard/apps/nuxt. Run pnpm exec tenaoshi <app-port> separately.',
    );
  if (deps['@sveltejs/kit'])
    return result(
      'review',
      'SvelteKit: check editor: false before sveltekit(), app.html and the navigation hooks in +layout.svelte. See scripts/dashboard/apps/sveltekit. Run pnpm exec tenaoshi <app-port> separately.',
    );
  if (deps['@solidjs/start'])
    return result(
      'review',
      'SolidStart 2.2: check tenaoshiSourceStamping({ editor: false }) before solidStart() and the development hooks in entry-server.jsx and app.jsx. See scripts/dashboard/apps/solidstart. Run pnpm exec tenaoshi <app-port> separately.',
    );
  if (!deps.next && !astro && !deps.vite && !deps['vite-plus'])
    return result(
      'unsupported',
      'No supported setup detected. Run in a Vite, Astro or Next.js App Router app.',
    );
  if (deps.next) {
    const unreadable: string[] = [];
    const router = ['app', 'src/app'].some((dir) => {
      try {
        return statSync(join(root, dir), { throwIfNoEntry: false })?.isDirectory();
      } catch {
        unreadable.push(dir);
        return false;
      }
    });
    if (!router && unreadable.length)
      return result(
        'review',
        'Cannot inspect ' + unreadable.join(', ') + '. Check permissions and symbolic links.',
      );
    if (!router)
      return result(
        'unsupported',
        'Next.js needs an App Router app/ or src/app/ directory. Pages Router alone is unsupported.',
      );
  }
  if (!target?.beforeInstall) {
    const entry = deps.next ? 'tenaoshi/next-loader' : 'tenaoshi/vite-plugin';
    if (!deps.tenaoshi)
      return result('missing', 'Install Tenaoshi in this app with pnpm add -D tenaoshi');
    try {
      createRequire(manifest).resolve(entry);
    } catch {
      return result(
        'missing',
        'Cannot resolve ' +
          entry +
          '. Run pnpm install in the app and check the declared Tenaoshi version or local path.',
      );
    }
    const framework = deps.next ? 'next' : astro ? 'astro' : deps.vite ? 'vite' : 'vite-plus';
    try {
      createRequire(manifest).resolve(framework);
    } catch {
      return result('missing', 'Cannot resolve ' + framework + '. Run pnpm install in the app.');
    }
  }
  if (deps.next) {
    return result(
      'review',
      'Next.js App Router: check tenaoshi/next-loader, the layout and PreviewReady against examples/next-app. Check the startup banner for next dev --turbopack or use next dev --webpack. Run pnpm exec tenaoshi <app-port> separately.',
    );
  }
  const { frameworks } = detectProjectAdapters(root);
  const mixed = frameworks.includes('react') && frameworks.includes('solid');
  const frameworkPlugin = astro
    ? undefined
    : frameworks.includes('solid')
      ? 'vite-plugin-solid'
      : frameworks.includes('vue')
        ? '@vitejs/plugin-vue'
        : frameworks.includes('svelte')
          ? '@sveltejs/vite-plugin-svelte'
          : undefined;
  const base = astro ? 'astro.config.' : 'vite.config.';
  // Only certify commands known to use this directory. Quoting, shell
  // wrappers and positional roots can all change which file is loaded.
  const command = astro ? /^astro\s+dev$/ : /^(?:vite(?:\s+(?:dev|serve))?|vp\s+dev)$/;
  if (typeof dev === 'string' && !command.test(dev.trim()))
    return result(
      'review',
      'Check the dev script’s working directory and active config for tenaoshiSourceStamping().',
    );
  const extensions = ['mjs', 'js', 'ts', 'mts'];
  const legacy = ['cjs', 'cts'];
  if (!astro) extensions.push(...legacy);
  else if (legacy.some((ext) => existsSync(join(root, base + ext)))) {
    // The manifest range may span releases with different config support.
    let major;
    try {
      const file = createRequire(manifest).resolve('astro/package.json');
      major = Number.parseInt(JSON.parse(readFileSync(file, 'utf8')).version, 10);
    } catch {
      // A package may not export its manifest.
    }
    if (!major)
      return result(
        'review',
        'Check the installed Astro version and active config. Astro 6 and later ignore .cjs and .cts.',
      );
    if (major < 6) extensions.push(...legacy);
  }
  const configs = extensions
    .map((ext) => base + ext)
    .filter((file) => existsSync(join(root, file)));
  const hint =
    'Import { tenaoshiSourceStamping } from "tenaoshi/vite-plugin" and put tenaoshiSourceStamping() first in ' +
    (astro ? 'vite.plugins' : 'plugins') +
    (frameworkPlugin ? ', before the call from ' + frameworkPlugin + '.' : '.');
  if (astro && !configs.length && ['cjs', 'cts'].some((ext) => existsSync(join(root, base + ext))))
    return result(
      'review',
      'Check your Astro version. For Astro 6 or later, migrate the CommonJS config to astro.config.mjs and check vite.plugins.',
    );
  if (!configs.length) return result('missing', 'No ' + base + '* found. ' + hint);
  if (configs.length > 1)
    return result('review', 'Multiple configs found. Check the active file. ' + hint);
  const file = configs[0];
  let status;
  try {
    const source = readFileSync(join(root, file), 'utf8');
    const eligible =
      target &&
      frameworks.length === 1 &&
      (astro || deps.react || (frameworkPlugin && deps[frameworkPlugin])) &&
      !legacy.some((ext) => file.endsWith('.' + ext));
    if (eligible) Object.assign(target, { file, source, astro, frameworkPlugin });
    status = inspectConfig(source, astro, eligible ? target : undefined, frameworkPlugin);
  } catch {
    return result('review', 'Cannot parse ' + file + '. Check its syntax and permissions.');
  }
  if (mixed)
    return result(
      'review',
      'React and Solid detected. Check each file’s @jsxImportSource or the jsxFramework default in tenaoshi.config.json. ' +
        hint,
    );
  if (status === 'configured')
    return result(
      status,
      file + ': found the plugin. Start the dev server and open the printed Editor URL.',
    );
  if (status === 'missing')
    return result(status, file + ': missing plugin list or empty list. ' + hint);
  return result(
    'review',
    file +
      ': check aliases, wrappers, duplicates and editor options manually. Only add the plugin if absent. ' +
      hint,
  );
}
