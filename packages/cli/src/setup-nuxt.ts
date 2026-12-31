import type { SetupFiles } from './framework-setup.js';
import {
  configObject,
  entries,
  insert,
  requireStatic,
  type ConfigObject,
} from './static-config.js';

const client = `export default defineNuxtPlugin((app) => {
  if (!import.meta.dev) return;
  app.hook('app:mounted', () => {
    Object.assign(window, { __tenaoshiHydrated: true });
    window.dispatchEvent(new Event('tenaoshi:hydrated'));
  });
});
`;
const vite =
  "tenaoshiSourceStamping({ editor: false, projectRoot: tenaoshiPath(new URL('.', import.meta.url)) })";
const defer = "...(process.env.NODE_ENV === 'development' ? { 'data-tenaoshi-defer': '' } : {})";

export function nuxtSetup({ read, only, write, inputs }: SetupFiles) {
  const file = only(['ts', 'js', 'mjs', 'mts'].map((ext) => 'nuxt.config.' + ext));
  const code = read(file);
  const config = configObject(code, 'defineNuxtConfig');
  const props = entries(config);
  const dir = props.get('srcDir');
  requireStatic(!dir || dir.type === 'StringLiteral');
  const source = (dir?.value ?? 'app').replace(/\/$/, '');
  requireStatic(['app', 'src', '.'].includes(source));
  const root = source === '.' ? '' : source + '/';
  requireStatic(read(root + 'app.vue') || read(root + 'pages/index.vue'));
  const plugin = root + 'tenaoshi.client.js';
  const previous = read(plugin);
  if (
    previous === client &&
    code.includes(vite) &&
    code.includes(defer) &&
    code.includes('~/tenaoshi.client')
  )
    return;
  requireStatic(
    !inputs.get(plugin)!.exists &&
      !/tenaoshi/i.test(code) &&
      !props.has('extends') &&
      !props.has('rootDir') &&
      !props.has('alias'),
  );
  const edits: [number, string][] = [];
  function add(object: ConfigObject, path: string[], value: string, array: boolean) {
    const [key, ...rest] = path;
    const child = entries(object).get(key);
    if (!child) {
      const nested = rest.reduceRight(
        (v, k) => '{ ' + k + ': ' + v + ' }',
        array ? '[' + value + ']' : '{ ' + value + ' }',
      );
      edits.push([object.start! + 1, key + ': ' + nested + ', ']);
    } else if (rest.length) {
      requireStatic(child.type === 'ObjectExpression');
      add(child, rest, value, array);
    } else {
      if (array)
        requireStatic(
          child.type === 'ArrayExpression' &&
            child.elements.every((e) => e && e.type !== 'SpreadElement'),
        );
      else {
        requireStatic(child.type === 'ObjectExpression');
        entries(child);
      }
      edits.push([child.start! + 1, value + ', ']);
    }
  }
  add(config, ['vite', 'plugins'], vite, true);
  add(config, ['app', 'head', 'htmlAttrs'], defer, false);
  add(
    config,
    ['plugins'],
    "...(process.env.NODE_ENV === 'development' ? ['~/tenaoshi.client'] : [])",
    true,
  );
  const next =
    "import { fileURLToPath as tenaoshiPath } from 'node:url';\nimport { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';\n" +
    insert(code, edits);
  configObject(next, 'defineNuxtConfig');
  write(file, next);
  write(plugin, client);
}
