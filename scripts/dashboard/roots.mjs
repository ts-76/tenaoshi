import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { expect } from 'playwright/test';
import { useNuxtRoot } from './fixtures.mjs';

export function configureRoutes(project, mode) {
  const { name, app } = project;
  const base = mode === '--base';
  project.base = base ? (['nuxt', 'solidstart'].includes(name) ? '/board/' : '/board') : '/';
  function patch(file, before, after) {
    const path = join(app, file);
    const code = readFileSync(path, 'utf8');
    assert.ok(code.includes(before), file);
    writeFileSync(path, code.replace(before, after));
  }
  if (name === 'nuxt') {
    project.srcDir = base ? 'app' : 'src/';
    useNuxtRoot(project);
    if (base) patch('nuxt.config.mjs', 'app: {', "app: { baseURL: '/board/',");
  } else if (name === 'next') {
    if (base) patch('next.config.js', 'module.exports = {', "module.exports = {basePath:'/board',");
    else {
      mkdirSync(join(app, 'src'));
      renameSync(project.src, join(app, 'src/app'));
      project.src = join(app, 'src/app');
      project.target = join(project.src, 'Overview.jsx');
    }
    project.details = join(project.src, 'details/page.jsx');
  } else if (name === 'sveltekit') {
    patch(
      'svelte.config.js',
      'kit: {',
      base ? "kit: { paths: {base:'/board'}," : "kit: {files:{routes:'src/screens'},",
    );
    if (base) patch('src/routes/+layout.svelte', 'href="/details"', 'href="/board/details"');
    else renameSync(join(app, 'src/routes'), join(app, 'src/screens'));
    project.details = join(project.src, base ? 'routes' : 'screens', 'details/+page.svelte');
  } else if (base) {
    patch('vite.config.mjs', 'export default {', "export default {base:'/board/',");
    patch('src/app.jsx', '<Router root', '<Router base="/board" root');
    patch('src/routes/index.jsx', 'href="/details"', 'href="/board/details"');
  } else {
    patch('vite.config.mjs', 'solidStart()', "solidStart({appRoot:'client'})");
    patch('vite.config.mjs', 'editor: false', "editor: false, solidStartAppRoot:'client'");
    project.src = join(app, 'client');
    renameSync(join(app, 'src'), project.src);
    project.target = join(project.src, 'board/Overview.jsx');
    project.details = join(project.src, 'routes/details.jsx');
  }
  const assets = join(app, name === 'sveltekit' ? 'static' : 'public');
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, 'probe.txt'), 'board-asset');
  cpSync(project.target, join(app, basename(project.target)));
}

export async function checkRoutes({ name, app, base, target, details }, page, url, editor) {
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (['warning', 'error'].includes(m.type()) && /hydrat/i.test(m.text())) errors.push(m.text());
  });
  const read = () =>
    [target, details, join(app, basename(target))].map((f) => readFileSync(f, 'utf8'));
  const before = read();
  const prefix = base.replace(/\/$/, '');
  const response = await page.request.get(url + base);
  assert.equal(response.status(), 200);
  assert.match(await response.text(), /プロジェクト概要/);
  await page.goto(editor + '/?previewPath=' + base);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const heading = frame.locator('#overview h1');
  const field = page.getByRole('textbox', { name: 'Text content', exact: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await expect(heading).toHaveText('プロジェクト概要');
  const home = await heading.evaluate(() => location.pathname);
  assert.equal(home.replace(/^\/__tenaoshi_proxy__\//, '/').replace(/\/$/, ''), prefix);
  assert.equal(
    await heading.evaluate(async (_, path) => (await fetch(path)).text(), prefix + '/probe.txt'),
    'board-asset',
  );
  async function edit(el, index, text) {
    const stamp = await el.getAttribute('data-source');
    assert.equal(resolve(app, stamp.match(/^(.+?):\d+:\d+/)[1]), [target, details][index]);
    await el.click();
    await expect(field).toHaveValue(text);
    await expect(field).toBeEditable();
    await field.click();
    await field.fill('Revised');
    await button('Apply text').click();
    await expect(el).toHaveText('Revised', { timeout: 15000 });
    assert.deepEqual(
      read(),
      before.map((code, i) => (i === index ? code.replace('>' + text + '<', '>Revised<') : code)),
    );
    await button('Undo').click();
    await expect(el).toHaveText(text, { timeout: 15000 });
    assert.deepEqual(read(), before);
  }
  await edit(heading, 0, 'プロジェクト概要');
  const start = await heading.evaluate(() => performance.timeOrigin);
  await button('Preview').click();
  await frame.getByRole('link', { name: 'Details', exact: true }).click();
  const kit = name === 'sveltekit';
  const second = frame.locator(kit ? '#details h2' : 'main h1');
  await expect(second).toHaveText(kit ? 'Same label' : 'Details', { timeout: 15000 });
  await expect.poll(() => second.evaluate(() => location.pathname)).toBe(prefix + '/details');
  assert.equal(await second.evaluate(() => performance.timeOrigin), start);
  await button('Select').click();
  await edit(second, 1, kit ? 'Same label' : 'Details');
  await second.evaluate(() => history.back());
  await expect(heading).toHaveText('プロジェクト概要', { timeout: 15000 });
  assert.equal(await heading.evaluate(() => location.pathname), home);
  assert.equal(await heading.evaluate(() => performance.timeOrigin), start);
  if (kit) await expect(frame.locator('[data-tenaoshi-selected]')).toHaveCount(0);
  await heading.click();
  await expect(field).toHaveValue('プロジェクト概要');
  assert.deepEqual(errors, []);
  console.log(name, base, 'PASS: asset, both sources, navigation, Undo and Back');
}
