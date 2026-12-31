#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { migrationPatch, read, runAudit, sources } from './cli.mjs';
import {
  suggestTokenDraft,
  exportProject,
  buildTheme,
  analyzeTokens,
  discoverTokens,
  organizeTokens,
  componentCatalog,
  publicDesignSystemSite,
  restoreProject,
  exportTokens,
  generateTokenPackage,
  generateReactPackage,
  generateFrameworkPackage,
  migrateTokenReferences,
  migrateComponentProps,
} from './dist/index.js';

const scans = new Map([
  ['discover', discoverTokens],
  ['analyze', analyzeTokens],
  ['organize', organizeTokens],
]);
const formats = [
  'css',
  'dtcg',
  'typescript',
  'figma',
  'tailwind',
  'tailwind3',
  'shadcn',
  'audit',
  'catalog',
  'html',
  'site',
  'package',
  'react',
  'vue',
  'svelte',
];
const usage =
  `tenaoshi-design <command> [directory] [options]
  discover | analyze | organize    JSON candidates, analysis or token plan
  init [--color "#2255aa"] [--out new-file]   Project JSON from repeated values or a brand color
  components [--json]             Component catalog
  audit [--rules file] [--json]   Token audit and snapshots
  ci [--rules file] [--compare-ci base.json] [--json]      Combined checks (see ci --help)
  migrate --vars file [--jsx] [--json]   CSS variables, optionally JSX and TSX styles
  migrate --props file [--json]          Component props and variants
  export --project file --format format --out new-directory [--component Name ...]
Formats: ` +
  formats.join(', ') +
  '\nInit prints JSON by default. Use --out to create a file without overwriting an existing draft.\nMigrations print a patch or JSON. Export creates a new directory.';

const string = { type: 'string' };
function migrate(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { vars: string, props: string, jsx: { type: 'boolean' }, json: { type: 'boolean' } },
  });
  if (
    positionals.length > 1 ||
    (values.vars !== undefined) === (values.props !== undefined) ||
    (values.jsx && !values.vars)
  )
    throw Error('Choose --vars or --props. Only --vars accepts --jsx.');
  const rule = JSON.parse(read(values.vars ?? values.props));
  const moduleFiles = values.props ? new Set() : undefined;
  const files = [...sources(resolve(positionals[0] ?? '.'), moduleFiles)]
    .filter(({ file }) =>
      values.props
        ? /\.[jt]sx$/i.test(file)
        : /\.css$/i.test(file) || (values.jsx && /\.[jt]sx$/i.test(file)),
    )
    .map(({ file, code }) => ({ file, css: code }));
  const result = values.props
    ? migrateComponentProps(files, rule, { moduleFiles })
    : migrateTokenReferences(files, rule, { jsx: values.jsx });
  if (values.json) console.log(JSON.stringify(result, null, 2));
  else process.stdout.write(migrationPatch(files, result.files));
}

function init(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { color: string, out: string },
  });
  if (positionals.length > 1) throw Error('Expected at most one source directory.');
  if (values.out === '') throw Error('Expected a new file path for --out.');
  const plan = organizeTokens(sources(resolve(positionals[0] ?? '.')), { maxOccurrences: 20000 });
  if (plan.skipped || plan.limited) throw Error('Project creation requires a complete scan.');
  const draft =
    values.color === undefined ? suggestTokenDraft(plan) : buildTheme(plan, [], values.color);
  if (!draft.length) throw Error('No repeated values. Supply --color with a six-digit hex color.');
  const content = exportProject(plan, draft).content;
  if (values.out === undefined) {
    process.stdout.write(content);
    return;
  }
  try {
    writeFileSync(values.out, content, { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('Output already exists. Choose a new file for --out.');
    throw error;
  }
}

function exportFiles(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      project: string,
      format: string,
      out: string,
      component: { type: 'string', multiple: true },
    },
  });
  const { format, out, component: components } = values;
  if (
    positionals.length > 1 ||
    !formats.includes(format) ||
    !values.project ||
    !out ||
    (components && !['vue', 'svelte', 'react'].includes(format))
  )
    throw Error('Invalid export arguments. See tenaoshi-design --help.');
  const inputs = [...sources(resolve(positionals[0] ?? '.'))];
  const plan = organizeTokens(inputs, { maxOccurrences: 20000 });
  if (plan.skipped || plan.limited) throw Error('Export requires a complete scan.');
  const project = restoreProject(plan, read(values.project));
  const { tokens, policy } = project;
  function generate() {
    switch (format) {
      case 'site':
        return publicDesignSystemSite(plan, tokens, componentCatalog(inputs), {
          brand: project.brands?.active,
        });
      case 'package':
        return generateTokenPackage(plan, tokens);
      case 'react':
        return generateReactPackage(plan, tokens, inputs, { components });
      case 'vue':
      case 'svelte':
        return generateFrameworkPackage(format, plan, tokens, inputs, { components });
      default: {
        const files = exportTokens(plan, tokens, format);
        if (format === 'audit' && policy)
          files[0].content =
            JSON.stringify({ ...JSON.parse(files[0].content), policy }, null, 2) + '\n';
        return files;
      }
    }
  }
  const files = generate();
  // Refuse to merge into an existing directory.
  const root = resolve(out);
  try {
    mkdirSync(root);
  } catch (error) {
    if (error.code === 'EEXIST')
      throw Error(
        'Output already exists. Choose a new directory for --out (for example, --out generated-next).',
      );
    throw error;
  }
  for (const { name, content } of files) {
    const path = resolve(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, { flag: 'wx' });
  }
  console.log(JSON.stringify({ format, files: files.map((f) => f.name) }));
}

function main([command, ...args]) {
  if (!command || ['--help', '-h', 'help'].includes(command)) {
    console.log(usage);
    return 0;
  }
  if (['audit', 'ci', 'components'].includes(command)) return runAudit(args, command);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage);
    return 0;
  }
  if (command === 'init') {
    init(args);
    return 0;
  }
  if (command === 'migrate') {
    migrate(args);
    return 0;
  }
  if (command === 'export') {
    exportFiles(args);
    return 0;
  }
  const scan = scans.get(command);
  if (!scan) throw Error('Unknown command. See tenaoshi-design --help.');
  const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
  if (positionals.length > 1) throw Error('Expected at most one source directory.');
  const result = scan(sources(resolve(positionals[0] ?? '.')), { maxOccurrences: 20000 });
  console.log(JSON.stringify(result, null, 2));
  return result.skipped || result.limited ? 2 : 0;
}
try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
