import { afterEach, afterAll, expect, test } from 'vite-plus/test';
import {
  readFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup } from '../../packages/cli/src/setup.js';
import { diagnose } from '../../packages/cli/src/doctor.js';

const root = mkdtempSync(join(tmpdir(), 'tenaoshi-doctor-'));
afterEach(() => {
  for (const name of readdirSync(root)) rmSync(join(root, name), { recursive: true, force: true });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));
function write(file: string, text: string) {
  mkdirSync(join(root, file, '..'), { recursive: true });
  writeFileSync(join(root, file), text);
}
function project(framework = 'vite') {
  write(
    'package.json',
    JSON.stringify({ dependencies: { [framework]: '*' }, devDependencies: { tenaoshi: '*' } }),
  );
  write('node_modules/' + framework + '/index.js', '');
  for (const name of ['vite-plugin', 'next-loader'])
    write('node_modules/tenaoshi/' + name + '.js', '');
}
const plugin = "import {tenaoshiSourceStamping as stamp} from 'tenaoshi/vite-plugin';";
test('reports missing inputs without modifying the project', () => {
  expect(diagnose(root).status).toBe('missing');
  write('package.json', '{');
  expect(diagnose(root).status).toBe('review');
  write('package.json', '{}');
  expect(diagnose(root).status).toBe('unsupported');
  write('package.json', '{"devDependencies":{"vite":"*"}}');
  expect(diagnose(root).message).toContain('pnpm add -D tenaoshi');
  write('package.json', '{"devDependencies":{"vite":"*","tenaoshi":"*"}}');
  expect(diagnose(root).message).toContain('pnpm install');
  expect(readdirSync(root)).toEqual(['package.json']);
});
test.each([
  ['export default {}', 'missing'],
  ['export default {plugins:[]}', 'missing'],
  [plugin + 'export default {plugins:[stamp()]}', 'configured'],
  [plugin + 'export default {"plugins":[stamp()]}', 'configured'],
  [plugin + 'export default {plugins:[stamp()], plugins:[]}', 'review'],
  [plugin + 'export default {plugins:[stamp()], ...options}', 'review'],
  [plugin + 'export default {plugins:[stamp({editor:false})]}', 'review'],
  ['// ' + plugin + '\nexport default {plugins:[stamp()]}', 'review'],
  [plugin + 'export default () => ({plugins:[stamp()]})', 'review'],
  ['export default {', 'review'],
])('checks static Vite setup %s', (source, status) => {
  project();
  expect(diagnose(root).status).toBe('missing');
  write('vite.config.ts', source);
  expect(diagnose(root).status).toBe(status);
});
test('checks Astro nested plugins without executing the config', () => {
  project('astro');
  write(
    'astro.config.mjs',
    plugin + "throw Error('do not execute');export default {vite:{plugins:[stamp()]}}",
  );
  expect(diagnose(root).status).toBe('configured');
});
test('distinguishes Pages Router from an App Router needing manual checks', () => {
  project('next');
  expect(diagnose(root).status).toBe('unsupported');
  write('src/app/layout.jsx', '');
  expect(diagnose(root).message).toContain('--turbopack');
  expect(diagnose(root)).toMatchObject({
    status: 'review',
    message: expect.stringContaining('--webpack'),
  });
});

test.each(['app', 'src/app'])('checks Next.js %s before suggesting installation', (dir) => {
  write('package.json', '{"dependencies":{"next":"*"}}');
  write('pages/index.jsx', '');
  expect(diagnose(root)).toMatchObject({
    status: 'unsupported',
    message: expect.stringContaining('Pages Router'),
  });
  write(dir + '/layout.jsx', '');
  expect(diagnose(root)).toMatchObject({
    status: 'missing',
    message: expect.stringContaining('pnpm add -D tenaoshi'),
  });
});

test.each(['vite', 'vite-plus'])('recognizes defineConfig from %s and its alias', (name) => {
  project(name);
  write(
    'vite.config.ts',
    plugin +
      "import {defineConfig as config} from '" +
      name +
      "'; export default config({plugins:[stamp()]})",
  );
  expect(diagnose(root).status).toBe('configured');
});

test.each([
  '--config configs/dev.mjs',
  '--config=configs/dev.mjs',
  '-c configs/dev.mjs',
  "'--config=configs/dev.mjs'",
  'frontend',
])('avoids certifying an inactive config with %s', (flag) => {
  project();
  write(
    'package.json',
    JSON.stringify({
      devDependencies: { vite: '*', tenaoshi: '*' },
      scripts: { dev: 'vite ' + flag },
    }),
  );
  write('vite.config.ts', plugin + 'export default {plugins:[stamp()]}');
  expect(diagnose(root).status).toBe('review');
});

test.each(['cjs', 'cts'])('ignores obsolete Astro .%s configs', (ext) => {
  project('astro');
  write('node_modules/astro/package.json', '{"version":"7.5.1","main":"index.js"}');
  const source = plugin + 'export default {vite:{plugins:[stamp()]}}';
  write('astro.config.' + ext, source);
  expect(diagnose(root).status).not.toBe('configured');
  write('astro.config.mjs', source);
  expect(diagnose(root).status).toBe('configured');
});

test('uses the installed Astro version to inspect legacy configuration', () => {
  project('astro');
  write('astro.config.cts', plugin + 'export default {vite:{plugins:[stamp()]}}');
  write('node_modules/astro/package.json', '{"version":"5.18.0","main":"index.js"}');
  expect(diagnose(root).status).toBe('configured');
});

test.skipIf(process.platform === 'win32')(
  'checks the alternate Next.js directory after a symlink loop',
  () => {
    project('next');
    symlinkSync('app', join(root, 'app'));
    expect(diagnose(root)).toMatchObject({
      status: 'review',
      message: expect.stringContaining('app'),
    });
    write('src/app/layout.jsx', '');
    expect(diagnose(root).message).toContain('--webpack');
  },
);

function reactProject(source: string) {
  project();
  write('package.json', JSON.stringify({ dependencies: { react: '*', vite: '*', tenaoshi: '*' } }));
  write('vite.config.ts', source);
  return () => readFileSync(join(root, 'vite.config.ts'), 'utf8');
}
function previewHash() {
  const preview = setup(root);
  expect(preview.ok).toBe(true);
  return preview.message.match(/--apply ([a-f0-9]{64})/)![1];
}
test('previews only, keeps React, comments and CRLF and avoids duplicate registration', () => {
  const source =
    "// header\r\nimport react from '@vitejs/plugin-react';\r\nimport {defineConfig as config} from 'vite';\r\nexport default config({plugins:[react(), /* keep */], server:{port:3000}})";
  const read = reactProject(source);
  const hash = previewHash();
  expect(read()).toBe(source);
  expect(setup(root, hash).ok).toBe(true);
  const expected = source
    .replace(
      'import react',
      "import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';\r\nimport react",
    )
    .replace('[react()', '[tenaoshiSourceStamping(), react()');
  expect(read()).toBe(expected);
  expect(diagnose(root).status).toBe('configured');
  expect(setup(root).message).toContain('found the plugin');
  expect(read()).toBe(expected);
});
test('uses an existing aliased import when adding a missing list', () => {
  const read = reactProject(plugin + 'export default { /* keep */ }');
  expect(setup(root, previewHash()).ok).toBe(true);
  expect(read()).toBe(plugin + 'export default { plugins: [stamp()], /* keep */ }');
});
test('refuses changed files and additional config candidates after preview', () => {
  const source = 'export default {}';
  const read = reactProject(source);
  const hash = previewHash();
  write('vite.config.ts', source + ' // external');
  expect(setup(root, hash).ok).toBe(false);
  expect(read()).toBe(source + ' // external');
  write('vite.config.ts', source);
  write('vite.config.js', source);
  expect(setup(root, hash).message).toContain('manually');
  expect(read()).toBe(source);
});
test.each([
  'export default ()=>({})',
  'export default {plugins:[...extra]}',
  'export default {plugins:[wrapper()]}',
  'export default {...opts}',
  'export default {plugins:[],plugins:[]}',
  'export default {plugins:enabled?[react()]:[]}',
])('keeps ambiguous config unchanged: %s', (source) => {
  const read = reactProject(source);
  expect(setup(root)).toMatchObject({ ok: false, message: expect.stringContaining('manually') });
  expect(setup(root, 'bad').ok).toBe(false);
  expect(read()).toBe(source);
});

test('keeps JS file directives and the contextual type of the default export', () => {
  const header = '/** License */\n// @ts-check\n';
  const config =
    "/** @type {import('vite').UserConfig} */\nexport default { server: {proxy:{'/api':{rewrite: path => path.slice(4)}}} }";
  reactProject(header + config);
  rmSync(join(root, 'vite.config.ts'));
  write('vite.config.js', header + config);
  expect(setup(root, previewHash()).ok).toBe(true);
  expect(readFileSync(join(root, 'vite.config.js'), 'utf8')).toBe(
    header +
      "import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';\n" +
      config.replace('default {', 'default { plugins: [tenaoshiSourceStamping()],'),
  );
  expect(diagnose(root).status).toBe('configured');
});

test('preserves a next-line directive on an existing import', () => {
  const source =
    "// @ts-ignore\nimport react from '@vitejs/plugin-react';\nexport default {plugins:[react()]}";
  const read = reactProject(source);
  expect(setup(root, previewHash()).ok).toBe(true);
  expect(read()).toContain("// @ts-ignore\nimport react from '@vitejs/plugin-react'");
});

test.each([
  '{plugins:[react()]} satisfies UserConfig',
  'defineConfig({plugins:[react()]} satisfies UserConfig)',
  'defineConfig({plugins:[react()]}) satisfies UserConfig',
])('recognizes %s without dropping its type check', (expr) => {
  const source =
    "import {defineConfig, type UserConfig} from 'vite';\nimport react from '@vitejs/plugin-react';\nexport default " +
    expr;
  const read = reactProject(source);
  const hash = previewHash();
  expect(read()).toBe(source);
  expect(setup(root, hash).ok).toBe(true);
  expect(diagnose(root).status).toBe('configured');
  expect(setup(root).message).toContain('found the plugin');
  expect(read()).toBe(
    "import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';\n" +
      source.replace('[react()]', '[tenaoshiSourceStamping(), react()]'),
  );
});

test('keeps a reference after the license and before imports', () => {
  const header = '/** @license MIT */\n/// <reference types="vite/client" />\n';
  const read = reactProject(
    header + '/** Config */\nexport default {base:import.meta.env.BASE_URL}',
  );
  expect(setup(root, previewHash()).ok).toBe(true);
  expect(read().startsWith(header + 'import ')).toBe(true);
  expect(read()).toContain('/** Config */\nexport default');
  expect(setup(root).message).toContain('found the plugin');
});
test.each([
  '{server:{}} satisfies Pick<C,"server">',
  'defineConfig({server:{}} satisfies Pick<C,"server">)',
  'defineConfig({server:{}}) satisfies Pick<C,"server">',
])('leaves narrow constraint %s untouched', (expr) => {
  const source = "import {defineConfig,type UserConfig as C} from 'vite';export default " + expr;
  const read = reactProject(source);
  expect(setup(root).message).toContain('manually');
  expect(setup(root, 'a'.repeat(64)).ok).toBe(false);
  expect(read()).toBe(source);
});
test('allows an aliased Vite config constraint', () => {
  reactProject("import type {UserConfig as C} from 'vite';export default {} satisfies C");
  expect(setup(root, previewHash()).ok).toBe(true);
});

test('leaves JSDoc before triple slash references attached to the export', () => {
  const source =
    "/** @type {import('vite').UserConfig} */\n/// <reference types=\"vite/client\" />\nexport default {server:{proxy:{'/api':{rewrite:path=>path.slice(4)}}}}";
  reactProject(source);
  rmSync(join(root, 'vite.config.ts'));
  write('vite.config.mjs', source);
  expect(setup(root).message).toContain('manually');
  expect(setup(root, '0'.repeat(64)).ok).toBe(false);
  expect(readFileSync(join(root, 'vite.config.mjs'), 'utf8')).toBe(source);
});
test('recognizes the Vite Plus config type inside defineConfig', () => {
  const read = reactProject(
    "import {defineConfig, type UserConfig} from 'vite-plus';export default defineConfig({} satisfies UserConfig)",
  );
  expect(setup(root, previewHash()).ok).toBe(true);
  expect(read()).toContain('plugins: [tenaoshiSourceStamping()]');
  expect(diagnose(root).status).toBe('configured');
});

test.each([
  '// @ts-expect-error',
  '// @ts-ignore',
  '// @ts-expect-error_description',
  '/* details\n * @ts-ignore */',
])('does not split %s from its export across references', (directive) => {
  const source =
    directive +
    '\n/// <reference types="vite/client" />\nexport default {server:{proxy:{"/api":{rewrite:path=>path.slice(4)}}}}';
  reactProject(source);
  rmSync(join(root, 'vite.config.ts'));
  write('vite.config.mjs', source);
  expect(setup(root).message).toContain('manually');
  expect(setup(root, '0'.repeat(64)).ok).toBe(false);
  expect(readFileSync(join(root, 'vite.config.mjs'), 'utf8')).toBe(source);
});

test.each(['// Policy: avoid @ts-ignore', '/* @ts-ignore\n * example */'])(
  'allows prose before references: %s',
  (comment) => {
    reactProject(comment + '\n/// <reference types="vite/client" />\nexport default {}');
    expect(setup(root).ok).toBe(true);
  },
);

test.each([
  ['vue', '@vitejs/plugin-vue', 'framework'],
  ['svelte', '@sveltejs/vite-plugin-svelte', '{svelte as framework}'],
  ['solid-js', 'vite-plugin-solid', 'framework'],
])(
  'checks direct %s transforms and order without rewriting the config',
  (runtime, moduleName, binding) => {
    project();
    write(
      'package.json',
      JSON.stringify({
        dependencies: { vite: '*', tenaoshi: '*', [runtime]: '*', [moduleName]: '*' },
      }),
    );
    const config = (list: string) =>
      plugin +
      'import ' +
      binding +
      ' from "' +
      moduleName +
      '";export default {plugins:[' +
      list +
      ']}';
    write('vite.config.ts', config('stamp(),framework()'));
    expect(diagnose(root).status).toBe('configured');
    for (const list of [
      'framework(),stamp()',
      'stamp()',
      'stamp(),framework(),stamp()',
      'stamp(),...plugins',
      'framework()',
    ]) {
      const source = config(list);
      write('vite.config.ts', source);
      expect(diagnose(root)).toMatchObject({
        status: 'review',
        message: expect.stringContaining('first in plugins'),
      });
      expect(diagnose(root).message).toContain(moduleName);
      expect(setup(root).ok).toBe(false);
      expect(setup(root, 'a'.repeat(64)).ok).toBe(false);
      expect(readFileSync(join(root, 'vite.config.ts'), 'utf8')).toBe(source);
    }
  },
);

test('does not offer the React automatic setup in mixed JSX or host configs', () => {
  for (const dep of ['solid-js', 'vue', 'svelte', '@sveltejs/kit', 'nuxt', '@solidjs/start']) {
    const read = reactProject('export default {}');
    write(
      'package.json',
      JSON.stringify({ dependencies: { react: '*', vite: '*', tenaoshi: '*', [dep]: '*' } }),
    );
    if (dep === 'solid-js') expect(diagnose(root).message).toContain('@jsxImportSource');
    expect(setup(root).ok).toBe(false);
    expect(read()).toBe('export default {}');
  }
});

test.each([
  ['nuxt', 'projectRoot'],
  ['@sveltejs/kit', '+layout.svelte'],
  ['@solidjs/start', 'before solidStart()'],
])('requests manual verification of %s host setup', (name, requirement) => {
  write('package.json', JSON.stringify({ devDependencies: { [name]: '*' } }));
  const result = diagnose(root);
  expect(result.status).toBe('review');
  expect(result.message).toContain(requirement);
  expect(result.message).toContain('tenaoshi <app-port>');
});

test.each([
  ['vue', '@vitejs/plugin-vue', 'ui'],
  ['svelte', '@sveltejs/vite-plugin-svelte', '{svelte as ui}'],
  ['solid-js', 'vite-plugin-solid', 'ui'],
])('previews one direct %s plugin and rechecks before applying', (runtime, mod, binding) => {
  project();
  write(
    'package.json',
    JSON.stringify({ dependencies: { vite: '*', tenaoshi: '*', [runtime]: '*', [mod]: '*' } }),
  );
  const config = 'vite.config.ts';
  const source =
    '// @ts-check\r\nimport ' +
    binding +
    " from '" +
    mod +
    "';\r\nimport paths from 'vite-tsconfig-paths';\r\nexport default {plugins:[/* keep */ ui(), paths()]}";
  const read = () => readFileSync(join(root, config), 'utf8');
  write(config, source);
  const hash = previewHash();
  expect(read()).toBe(source);
  write(config, source + ' // changed');
  expect(setup(root, hash).ok).toBe(false);
  expect(read()).toBe(source + ' // changed');
  write(config, source);
  expect(setup(root, hash).ok).toBe(true);
  const expected = source
    .replace('import ', "import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';\r\nimport ")
    .replace('[/* keep */', '[tenaoshiSourceStamping(), /* keep */');
  expect(read()).toBe(expected);
  expect(diagnose(root).status).toBe('configured');
  expect(setup(root).message).not.toContain('--apply');
  expect(read()).toBe(expected);
  const aliases = source
    .replace('export default', "import otherPaths from 'vite-tsconfig-paths';export default")
    .replace('ui(), paths()', 'ui(), paths(), otherPaths()');
  write(config, aliases);
  expect(setup(root).ok).toBe(false);
  expect(setup(root, hash).ok).toBe(false);
  expect(read()).toBe(aliases);
  for (const expr of [
    'ui(), ui()',
    'ui(), paths(), paths()',
    'ui(),...list',
    'options.map(ui)',
    'ui(opts)',
    'conditional && ui()',
    'paths()',
  ]) {
    const changed = source.replace('ui(), paths()', expr);
    write(config, changed);
    expect(setup(root).ok).toBe(false);
    expect(setup(root, hash).ok).toBe(false);
    expect(read()).toBe(changed);
  }
});
test.each([
  ['{}', '{ vite: { plugins: [tenaoshiSourceStamping()] },}'],
  ['{vite:{ /* keep */ }}', '{vite:{ plugins: [tenaoshiSourceStamping()], /* keep */ }}'],
  ['{vite:{plugins:[/* keep */]}}', '{vite:{plugins:[tenaoshiSourceStamping()/* keep */]}}'],
  ['{vite:{plugins:[paths()]}}', '{vite:{plugins:[tenaoshiSourceStamping(), paths()]}}'],
])('inserts only in Astro vite.plugins for %s', (config, expected) => {
  project('astro');
  const prefix =
    "import {defineConfig as define} from 'astro/config';\nimport paths from 'vite-tsconfig-paths';\nexport default define(";
  const file = 'astro.config.mjs';
  const source = prefix + config + ')';
  const read = () => readFileSync(join(root, file), 'utf8');
  write(file, source);
  const hash = previewHash();
  expect(read()).toBe(source);
  write(file, source + ' // external');
  expect(setup(root, hash).ok).toBe(false);
  expect(read()).toBe(source + ' // external');
  write(file, source);
  write('astro.config.ts', source);
  expect(setup(root, hash).ok).toBe(false);
  rmSync(join(root, 'astro.config.ts'));
  expect(setup(root, hash).ok).toBe(true);
  const next =
    "import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';\n" + prefix + expected + ')';
  expect(read()).toBe(next);
  expect(diagnose(root).status).toBe('configured');
  expect(setup(root).message).not.toContain('--apply');
  expect(read()).toBe(next);
});
test.each([
  '{vite: config}',
  '{plugins:[]}',
  '{server: getServer()}',
  '{vite:{root:"../other"}}',
  '{vite:{server:{...defaults}}}',
  '{vite:{server:{port:1, port:2}}}',
  '{vite:{plugins:[...list]}}',
  '{vite:{},vite:{}}',
  '{vite:{plugins:[],plugins:[]}}',
  '{integrations:[custom()]}',
  '{...other}',
  '() => ({})',
])('refuses dynamic or ambiguous Astro setup %s', (config) => {
  project('astro');
  const file = 'astro.config.mjs';
  const source = 'export default ' + config;
  write(file, source);
  expect(setup(root).ok).toBe(false);
  expect(setup(root, 'a'.repeat(64)).ok).toBe(false);
  expect(readFileSync(join(root, file), 'utf8')).toBe(source);
});
