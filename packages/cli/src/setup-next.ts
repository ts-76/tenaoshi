import { parse } from '@babel/parser';
import type { SetupFiles } from './framework-setup.js';
import { entries, insert, requireStatic } from './static-config.js';

const ready = `'use client';
import { useEffect } from 'react';
export default function TenaoshiPreviewReady() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return;
    Object.assign(window, { __tenaoshiHydrated: true });
    window.dispatchEvent(new Event('tenaoshi:hydrated'));
  }, []);
  return null;
}
`;

export function nextSetup({ read, write, only, inputs }: SetupFiles) {
  const layout = only(
    ['app', 'src/app'].flatMap((dir) => ['jsx', 'tsx', 'js'].map((ext) => dir + '/layout.' + ext)),
  );
  const config = only(['js', 'mjs', 'ts'].map((ext) => 'next.config.' + ext));
  const src = read(layout);
  const code = read(config);
  const client = layout.replace(/layout\.\w+$/, 'tenaoshi-preview-ready.jsx');
  const previous = read(client);
  const dev = "process.env.NODE_ENV === 'development'";
  const stamp = ' data-tenaoshi-defer={' + dev + " ? '' : undefined}";
  const signal = '{' + dev + ' && <TenaoshiPreviewReady />}';
  if (
    previous === ready &&
    code.includes('tenaoshi/next-loader') &&
    src.includes(stamp) &&
    src.includes(signal)
  )
    return;
  requireStatic(!inputs.get(client)!.exists && !/tenaoshi/i.test(src + code));
  const program = parse(code, { sourceType: 'unambiguous', plugins: ['typescript'] }).program;
  const statement = program.body.at(-1);
  const cjs =
    statement?.type === 'ExpressionStatement' &&
    statement.expression.type === 'AssignmentExpression' &&
    statement.expression.operator === '=' &&
    code.slice(statement.expression.left.start!, statement.expression.left.end!) ===
      'module.exports';
  const object =
    cjs && statement.expression.type === 'AssignmentExpression'
      ? statement.expression.right
      : statement?.type === 'ExportDefaultDeclaration'
        ? statement.declaration
        : null;
  requireStatic(
    object?.type === 'ObjectExpression' &&
      program.body.slice(0, -1).every((n) => n.type === 'ImportDeclaration'),
  );
  const props = entries(object);
  requireStatic(!props.has('webpack') && !props.has('experimental'));
  const turbo = props.get('turbopack');
  requireStatic(!turbo || turbo.type === 'ObjectExpression');
  const rules = turbo && entries(turbo).get('rules');
  requireStatic(!rules || rules.type === 'ObjectExpression');
  if (rules)
    for (const key of entries(rules).keys()) requireStatic(/^\*\.(?:svg|png|txt|md)$/.test(key));
  const loader = cjs
    ? "require.resolve('tenaoshi/next-loader')"
    : "tenaoshiRequire.resolve('tenaoshi/next-loader')";
  const start = object.start! + 1;
  const rule =
    "'*.{js,jsx,tsx}': { condition: { all: ['development', { not: 'foreign' }] }, loaders: [" +
    loader +
    '] },';
  const edits: [number, string][] = [];
  if (config.endsWith('.ts')) edits.push([object.end!, " satisfies import('next').NextConfig"]);
  if (rules) edits.push([rules.start! + 1, rule]);
  else if (turbo) edits.push([turbo.start! + 1, 'rules: {' + rule + '},']);
  else edits.push([start, 'turbopack: { rules: {' + rule + '} },']);
  const configText =
    (cjs
      ? ''
      : "import { createRequire as createTenaoshiRequire } from 'node:module';\nconst tenaoshiRequire = createTenaoshiRequire(import.meta.url);\n") +
    insert(code, [
      ...edits,
      [
        start,
        `
  webpack(config, { dev }) {
    if (dev) config.module.rules.push({
      test: /\\.(?:jsx?|tsx)$/, include: process.cwd(), enforce: 'pre',
      exclude: /[\\\\/](node_modules|\\.next)[\\\\/]/, loader: ${loader},
    });
    return config;
  },
`,
      ],
    ]);
  const options = { sourceType: 'module', plugins: ['jsx', 'typescript'] } as const;
  const tree = (source: string) =>
    parse(source, { ...options, plugins: [...options.plugins] }).program;
  const page = tree(src);
  requireStatic(!page.directives.length && !page.interpreter);
  const fn = page.body.find((n) => n.type === 'ExportDefaultDeclaration')?.declaration;
  requireStatic(fn?.type === 'FunctionDeclaration');
  const html = fn.body.body.at(-1);
  requireStatic(html?.type === 'ReturnStatement' && html.argument?.type === 'JSXElement');
  const opening = html.argument.openingElement;
  requireStatic(
    opening.name.type === 'JSXIdentifier' &&
      opening.name.name === 'html' &&
      !opening.attributes.some((attr) => attr.type === 'JSXSpreadAttribute'),
  );
  const bodies = html.argument.children.filter(
    (n) =>
      n.type === 'JSXElement' &&
      n.openingElement.name.type === 'JSXIdentifier' &&
      n.openingElement.name.name === 'body',
  );
  const body = bodies[0];
  requireStatic(bodies.length === 1 && body.type === 'JSXElement' && body.closingElement);
  const pos = body.closingElement.start!;
  const next =
    "import TenaoshiPreviewReady from './tenaoshi-preview-ready';\n" +
    src.slice(0, opening.end! - 1) +
    stamp +
    src.slice(opening.end! - 1, pos) +
    signal +
    src.slice(pos);
  tree(next);
  tree(configText);
  write(config, configText);
  write(layout, next);
  write(client, ready);
}
