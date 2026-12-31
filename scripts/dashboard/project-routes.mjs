import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'playwright/test';
import { expectLayerSelection } from './layer-actions.mjs';
import { solidRouterFixture } from './solid-router.mjs';

export function projectRoutesFixture({ name, app, src, split }) {
  if (name === 'solid') return solidRouterFixture(app, split);
  const write = (path, source) => writeFileSync(join(src, path), source);
  mkdirSync(src, { recursive: true });
  if (name === 'vue') {
    writeFileSync(
      join(app, 'index.html'),
      '<!doctype html><html><head></head><body><div id="root"></div><script type="module" src="/src/main.js"></script></body></html>\n',
    );
    write(
      'main.js',
      `import { createApp } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import App from './App.vue';
import Home from './Home.vue';
import Login from './Login.vue';
const router = createRouter({
  history: createWebHistory(),
  routes: [{ path: '/', component: Home }, { path: '/login', component: Login }],
});
createApp(App).use(router).mount('#root');
`,
    );
    write(
      'App.vue',
      `<template>
  <router-link to="/login" data-probe="preserved">Login</router-link>
  <router-view />
</template>
`,
    );
    write('Home.vue', '<template>\n  <h1>Home</h1>\n</template>\n');
    write('Login.vue', '<template>\n  <h1>Login</h1>\n  <p>Second root</p>\n</template>\n');
    return;
  }
  mkdirSync(join(src, 'layouts'));
  mkdirSync(join(src, 'pages'));
  write('styles.css', '.home-copy { width: 180px; }\n.about-copy { width: 180px; }\n');
  write(
    'layouts/Double.astro',
    '<html><head><title>Blog</title></head><body><article><slot /><slot /></article></body></html>\n',
  );
  write(
    'pages/repeated.astro',
    `---
import Layout from '../layouts/Double.astro';
---
<Layout><p>Repeated</p></Layout>
`,
  );
  write(
    'layouts/Layout.astro',
    '<html><head><title>Blog</title></head><body><article><slot /></article><a href="/about">About</a><a href="/repeated">Repeated</a></body></html>\n',
  );
  for (const [file, cls, title] of [
    ['index', 'home-copy', 'Home'],
    ['about', 'about-copy', 'One'],
  ])
    write(
      'pages/' + file + '.astro',
      `---
import Layout from '../layouts/Layout.astro';
import '../styles.css';
---
<Layout><p class="${cls}">${title}</p></Layout>
`,
    );
}

export async function checkProjectRoutes({ name, app, src }, page, url, editor) {
  const warnings = [];
  page.on('console', (msg) => {
    if (/Extraneous non-props attributes.*data-source/.test(msg.text())) warnings.push(msg.text());
  });
  const read = () =>
    Object.fromEntries(
      readdirSync(src, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => {
          const path = join(entry.parentPath, entry.name);
          return [path.slice(app.length + 1).replaceAll('\\', '/'), readFileSync(path, 'utf8')];
        }),
    );
  const frame = page.frameLocator('iframe[title="App preview"]');
  const button = (label) => page.getByRole('button', { name: label, exact: true });
  const field = (label) => page.getByRole('textbox', { name: label, exact: true });
  const astro = name === 'astro';
  const node = frame.locator(astro ? 'article p' : 'h1');
  const second = astro ? 'One' : 'Login';
  const path = astro ? '/about' : '/login';
  const files = {
    vue: ['Home.vue', 'Login.vue'],
    solid: ['routes/index.tsx', 'routes/login.tsx'],
    astro: ['pages/index.astro', 'pages/about.astro'],
  }[name];
  const timeout = { timeout: 15000 };
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await expect(node).toHaveText('Home', timeout);
  const before = read();
  if (name === 'solid') assert.ok(before['src/routeTree.gen.ts']);
  const link = frame.locator('a[href="' + path + '"]');
  if (name === 'vue') await expect(link).toHaveAttribute('data-probe', 'preserved');
  async function checkPage(index, edit) {
    const file = 'src/' + files[index];
    const title = index ? second : 'Home';
    const source = before[file];
    const prefix = source.slice(0, source.indexOf(astro ? '<p ' : '<h1')).split('\n');
    const position = ':' + prefix.length + ':' + (prefix.at(-1).length + 1);
    async function select() {
      await expect(node).toHaveText(title, timeout);
      await expect(node).toHaveAttribute(
        'data-source-revision',
        createHash('sha256').update(source).digest('hex'),
        timeout,
      );
      const stamp = await node.getAttribute('data-source');
      assert.equal(
        resolve(app, stamp.replace(/(:\d+:\d+):[a-f0-9]+$/, '$1')),
        join(app, file) + position,
      );
      await node.click();
      await expectLayerSelection(page, node);
    }
    await select();
    if (!edit) return;
    async function apply(target, expected, change) {
      await button('Review changes').click();
      const dialog = page.getByRole('dialog', { name: 'Source changes' });
      await expect(dialog.locator('pre')).toHaveCount(1);
      await expect(dialog.getByLabel('Diff for ' + target, { exact: true })).toContainText(change);
      assert.deepEqual(read(), before);
      await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
      await expect(button('Review changes')).toHaveCount(0);
      assert.deepEqual(read(), { ...before, [target]: expected });
    }
    async function undo() {
      await button('Undo').click();
      await expect.poll(read).toEqual(before);
      await expect(button('Undo')).toBeDisabled();
      await select();
    }
    await expect(field('Text content')).toHaveValue(title);
    if (astro)
      await expect(page.locator('.inspector-scroll')).toContainText(
        'Only a dedicated external CSS width',
      );
    await expect(field('Text content')).toBeEditable();
    // A full-page navigation can remount Properties after the first source
    // lookup. Wait for the visible control to accept focus before typing.
    await field('Text content').click();
    await expect(field('Text content')).toBeFocused();
    await field('Text content').fill('Reviewed');
    await expect(field('Text content')).toHaveValue('Reviewed');
    await button('Apply text').click();
    const updated = source.replace('>' + title + '<', '>Reviewed<');
    await apply(file, updated, 'Reviewed');
    await expect(node).toHaveText('Reviewed', timeout);
    await expect(node).toHaveAttribute(
      'data-source-revision',
      createHash('sha256').update(updated).digest('hex'),
      timeout,
    );
    await undo();
    if (name === 'vue') return;
    const css = astro ? 'styles.css' : title.toLowerCase() + '.css';
    const selector = astro
      ? index
        ? '.about-copy'
        : '.home-copy'
      : '.' + title.toLowerCase() + '-title';
    await expect(node).toHaveCSS('width', '180px');
    await page.getByRole('combobox', { name: 'Edit styles in', exact: true }).click();
    await page.getByRole('option', { name: selector + ' · Base · ' + css, exact: true }).click();
    await field('Width').fill('240');
    await field('Width').press('Enter');
    const key = 'src/' + css;
    await apply(
      key,
      before[key].replace(selector + ' { width: 180px;', selector + ' { width: 240px;'),
      '240px',
    );
    await expect(node).toHaveCSS('width', '240px', timeout);
    await undo();
    await expect(node).toHaveCSS('width', '180px', timeout);
  }
  await page.getByLabel('Writeback mode').selectOption('staged');
  await checkPage(0, true);
  await button('Preview').click();
  await link.click();
  await expect(node).toHaveText(second, timeout);
  await button('Select').click();
  await checkPage(1, true);
  await button('Preview').click();
  await node.evaluate(() => history.back());
  await expect(node).toHaveText('Home', timeout);
  await button('Select').click();
  await checkPage(0, false);
  if (astro) {
    await button('Preview').click();
    await frame.locator('a[href="/repeated"]').click();
    await expect(node).toHaveText(['Repeated', 'Repeated'], timeout);
    await button('Select').click();
    await node.first().click();
    await expect(node.first()).toHaveAttribute('data-tenaoshi-selected');
    await expect(page.locator('.inspector-scroll')).toContainText(
      'This source can render multiple rows',
    );
    await expect(field('Text content')).toHaveCount(0);
    await expect(field('Width')).not.toBeEditable();
    await page.keyboard.press('Delete');
    await expect(button('Undo')).toBeDisabled();
    await expect(button('Review changes')).toHaveCount(0);
    await expect(node).toHaveCount(2);
  }
  assert.deepEqual(warnings, []);
  assert.deepEqual(read(), before);
  console.log(name, 'PASS: route source positions, staged changes, Undo and back navigation');
}
