// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { registerHooks } from 'node:module';
import './check-mcp-cli-artifact.mjs';

const compilerImports = new Set();
const compilerHook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === '@vue/compiler-sfc' ||
      specifier === 'svelte/compiler' ||
      specifier === '@astrojs/compiler/sync'
    ) {
      compilerImports.add(specifier);
    }
    return nextResolve(specifier, context);
  },
});
let getEditorHTML;
try {
  const api = await import('../dist/index.js');
  ({ getEditorHTML } = api);
  const { tenaoshiSourceStamping } = await import('../dist/vite-plugin.js');
  assert.deepEqual([...compilerImports], [], 'Loading the editor must defer template compilers');
  const root = process.cwd();
  assert.equal(api.detectProjectMeta(root).framework, 'react');
  const plugin = tenaoshiSourceStamping({ editor: false });
  await plugin.configResolved({ command: 'serve', root });
  const jsx = 'export const Card = () => <p>Hi</p>';
  assert.match(plugin.transform.handler(jsx, root + '/Card.tsx').code, /data-source=/);
  assert.equal(api.buildComponentTree(jsx, 'Card.tsx')[0].name, 'p');
  assert.equal(api.buildComponentTree('<p>Hi</p>', 'Card.astro')[0].name, 'p');
  assert.deepEqual([...compilerImports], [], 'JSX and Astro must defer both template compilers');

  assert.equal(api.buildComponentTree('<template><p>Hi</p></template>', 'Card.vue')[0].name, 'p');
  assert.deepEqual([...compilerImports], ['@vue/compiler-sfc']);
  assert.equal(api.setSvelteTextAt('<p>Hi</p>', 1, 1, 'Bye'), '<p>Bye</p>');
  assert.deepEqual([...compilerImports], ['@vue/compiler-sfc', 'svelte/compiler']);
  assert.match(plugin.transform.handler('<p>Hi</p>', root + '/Card.astro').code, /data-source=/);
  assert.deepEqual(
    [...compilerImports],
    ['@vue/compiler-sfc', 'svelte/compiler', '@astrojs/compiler/sync'],
  );
} finally {
  compilerHook.deregister();
}

// Run after vp run build. This verifies the bundled served editor, not a fresh install.
const html = getEditorHTML({ defaultViewport: { width: 800, height: 600 } }, 'token', {
  hosted: false,
});
const config = JSON.parse(
  html.match(/<script id="editor-config" type="application\/json">([\s\S]*?)<\/script>/)?.[1] ??
    'null',
);
assert.equal(config?.token, 'token', 'The editor page must carry its session config');
for (const asset of ['react-editor.js', 'react-editor.css']) {
  assert.ok(html.includes(`/__tenaoshi_assets__/${asset}`), `The editor page must load ${asset}`);
  const body = readFileSync(new URL(`../dist/${asset}`, import.meta.url), 'utf8');
  assert.ok(body.length > 10000, `${asset} must be bundled`);
  if (asset.endsWith('.js')) {
    assert.doesNotMatch(body, /@vue\/compiler-sfc|svelte\/compiler/);
    new vm.Script(body);
  }
}
console.log('PASS: the served editor page loads the bundled React editor, which parses.');
