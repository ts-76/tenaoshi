import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'playwright/test';
import { repo } from './fixtures.mjs';

const read = (path) => readFileSync(path, 'utf8');
const fetchFile = (url) =>
  execFileSync('curl', ['-fsSL', '--max-time', '45', '--retry', '2', url], { maxBuffer: 8000000 });
const revision = 'cba07cc288d7621a9d8f49050481e48208170f58';
export function installPacked(root) {
  const packed = JSON.parse(
    execFileSync(
      'vp',
      ['pm', 'pack', '--json', '--pack-destination', root, '--', '--ignore-scripts'],
      { cwd: repo, encoding: 'utf8' },
    ),
  );
  const dir = join(root, 'consumer');
  mkdirSync(dir);
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      private: true,
      packageManager: JSON.parse(read(join(root, 'package.json'))).packageManager,
      type: 'module',
      dependencies: { tenaoshi: 'file:../' + packed.filename.split(/[\\/]/).pop() },
    }),
  );
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), 'packages: []\n');
  execFileSync('vp', ['install', '--no-frozen-lockfile', '--ignore-scripts'], {
    cwd: dir,
    stdio: 'inherit',
    timeout: 180000,
  });
  return join(dir, 'node_modules/tenaoshi');
}
export function upstreamFixture(project, root) {
  const { name, app, src } = project;
  rmSync(src, { recursive: true });
  if (name === 'astro') {
    for (const file of [
      'pages/index.astro',
      'layouts/Layout.astro',
      'components/Welcome.astro',
      'assets/astro.svg',
      'assets/background.svg',
    ]) {
      mkdirSync(join(src, file.split('/')[0]), { recursive: true });
      writeFileSync(
        join(src, file),
        fetchFile(
          'https://raw.githubusercontent.com/withastro/astro/' +
            revision +
            '/examples/basics/src/' +
            file,
        ),
      );
    }
    project.target = join(src, 'components/Welcome.astro');
    writeFileSync(
      project.target,
      read(project.target).replace('---', "---\nimport '../board.css';"),
    );
    writeFileSync(join(src, 'board.css'), 'body { margin: 0; }\n');
    return;
  }
  const bytes = fetchFile('https://registry.npmjs.org/create-vite/-/create-vite-9.4.2.tgz');
  assert.equal(
    createHash('sha512').update(bytes).digest('base64'),
    'b2EfLs9OBJLFbbsjtM/Es+Ed5843bVuYUyLAynf4lu3XJ/g16ILzl48Nt2D8W+ax3YZYAIxNJsvxf/+mFc3+TQ==',
  );
  execFileSync('tar', ['-xzf', '-', '-C', root, 'package/template-' + name], { input: bytes });
  for (const path of ['index.html', 'public', 'src'])
    cpSync(join(root, 'package/template-' + name, path), join(app, path), { recursive: true });
  if (name === 'solid') {
    const entry = join(src, 'index.jsx');
    writeFileSync(entry, read(entry).replace('@solidjs/web', 'solid-js/web'));
  }
  project.target = join(
    src,
    { vue: 'components/HelloWorld.vue', svelte: 'App.svelte', solid: 'App.jsx' }[name],
  );
}

export async function checkUpstream({ name, target, src }, page, url, editor) {
  const original = read(target);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const heading = frame.locator(name === 'astro' ? '#news h2' : 'h1');
  const title = name === 'astro' ? "What's New in Astro 7.0?" : 'Get started';
  const button = (name) => page.getByRole('button', { name, exact: true });
  const undo = button('Undo');
  const field = page.getByRole('textbox', { name: 'Text content', exact: true });
  async function select() {
    await page.goto(editor);
    await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
    await heading.click();
    await expect(field).toHaveValue(title);
    await expect(field).toBeEditable();
    await expect(page.getByRole('combobox', { name: 'Edit styles in', exact: true })).toBeEnabled();
  }
  await select();
  await field.click();
  await field.fill('Revised');
  await expect(field).toHaveValue('Revised');
  await button('Apply text').click();
  await expect(heading).toHaveText('Revised');
  assert.equal(read(target), original.replace(title, 'Revised'));
  await undo.click();
  await expect(heading).toHaveText(title);
  assert.equal(read(target), original);
  console.log(name, 'PASS: upstream text, refresh and Undo');
  await select();
  const css = { vue: 'style.css', svelte: 'app.css', solid: 'App.css', astro: 'board.css' }[name];
  const sheet = join(src, css);
  const before = read(sheet);
  await page.getByLabel('Writeback mode').selectOption('staged');
  await page.getByRole('combobox', { name: 'Edit styles in', exact: true }).click();
  await page.getByRole('option', { name: 'New class in ' + css, exact: true }).click();
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  await width.fill('240');
  await width.press('Enter');
  await button('Review changes').click();
  await expect(page.getByRole('dialog').locator('pre')).toHaveCount(2);
  assert.equal(read(target), original);
  await button('Apply changes').click();
  await expect(heading).toHaveCSS('width', '240px');
  assert.match(read(target), /<h[12] class="[^"]+">/);
  assert.match(read(sheet), /width: 240px/);
  await undo.click();
  await expect.poll(() => read(target)).toBe(original);
  assert.equal(read(sheet), before);
  await select();
  if (name === 'solid') {
    await page.getByLabel('Writeback mode').selectOption('instant');
    await page.keyboard.press('Delete');
    await expect(heading).toHaveCount(0);
    assert.ok(!read(target).includes('<h1>Get started</h1>'));
    await undo.click();
    await expect(heading).toHaveText(title);
    assert.equal(read(target), original);
    console.log(name, 'PASS: upstream class, CSS, delete and Undo');
    return;
  }
  await expect(page.locator('.selection-summary details')).toContainText('Insert');
  await page.keyboard.press('Delete');
  await expect(heading).toHaveText(title);
  await expect(undo).toBeDisabled();
  assert.equal(read(target), original);
  console.log(name, 'PASS: upstream class, CSS, Undo and protected boundary');
}
