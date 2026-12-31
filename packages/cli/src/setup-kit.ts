import { parse } from '@babel/parser';
import { configObject, entries, requireStatic, insert } from './static-config.js';
import type { SetupFiles } from './framework-setup.js';
import { serverPlugin } from './setup-vite-server.js';

const navigation = `
  import { dev as tenaoshiDev } from '$app/environment';
  import { afterNavigate as tenaoshiAfter, beforeNavigate as tenaoshiBefore } from '$app/navigation';
  if (tenaoshiDev) {
    tenaoshiBefore(() => window.dispatchEvent(new Event('tenaoshi:navigate')));
    tenaoshiAfter(({ from }) => {
      Object.assign(window, { __tenaoshiHydrated: true });
      window.dispatchEvent(new Event(from ? 'tenaoshi:navigated' : 'tenaoshi:hydrated'));
    });
  }
`;

export function kitSetup(files: SetupFiles) {
  const { read, write, inputs, only } = files;
  const { configured } = serverPlugin(files, 'sveltekit', '@sveltejs/kit/vite');
  const config = read(only(['svelte.config.js', 'svelte.config.ts', 'svelte.config.mjs']));
  const kit = entries(configObject(config, 'defineConfig')).get('kit');
  requireStatic(!kit || (kit.type === 'ObjectExpression' && !entries(kit).has('files')));
  const html = read('src/app.html');
  const tags = html.match(/<html(?:\s+lang="[-\w]+")?\s*>/g);
  requireStatic(
    tags?.length === 1 && html.includes('%sveltekit.body%') && html.includes('%sveltekit.head%'),
  );
  const layout = 'src/routes/+layout.svelte';
  const src = read(layout);
  // Kit resolves a bare file or directory index ahead of the sibling .js/.ts.
  // Reading the absent path also includes it in approval revalidation.
  const entry = 'src/hooks.server';
  read(entry);
  requireStatic(!inputs.get(entry)!.exists);
  const js = 'src/hooks.server.js';
  const ts = 'src/hooks.server.ts';
  read(js);
  read(ts);
  requireStatic(!inputs.get(js)!.exists || !inputs.get(ts)!.exists);
  const path = inputs.get(ts)!.exists ? ts : js;
  const hook = read(path);
  if (configured) {
    requireStatic(src.includes(navigation) && hook.includes('data-tenaoshi-defer'));
    return;
  }
  requireStatic(!/tenaoshi/i.test(src + hook + html) && src.includes('{@render children()}'));
  const script = src.match(/^\s*<script(?: lang="ts")?>/);
  requireStatic(script && src.match(/<script/g)?.length === 1);
  const body = src.slice(script[0].length, src.indexOf('</script>'));
  const parseModule = (code: string) =>
    parse(code, { sourceType: 'module', plugins: ['typescript'] }).program;
  parseModule(navigation + body);
  write(layout, insert(src, [[script[0].length, navigation]]));
  const program = parseModule(hook);
  requireStatic(!program.directives.length && !program.interpreter);
  let existing = false;
  let next = hook;
  for (const n of program.body) {
    if (n.type === 'ImportDeclaration') continue;
    requireStatic(
      n.type === 'ExportNamedDeclaration' &&
        n.declaration?.type === 'VariableDeclaration' &&
        n.declaration.kind === 'const' &&
        n.declaration.declarations.length === 1,
    );
    const variable = n.declaration.declarations[0];
    requireStatic(
      variable.id.type === 'Identifier' &&
        variable.id.name === 'handle' &&
        variable.init?.type === 'ArrowFunctionExpression',
    );
    requireStatic(hook.match(/\bhandle\b/g)?.length === 1);
    existing = true;
    next =
      hook.slice(0, n.start!) +
      hook.slice(n.declaration.start!, variable.id.start!) +
      'tenaoshiOriginal' +
      hook.slice(variable.id.start! + 'handle'.length);
  }
  const markup = JSON.stringify(tags[0]);
  const stamped = JSON.stringify(tags[0].replace('>', ' data-tenaoshi-defer>'));
  const handleType = "import('@sveltejs/kit').Handle";
  const declaration =
    path === ts
      ? 'const tenaoshiHandle: ' + handleType
      : '/** @type {' + handleType + '} */\nconst tenaoshiHandle';
  next =
    "import { dev as tenaoshiDev } from '$app/environment';\n" +
    (existing ? "import { sequence as tenaoshiSequence } from '@sveltejs/kit/hooks';\n" : '') +
    next +
    `
${declaration} = ({event,resolve}) => tenaoshiDev
  ? resolve(event,{transformPageChunk:({html})=>html.replace(${markup},${stamped})})
  : resolve(event);
export const handle = ${existing ? 'tenaoshiSequence(tenaoshiOriginal, tenaoshiHandle)' : 'tenaoshiHandle'};
`;
  parseModule(next);
  write(path, next);
}
