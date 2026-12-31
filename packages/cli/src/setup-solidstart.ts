import { parse } from '@babel/parser';
import type { SetupFiles } from './framework-setup.js';
import { insert, requireStatic } from './static-config.js';
import { serverPlugin } from './setup-vite-server.js';

const stamp = " {...(import.meta.env.DEV ? { 'data-tenaoshi-defer': '' } : {})}";
const imports = `import { useLocation as tenaoshiLocation, useBeforeLeave as tenaoshiBefore } from '@solidjs/router';
import { createEffect as tenaoshiEffect, on as tenaoshiOn } from 'solid-js';
`;
const navigation = `
  if (import.meta.env.DEV) {
    const location = tenaoshiLocation();
    tenaoshiBefore(() => window.dispatchEvent(new Event('tenaoshi:navigate')));
    tenaoshiEffect(tenaoshiOn(() => location.pathname, (_, previous) => {
      Object.assign(window, { __tenaoshiHydrated: true });
      window.dispatchEvent(new Event(previous ? 'tenaoshi:navigated' : 'tenaoshi:hydrated'));
    }));
  }
`;
function program(source: string) {
  const tree = parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'] }).program;
  requireStatic(!tree.interpreter && !tree.directives.length);
  return tree.body;
}
export function solidStartSetup(files: SetupFiles) {
  const { read, write, only } = files;
  const { root, configured } = serverPlugin(files, 'solidStart', '@solidjs/start/config');
  const file = (name: string) => only(['jsx', 'tsx'].map((ext) => root + '/' + name + '.' + ext));
  const entry = file('entry-server');
  const app = file('app');
  const server = read(entry);
  const src = read(app);
  if (configured) {
    requireStatic(server.includes(stamp) && src.includes(navigation) && src.includes(imports));
    return;
  }
  requireStatic(!/tenaoshi/i.test(src + server));
  const start = program(server).find((n) => n.type === 'ExportDefaultDeclaration')?.declaration;
  requireStatic(
    start?.type === 'CallExpression' &&
      start.callee.type === 'Identifier' &&
      start.callee.name === 'createHandler',
  );
  const render = start.arguments[0];
  requireStatic(render?.type === 'ArrowFunctionExpression' && render.body.type === 'JSXElement');
  const tag = render.body.openingElement;
  requireStatic(
    tag.name.type === 'JSXIdentifier' &&
      tag.name.name === 'StartServer' &&
      tag.attributes.length === 1,
  );
  const doc = tag.attributes[0];
  requireStatic(
    doc.type === 'JSXAttribute' &&
      doc.name.name === 'document' &&
      doc.value?.type === 'JSXExpressionContainer',
  );
  const fn = doc.value.expression;
  requireStatic(fn.type === 'ArrowFunctionExpression' && fn.body.type === 'JSXElement');
  const html = fn.body.openingElement;
  requireStatic(
    html.name.type === 'JSXIdentifier' &&
      html.name.name === 'html' &&
      !html.selfClosing &&
      html.attributes.every((a) => a.type === 'JSXAttribute'),
  );
  const body = program(src);
  const main = body.find((n) => n.type === 'ExportDefaultDeclaration')?.declaration;
  requireStatic(main?.type === 'FunctionDeclaration');
  const result = main.body.body.at(-1);
  requireStatic(result?.type === 'ReturnStatement' && result.argument?.type === 'JSXElement');
  const router = result.argument.openingElement;
  requireStatic(
    router.name.type === 'JSXIdentifier' &&
      router.name.name === 'Router' &&
      !router.attributes.some((a) => a.type === 'JSXSpreadAttribute'),
  );
  const roots = router.attributes.filter(
    (a) => a.type === 'JSXAttribute' && a.name.name === 'root',
  );
  const prop = roots[0];
  requireStatic(
    roots.length === 1 &&
      prop.type === 'JSXAttribute' &&
      prop.value?.type === 'JSXExpressionContainer' &&
      prop.value.expression.type === 'Identifier',
  );
  const id = prop.value.expression.name;
  const layout = body.find((n) => n.type === 'FunctionDeclaration' && n.id?.name === id);
  requireStatic(layout?.type === 'FunctionDeclaration' && !layout.body.directives.length);
  const next = imports + insert(src, [[layout.body.start! + 1, navigation]]);
  const ssr = insert(server, [[html.end! - 1, stamp]]);
  program(next);
  program(ssr);
  write(app, next);
  write(entry, ssr);
}
