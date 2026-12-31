import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { setup } from '../../packages/cli/src/setup.js';
import { frameworkPlan } from '../../packages/cli/src/framework-setup.js';
import { applyInitFiles } from '../../packages/cli/src/init-files.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { force: true, recursive: true })));
function fixture(dep: string, files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'tenaoshi-framework-'));
  roots.push(root);
  const write = (file: string, code: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), code);
  };
  write(
    'package.json',
    JSON.stringify({ dependencies: { [dep]: dep === '@solidjs/start' ? '2.2.6' : '*' } }),
  );
  for (const [file, code] of Object.entries(files)) write(file, code);
  return { root, write, read: (file: string) => readFileSync(join(root, file), 'utf8') };
}

async function exercise(dep: string, files: Record<string, string>) {
  const f = fixture(dep, files);
  f.write(
    'node_modules/tenaoshi/' + (dep === 'next' ? 'next-loader' : 'vite-plugin') + '.js',
    'throw Error("must only resolve")',
  );
  const plan = frameworkPlan(f.root)!;
  const before = () => {
    for (const [file, src] of Object.entries(files)) expect(f.read(file)).toBe(src);
  };
  const preview = setup(f.root);
  expect(preview.message).toContain(plan.hash);
  before();
  await expect(
    applyInitFiles(
      plan.changes,
      () => {},
      async () => {
        throw Error('install failed');
      },
    ),
  ).rejects.toThrow('install failed');
  before();
  for (const { before: file } of plan.changes)
    if (!file.exists) expect(existsSync(file.path)).toBe(false);
  const last = Object.keys(files).at(-1)!;
  const approval = frameworkPlan(f.root)!.hash;
  f.write(last, files[last] + ' ');
  expect(setup(f.root, approval).ok).toBe(false);
  expect(f.read(last)).toBe(files[last] + ' ');
  f.write(last, files[last]);
  before();
  expect(setup(f.root, frameworkPlan(f.root)!.hash).ok).toBe(true);
  expect(setup(f.root).message).toContain('already present');
  for (const { before: file, bytes } of plan.changes)
    expect(readFileSync(file.path)).toEqual(bytes);
  return f;
}
const layout =
  'export default function Layout({children}){return <html lang="en"><body>{children}</body></html>}';
test.each([
  ['next', 'next-loader', { 'next.config.js': 'module.exports = {};', 'app/layout.jsx': layout }],
  [
    'nuxt',
    'vite-plugin',
    {
      'nuxt.config.ts': 'export default defineNuxtConfig({})',
      'app/app.vue': '<template>Home</template>',
    },
  ],
] as const)('standalone %s setup requires a resolvable %s at apply', (dep, entry, files) => {
  const f = fixture(dep, files);
  const plan = frameworkPlan(f.root)!;
  expect(setup(f.root).message).toContain(plan.hash);
  expect(setup(f.root, plan.hash)).toMatchObject({
    ok: false,
    message: expect.stringContaining('tenaoshi/' + entry),
  });
  for (const [file, code] of Object.entries(files)) expect(f.read(file)).toBe(code);
  for (const { before } of plan.changes)
    if (!before.exists) expect(existsSync(before.path)).toBe(false);
});
test.each(['app', 'src/app'])(
  'Next keeps %s server layout and client signal separate',
  async (root) => {
    const f = await exercise('next', {
      'next.config.js':
        "module.exports = {reactStrictMode:true,turbopack:{rules:{'*.svg':{loaders:['svg']}}}}",
      [root + '/layout.tsx']: layout,
    });
    expect(f.read('next.config.js')).toContain('reactStrictMode:true');
    expect(f.read(root + '/layout.tsx')).toContain('{children}');
    expect(f.read(root + '/tenaoshi-preview-ready.jsx')).toContain("'use client'");
  },
);
test('refuses dynamic Next configuration and symlinked layout roots without evaluating code', () => {
  const f = fixture('next', {
    'next.config.js': "throw Error('never execute'); module.exports = makeConfig()",
    'app/layout.jsx': layout,
  });
  expect(setup(f.root).ok).toBe(false);
  f.write('next.config.js', 'module.exports = {}');
  symlinkSync(join(f.root, 'app'), join(f.root, 'src'));
  expect(setup(f.root).ok).toBe(false);
  expect(f.read('app/layout.jsx')).toBe(layout);
});

test.each(['app', 'src/', '.'])(
  'Nuxt keeps the project root and %s plugin distinct',
  async (dir) => {
    const root = dir === '.' ? '' : dir.replace(/\/$/, '') + '/';
    const f = await exercise('nuxt', {
      'nuxt.config.ts':
        'export default defineNuxtConfig({srcDir:' +
        JSON.stringify(dir) +
        ",nitro:{preset:'node-server'}, vite:{plugins:[custom()]}})",
      [root + 'app.vue']: '<template><NuxtPage/></template>',
    });
    expect(f.read('nuxt.config.ts')).toContain("nitro:{preset:'node-server'}");
    expect(f.read('nuxt.config.ts')).toContain('custom()');
    expect(f.read(root + 'tenaoshi.client.js')).toContain('app:mounted');
  },
);

const kitFiles = {
  'svelte.config.js': 'export default {kit:{adapter:adapter()}}',
  'src/app.html':
    '<html lang="ja"><head>%sveltekit.head%</head><body>%sveltekit.body%</body></html>',
  'vite.config.ts':
    "import {sveltekit} from '@sveltejs/kit/vite';export default {plugins:[sveltekit()]}",
  'src/routes/+layout.svelte':
    '<script>let { children } = $props();</script><div>{@render children()}</div>',
};
test.each(['index.js', 'index.ts'])(
  'a SvelteKit directory hook %s blocks setup even after preview',
  (index) => {
    const f = fixture('@sveltejs/kit', kitFiles);
    const plan = frameworkPlan(f.root)!;
    const path = 'src/hooks.server/' + index;
    const source = 'export const handle = ({event,resolve}) => resolve(event);';
    f.write(path, source);
    expect(setup(f.root, plan.hash).ok).toBe(false);
    expect(setup(f.root).ok).toBe(false);
    expect(f.read(path)).toBe(source);
    expect(existsSync(join(f.root, 'src/hooks.server.js'))).toBe(false);
    for (const [file, code] of Object.entries(kitFiles)) expect(f.read(file)).toBe(code);
  },
);
test('SvelteKit sequences an existing hook and preserves the Svelte 5 layout', async () => {
  const f = await exercise('@sveltejs/kit', {
    ...kitFiles,
    'src/hooks.server.js': 'export const handle = async ({event,resolve}) => resolve(event);',
  });
  expect(f.read('src/hooks.server.js')).toContain(
    'tenaoshiSequence(tenaoshiOriginal, tenaoshiHandle)',
  );
  expect(f.read('src/routes/+layout.svelte')).toContain('<div>{@render children()}</div>');
});

test('SolidStart honors appRoot with one plugin and preserves the router layout', async () => {
  const f = await exercise('@solidjs/start', {
    'vite.config.ts':
      "import {solidStart} from '@solidjs/start/config';export default {plugins:[solidStart({appRoot:'client'})]}",
    'client/entry-server.tsx':
      'export default createHandler(()=><StartServer document={p=><html lang="ja"><body>{p.children}</body></html>}/>);',
    'client/app.tsx':
      'function Layout(p){return <main>{p.children}</main>}export default function App(){return <Router root={Layout}><FileRoutes/></Router>}',
  });
  expect(f.read('vite.config.ts')).toContain('solidStartAppRoot: "client"');
  expect(f.read('client/app.tsx')).toContain('return <main>{p.children}</main>');
});
