import { afterEach, afterAll, expect, test } from 'vite-plus/test';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  expect(diagnose(root).message).toContain('pnpm add');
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
  expect(diagnose(root)).toMatchObject({
    status: 'review',
    message: expect.stringContaining('--webpack'),
  });
});
