import { parse } from '@babel/parser';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

type Status = 'configured' | 'missing' | 'unsupported' | 'review';

function result(status: Status, message: string) {
  return { status, message };
}

// Only accept the documented static plugin list. Never load project code.
function inspectConfig(source: string, astro: boolean) {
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
  const definitions = (astro ? ['astro/config'] : ['vite', 'vite-plus']).map((name) =>
    imported(name, 'defineConfig'),
  );
  const exp = body.find((node) => node.type === 'ExportDefaultDeclaration');
  let config = exp?.declaration;
  if (
    config?.type === 'CallExpression' &&
    config.callee.type === 'Identifier' &&
    definitions.includes(config.callee.name)
  ) {
    const arg = config.arguments[0];
    if (arg?.type !== 'ObjectExpression') return 'review';
    config = arg;
  }
  for (const key of astro ? ['vite', 'plugins'] : ['plugins']) {
    if (config?.type !== 'ObjectExpression') return 'review';
    if (config.properties.some((p) => p.type === 'SpreadElement' || p.computed)) return 'review';
    const matches = config.properties.filter(
      (p) =>
        p.type !== 'SpreadElement' &&
        ((p.key.type === 'Identifier' && p.key.name === key) ||
          (p.key.type === 'StringLiteral' && p.key.value === key)),
    );
    if (matches.length > 1) return 'review';
    const property = matches[0];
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
    for (const entry of property.value.elements) {
      if (
        entry?.type === 'CallExpression' &&
        entry.callee.type === 'Identifier' &&
        entry.callee.name === plugin
      ) {
        return entry.arguments.length === 0 ? 'configured' : 'review';
      }
    }
    return property.value.elements.length ? 'review' : 'missing';
  }
  return 'review';
}

export function diagnose(directory: string) {
  const root = resolve(directory);
  const manifest = join(root, 'package.json');
  if (!existsSync(manifest))
    return result('missing', 'Run doctor in the app directory containing package.json.');
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw new Error();
  } catch {
    return result('review', 'Check that package.json is readable and contains a JSON object.');
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const astro = !!deps.astro;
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
  const entry = deps.next ? 'tenaoshi/next-loader' : 'tenaoshi/vite-plugin';
  if (!deps.tenaoshi)
    return result(
      'missing',
      'Add the local archive in this app: pnpm add -D /absolute/path/to/tenaoshi-0.1.0.tgz (use the actual packed filename).',
    );
  try {
    createRequire(manifest).resolve(entry);
  } catch {
    return result(
      'missing',
      'Cannot resolve ' + entry + '. Check the archive path and run pnpm install in the app.',
    );
  }
  const framework = deps.next ? 'next' : astro ? 'astro' : deps.vite ? 'vite' : 'vite-plus';
  try {
    createRequire(manifest).resolve(framework);
  } catch {
    return result('missing', 'Cannot resolve ' + framework + '. Run pnpm install in the app.');
  }
  if (deps.next) {
    return result(
      'review',
      'Next.js App Router: check tenaoshi/next-loader, the layout and PreviewReady against examples/next-app. Use next dev --webpack and pnpm exec tenaoshi <app-port>.',
    );
  }
  const base = astro ? 'astro.config.' : 'vite.config.';
  // Only certify commands known to use this directory. Quoting, shell
  // wrappers and positional roots can all change which file is loaded.
  const dev = pkg.scripts?.dev;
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
    'Import { tenaoshiSourceStamping } from "tenaoshi/vite-plugin" and add tenaoshiSourceStamping() to ' +
    (astro ? 'vite.plugins' : 'plugins') +
    '.';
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
    status = inspectConfig(readFileSync(join(root, file), 'utf8'), astro);
  } catch {
    return result('review', 'Cannot parse ' + file + '. Check its syntax and permissions.');
  }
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
      ': check the active plugins for tenaoshiSourceStamping(), including aliases, wrappers and editor options. Only add it if absent.',
  );
}
