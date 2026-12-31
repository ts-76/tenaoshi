import { afterEach, beforeEach, expect, test } from 'vite-plus/test';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';
import { ProjectPaths } from '../../packages/server/src/project-paths.js';
import { tenaoshiSourceStamping } from '../../packages/vite-plugin/src/index.js';

let root: string;
const vue = '<template><p>Hello</p></template>';
function write(local: string, code: string) {
  const file = join(root, local);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, code);
  return file;
}
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'tenaoshi-host-')));
  write('package.json', '{"dependencies":{"nuxt":"*"}}');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
async function plugin(dir: string, projectRoot = root) {
  const vite: any = tenaoshiSourceStamping({ editor: false, projectRoot });
  await vite.configResolved({ command: 'serve', root: dir });
  return vite;
}
test.each(['app', 'src'])('uses CLI-relative IDs and saves only %s/Overview.vue', async (dir) => {
  const decoy = write('Overview.vue', vue);
  const local = dir + '/Overview.vue';
  const file = write(local, vue);
  const vite = await plugin(dirname(file));
  const result = vite.transform.handler(vue, file, { ssr: true });
  expect(result.code).toContain('data-source="' + local + ':1:11"');
  expect(result.code).toContain('data-source-revision="' + contentDigest(vue) + '"');
  const service = new MutationService(root);
  expect(
    await service.execute('text', [
      {
        operationId: 'one',
        filePath: local,
        line: 1,
        column: 11,
        expectedDigest: contentDigest(vue),
        change: { type: 'text', value: 'Edited' },
      },
    ]),
  ).toMatchObject({ success: true });
  expect(readFileSync(file, 'utf8')).toBe(vue.replace('Hello', 'Edited'));
  expect(readFileSync(decoy, 'utf8')).toBe(vue);
});
test('rejects a relative or unrelated root and paths outside it', async () => {
  await expect(plugin(root, '.')).rejects.toThrow('absolute');
  const nested = dirname(write('nested/App.vue', vue));
  await expect(plugin(root, nested)).rejects.toThrow('contain');
  const outside = write('App.vue', vue);
  expect((await plugin(nested, nested)).transform.handler(vue, outside)).toBeNull();
  expect(() => new ProjectPaths(nested).sourceFile(outside)).toThrow('outside');
});
test.each(['.nuxt', '.output', '.svelte-kit', '.next', '_next'])(
  'blocks %s sources and aliases',
  async (dir) => {
    const vite = await plugin(root);
    const paths = new ProjectPaths(root);
    const generated = write(dir + '/App.vue', vue);
    const alias = join(root, 'Alias.vue');
    symlinkSync(generated, alias);
    const reverse = join(root, dir, 'Alias.vue');
    symlinkSync(write('Real.vue', vue), reverse);
    expect(vite.transform.handler(vue, generated)).toBeNull();
    for (const file of [generated, alias, reverse])
      expect(() => paths.sourceFile(file)).toThrow('Generated');
  },
);

test.each([
  'src/lib/server/Private.svelte',
  'src/routes/+page.server.ts',
  'src/hooks.server.js',
  'src/routes/api/+server.js',
  'src/lib/Secret.server.svelte',
])('Kit keeps %s out of preview and writeback', async (local) => {
  write('package.json', '{"devDependencies":{"@sveltejs/kit":"*"}}');
  const code = '<p>Hello</p>';
  const file = write(local, code);
  const vite = await plugin(root);
  expect(vite.transform.handler(code, file)).toBeNull();
  const alias = join(root, 'Public.svelte');
  symlinkSync(file, alias);
  const paths = new ProjectPaths(root);
  for (const candidate of [file, alias])
    expect(() => paths.sourceFile(candidate)).toThrow('server-only');
  write('package.json', '{"dependencies":{"svelte":"*"}}');
  expect(paths.sourceFile(file)).toBe(file);
});
