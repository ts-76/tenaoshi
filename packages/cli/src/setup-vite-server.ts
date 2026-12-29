import { parse } from '@babel/parser';
import type { SetupFiles } from './framework-setup.js';
import { configObject, entries, insert, requireStatic } from './static-config.js';

export function serverPlugin({ read, only, write }: SetupFiles, plugin: string, specifier: string) {
  const file = only(['ts', 'js', 'mjs', 'mts'].map((ext) => 'vite.config.' + ext));
  const code = read(file);
  const props = entries(configObject(code, 'defineConfig'));
  requireStatic(!props.has('root'));
  const plugins = props.get('plugins');
  requireStatic(
    plugins?.type === 'ArrayExpression' &&
      plugins.elements.every((n) => n?.type === 'CallExpression' && n.callee.type === 'Identifier'),
  );
  const tree = parse(code, { sourceType: 'module', plugins: ['typescript'] }).program;
  const named = tree.body.some(
    (n) =>
      n.type === 'ImportDeclaration' &&
      n.source.value === specifier &&
      n.specifiers.some(
        (s) =>
          s.type === 'ImportSpecifier' &&
          s.imported.type === 'Identifier' &&
          s.imported.name === plugin &&
          s.local.name === plugin,
      ),
  );
  requireStatic(named);
  const matches = plugins.elements.filter(
    (n) =>
      n?.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === plugin,
  );
  const call = matches[0];
  requireStatic(
    matches.length === 1 && call?.type === 'CallExpression' && call.arguments.length <= 1,
  );
  const options = call.arguments[0];
  requireStatic(!options || options.type === 'ObjectExpression');
  const app = options && entries(options).get('appRoot');
  requireStatic(!app || app.type === 'StringLiteral');
  const root = app?.value ?? 'src';
  requireStatic(/^[\w-]+(?:\/[\w-]+)*$/.test(root));
  const registration =
    'tenaoshiSourceStamping({ editor: false' +
    (app ? ', solidStartAppRoot: ' + JSON.stringify(root) : '') +
    ' })';
  const configured = code.includes(registration) && code.includes("from 'tenaoshi/vite-plugin'");
  if (!configured) {
    requireStatic(!/tenaoshi/i.test(code));
    const next =
      "import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';\n" +
      insert(code, [[plugins.start! + 1, registration + ', ']]);
    configObject(next, 'defineConfig');
    write(file, next);
  }
  return { configured, root };
}
