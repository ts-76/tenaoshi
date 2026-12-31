import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect } from 'playwright/test';
import { verifyTemplateStyles } from './template-styles.mjs';
import { verifyKitRoutes } from './kit-routes.mjs';
import { trackDocument } from './document.mjs';
import { verifyRouteStructure } from './route-structure.mjs';
import { verifyTemplateStructure } from './template-structure.mjs';
import { verifySolidStructure } from './solid-structure.mjs';
import { projects } from './shared/projects.js';

const title = 'プロジェクト概要';
const replacement = '更新したプロジェクト概要';
const read = (path) => readFileSync(path, 'utf8');

function sources({ app, src, details, srcDir }) {
  const files = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  if (details) files.push(details);
  for (const entry of readdirSync(app, { withFileTypes: true })) {
    if (entry.isFile() && /\.(?:html|vue|css|[cm]?jsx?)$/.test(entry.name)) {
      files.push(join(app, entry.name));
    }
  }
  const snapshot = Object.fromEntries(files.map((file) => [relative(app, file), read(file)]));
  if (srcDir) {
    for (const entry of readdirSync(join(app, '.nuxt'), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(?:css|vue|[cm]?[jt]s)$/.test(entry.name)) continue;
      const path = join(entry.parentPath, entry.name);
      snapshot[relative(app, path)] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  }
  return snapshot;
}

async function filterProjects(page, url) {
  await page.goto(url);
  const rows = page.locator('tbody tr:visible');
  await expect(rows.locator('b')).toHaveText(projects.map((p) => p.name));
  await expect(page.locator('.stats strong')).toHaveText(['4', '3', '1']);
  await expect(page.locator('.layout')).toHaveCSS('display', 'grid');
  // SSR can paint the filters before the app attaches listeners.
  const completed = page.getByRole('button', { name: '完了', exact: true });
  await expect(async () => {
    await completed.click();
    await expect(completed).toHaveAttribute('aria-pressed', 'true', { timeout: 500 });
  }).toPass({ timeout: 10000 });
  await expect(rows.locator('b')).toHaveText(['ヘルプセンター公開']);
  await page.getByRole('textbox', { name: 'プロジェクト名で検索' }).fill('ウェブ');
  await expect(rows).toHaveCount(0);
  await expect(page.locator('.empty')).toBeVisible();
  await page.getByRole('button', { name: 'すべて' }).click();
  await expect(rows.locator('b')).toHaveText(['ウェブサイト改修']);
}

export async function verifyDashboard(project, page, url, editor, { compat = false } = {}) {
  const { name, app, target, src } = project;
  const original = sources(project);
  const key = relative(app, target);
  const solidStart = name === 'solidstart';
  const solid = name === 'solid' || solidStart;
  const css = relative(app, join(src, solidStart ? 'board/style.css' : 'style.css'));
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (['warning', 'error'].includes(message.type()) && /hydrat/i.test(message.text()))
      errors.push(message.text());
  });
  page.setDefaultTimeout(15000);
  const routed = project.srcDir || name === 'sveltekit' || solidStart;
  if (routed) {
    const html = await (await page.request.get(url)).text();
    assert.ok(
      html.includes('data-source="' + (solidStart ? target.replaceAll('\\', '/') : key) + ':'),
    );
    if (solidStart) {
      const details = await page.request.get(url + '/details');
      assert.equal(details.status(), 200);
      for (const [response, file] of [
        [html, target],
        [await details.text(), project.details],
      ]) {
        assert.doesNotMatch(response, /__tenaoshi_initialized__|__tenaoshiAfterUpdate/);
        const digest = createHash('sha256').update(read(file)).digest('hex');
        assert.ok(response.includes('<h1 data-source="' + file.replaceAll('\\', '/') + ':'));
        assert.ok(response.includes('data-source-revision="' + digest + '"'));
      }
      const client = await page.request.get(url + '/' + key.replaceAll('\\', '/'));
      assert.equal(client.status(), 200);
      assert.match(await client.text(), /__tenaoshiAfterUpdate/);
    }
    assert.match(html, /<html[^>]*data-tenaoshi-defer/);
  }
  if (project.pageStylesheet) {
    // Compile both webpack entries before the CSS-only check. Otherwise Fast
    // Refresh can reload the home page during the first trip to /details.
    const details = await page.request.get(url + '/details');
    assert.equal(details.status(), 200);
  }
  await filterProjects(page, url);
  // SolidStart's dev toolbar lazily imports the error viewer after hydration.
  // Leaving the standalone page mid-import raises a pageerror in Firefox.
  if (solidStart) await page.waitForLoadState('networkidle');
  console.log(name, 'PASS: filtering and search');

  const frame = page.frameLocator('iframe[title="App preview"]');
  const header = frame.locator('header#overview');
  const h1 = header.locator('h1');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const undo = button('Undo');
  async function openEditor() {
    await page.goto(editor);
    await page.locator('.connection-label[data-state="ready"]').waitFor();
    await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
    await expect(h1).toHaveText(title);
    if (project.pageStylesheet) {
      const home = await h1.evaluate(() => location.href);
      await h1.evaluate(() => location.assign(new URL('details', location.href)));
      const details = frame.getByRole('heading', { name: 'Details', exact: true });
      await details.waitFor();
      await details.evaluate((_, url) => location.assign(url), home);
      await expect(h1).toHaveText(title);
      await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
    }
  }
  async function checkRevision(element, file) {
    const code = read(file);
    const id = await element.getAttribute('data-source');
    assert.ok(id, 'Missing source ID for ' + relative(app, file));
    const [, path, line, column] = id.match(/^(.+?):(\d+):(\d+)(?::[a-f0-9]{8})?$/);
    if (name === 'next') assert.match(id, /:[a-f0-9]{8}$/);
    assert.equal(resolve(app, path), file);
    assert.ok(
      code
        .split('\n')
        [Number(line) - 1].slice(Number(column) - 1)
        .startsWith('<h1>'),
    );
    await expect(element).toHaveAttribute(
      'data-source-revision',
      createHash('sha256').update(code).digest('hex'),
      { timeout: 15000 },
    );
  }
  await openEditor();
  if (routed) assert.equal(await h1.evaluate(() => location.pathname), '/');
  if (name === 'next' || routed) {
    assert.equal(await h1.evaluate(() => window.__tenaoshiHydrated), true);
    await checkRevision(h1, target);
  }
  if (solidStart) {
    await expect(frame.locator('script[data-start-url]')).toHaveAttribute('data-start-url', '/');
    await expect(frame.locator('script[data-tenaoshi-bridge]')).toHaveCount(1);
  }
  if (solid || ['react', 'vue', 'svelte'].includes(name)) {
    const layer = page.locator('.layer-select').filter({ hasText: projects[0].name }).first();
    await layer.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        layer.evaluate((button) => {
          const rect = button.getBoundingClientRect();
          return button.contains(
            document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
          );
        }),
      )
      .toBe(true);
    await layer.hover();
    await layer.click();
    await expect(frame.locator('tbody tr').first().locator('b')).toHaveAttribute(
      'data-tenaoshi-selected',
    );
    await button('Preview').click();
    await frame.getByRole('textbox', { name: 'プロジェクト名で検索' }).fill('ウェブ');
    const row = frame.locator('tbody tr:visible b');
    await expect(row).toHaveText([projects[0].name]);
    await button('Select').click();
    await row.click();
    await expect(row).toHaveAttribute('data-tenaoshi-selected');
    await expect(page.locator('.selection-summary')).toContainText(
      'This source can render multiple rows.',
    );
    await page.keyboard.press('Delete');
    await expect(row).toHaveText(projects[0].name);
    await expect(undo).toBeDisabled();
    assert.deepEqual(sources(project), original);
    console.log(name, 'PASS: repeated-row warning and Delete protection');
  }
  if (project.mixed) await expect(header).toHaveCSS('isolation', 'isolate');
  const expectInitialDocument = solidStart && (await trackDocument(h1));
  const stamp = await h1.getAttribute('data-source');
  const match = stamp?.match(/^(.+?):(\d+):(\d+)(?::[a-f0-9]{8})?$/);
  assert.ok(match, 'Missing heading source position: ' + stamp);
  assert.equal(resolve(app, match[1]), target);
  const line = original[key].split('\n')[Number(match[2]) - 1];
  assert.ok(line.slice(Number(match[3]) - 1).startsWith('<h1>'), stamp);
  await page.locator('.layer-select').filter({ hasText: title }).click();
  await expect(h1).toHaveAttribute('data-tenaoshi-selected');
  const field = page.getByRole('textbox', { name: 'Text content', exact: true });
  await expect(field).toHaveValue(title);
  await expect(field).toBeEditable();
  await field.click();
  await field.fill(replacement);
  await expect(field).toHaveValue(replacement);
  await button('Apply text').click();
  await expect(h1).toHaveText(replacement, { timeout: 15000 });
  if (name === 'next' || routed) await checkRevision(h1, target);
  if (project.mixed) {
    await expect(h1).toHaveAttribute('data-tenaoshi-selected');
    await expect(field).toHaveValue(replacement);
    await expect(header).toHaveCSS('isolation', 'isolate');
  }
  assert.deepEqual(sources(project), {
    ...original,
    [key]: original[key].replace(title, replacement),
  });
  await undo.click();
  await expect(h1).toHaveText(title, { timeout: 15000 });
  assert.deepEqual(sources(project), original);
  if (solidStart) {
    await checkRevision(h1, target);
    await expectInitialDocument(h1);
  }
  console.log(name, 'PASS: heading source, save, preview and Undo');
  if (compat) {
    assert.deepEqual(errors, []);
    return;
  }

  await openEditor();
  if (['vue', 'svelte', 'astro', 'astro-react', 'html'].includes(name)) {
    await verifyTemplateStyles({
      page,
      button,
      h1,
      header,
      original,
      key,
      css,
      project,
      readSources: () => sources(project),
    });
    if (project.mixed) await filterProjects(page, url);
    await openEditor();
  }
  const headerLabel = name === 'html' ? 'main' : project.mixed ? 'overview' : 'header';
  const parent = name === 'html' ? frame.locator('main') : header;
  await page.locator('.layer-select[title="' + headerLabel + '"]').click();
  await expect(parent).toHaveAttribute('data-tenaoshi-selected');
  await button('Text').click();
  const child = parent.locator(':scope > span');
  await button(
    name === 'html' ? 'Insert <span> inside <main>' : 'Insert <span> inside <header>',
  ).click();
  if (name === 'html') {
    await page
      .locator('[role="status"]')
      .filter({ hasText: 'UNSUPPORTED_OPERATION: Choose explicitly closed static elements' })
      .first()
      .waitFor({ state: 'attached' });
    await expect(child).toHaveCount(0);
    assert.deepEqual(sources(project), original);
    await expect(undo).toBeDisabled();
    console.log(name, 'PASS: complex HTML insertion refused without a write');
  } else {
    await expect(child).toHaveText('New text', { timeout: 15000 });
    if (project.mixed) {
      await expect(child).toHaveAttribute('data-tenaoshi-selected');
      await expect(header).toHaveCSS('isolation', 'isolate');
    }
    const after = sources(project);
    const jsx = /\.[jt]sx$/.test(target);
    const attribute = solid ? 'class' : 'className';
    const markup = jsx
      ? '<span ' + attribute + '="overview-span">New text</span>'
      : '<span>New text</span>';
    const expected = {
      ...original,
      [key]: original[key].replace('</header>', (jsx ? '  ' : '') + markup + '</header>'),
    };
    if (jsx) {
      await expect(child).toHaveClass('overview-span');
      await expect(child).toHaveCSS('display', 'inline-block');
      expected[css] = original[css].replace(
        '@media',
        '.overview-span {\n  width: 120px;\n  height: 32px;\n  display: inline-block;\n}\n@media',
      );
    }
    assert.deepEqual(after, expected);
    if (solid) {
      await expect(child).toHaveAttribute('data-tenaoshi-selected');
      await expect(child).toHaveCSS('width', '120px');
      const width = page.getByRole('textbox', { name: 'Width', exact: true });
      await width.fill('157');
      await width.press('Enter');
      const resized = { ...after, [css]: after[css].replace('width: 120px;', 'width: 157px;') };
      await expect.poll(() => sources(project)[css]).toBe(resized[css]);
      await expect(child).toHaveCSS('width', '157px');
      assert.deepEqual(sources(project), resized);
      await undo.click();
      await expect(child).toHaveCSS('width', '120px');
      assert.deepEqual(sources(project), after);
      console.log(name, 'PASS: width change in stylesheet and Undo');
    }
    await undo.click();
    await expect(child).toHaveCount(0, { timeout: 15000 });
    await expect(h1).toHaveText(title);
    assert.deepEqual(sources(project), original);
    console.log(name, 'PASS: header insertion and Undo', markup);
  }
  if (['vue', 'svelte', 'astro', 'astro-react', 'html', 'nuxt'].includes(name)) {
    await openEditor();
    await verifyTemplateStructure({
      page,
      header,
      button,
      project,
      key,
      original,
      readSources: () => sources(project),
    });
  }
  const checkStructure = (file) =>
    verifySolidStructure({
      page,
      frame,
      button,
      original,
      readSources: () => sources(project),
      key: relative(app, file),
      css,
      details: file === project.details,
    });
  if (solid) await checkStructure(target);
  if (name === 'next' && !project.pageStylesheet) {
    await openEditor();
    await verifyRouteStructure({
      page,
      parent: header,
      undo,
      original,
      key,
      readSources: () => sources(project),
    });
    await checkRevision(h1, target);
    await h1.click();
    await expect(field).toHaveValue(title);
    await page.getByRole('combobox', { name: 'Edit styles in', exact: true }).click();
    await page.getByRole('option', { name: 'New class in style.css', exact: true }).click();
    const width = page.getByRole('textbox', { name: 'Width', exact: true });
    await width.fill('157');
    await width.press('Enter');
    await expect(h1).toHaveCSS('width', '157px', { timeout: 15000 });
    await expect.poll(() => read(join(app, css))).toContain('width: 157px;');
    const className = await h1.getAttribute('class');
    assert.match(className, /^[a-z][a-z0-9-]*$/);
    assert.equal(read(target), original[key].replace('<h1>', '<h1 className="' + className + '">'));
    assert.equal(
      read(join(app, css)),
      original[css].replace('@media', '.' + className + ' {\n  width: 157px;\n}\n@media'),
    );
    await undo.click();
    await expect(h1).not.toHaveCSS('width', '157px', { timeout: 15000 });
    assert.deepEqual(sources(project), original);
    console.log(name, 'PASS: authored CSS width and class, refresh and Undo');
  }
  if ((name === 'next' && !project.pageStylesheet) || project.details) {
    if (project.details) await openEditor();
    const expectSameDocument = await trackDocument(h1);
    if (name === 'nuxt') {
      await checkRevision(h1, target);
      assert.equal(await h1.evaluate(() => window.__tenaoshiHydrated), true);
      await verifyTemplateStyles({
        page,
        button,
        h1,
        header,
        original,
        key,
        css,
        project,
        readSources: () => sources(project),
      });
      await checkRevision(h1, target);
    }
    if (name === 'nuxt' || name === 'next') {
      await h1.click();
      await expect(field).toHaveValue(title);
    }
    await button('Preview').click();
    await frame.getByRole('link', { name: 'Details', exact: true }).click();
    const details = frame.locator('main h1');
    await expect(details).toHaveText('Details');
    await expectSameDocument(details);
    await button('Select').click();
    if (name === 'nuxt' || name === 'next') {
      await expect(frame.locator('[data-tenaoshi-selected]')).toHaveCount(0);
      await expect(field).toHaveCount(0);
      await page.keyboard.press('Delete');
      await expect(undo).toBeDisabled();
      assert.deepEqual(sources(project), original);
    }
    const file = project.details ?? join(src, 'details/page.jsx');
    const source = read(file);
    await checkRevision(details, file);
    await details.click();
    await expect(field).toHaveValue('Details');
    await expect(field).toBeEditable();
    await field.click();
    await field.fill('More details');
    await expect(field).toHaveValue('More details');
    await button('Apply text').click();
    await expect(details).toHaveText('More details', { timeout: 15000 });
    assert.deepEqual(sources(project), {
      ...original,
      [relative(app, file)]: source.replace('>Details<', '>More details<'),
    });
    await checkRevision(details, file);
    await undo.click();
    await expect(details).toHaveText('Details', { timeout: 15000 });
    await checkRevision(details, file);
    assert.deepEqual(sources(project), original);
    if (solidStart) await expectSameDocument(details);
    console.log(name, 'PASS: client navigation, revision and Undo');
    if (name === 'nuxt' || name === 'next') {
      await verifyRouteStructure({
        page,
        parent: frame.locator('main'),
        undo,
        original,
        key: relative(app, file),
        readSources: () => sources(project),
      });
      await checkRevision(details, file);
    }
    if (name === 'nuxt') {
      await verifyTemplateStyles({
        page,
        button,
        h1: details,
        original,
        key: relative(app, file),
        css: relative(app, join(app, project.srcDir, 'details.css')),
        project,
        readSources: () => sources(project),
        beforeConflict: async () => {
          await details.evaluate(() => history.back());
          await expect(h1).toHaveText(title);
          await expect(frame.locator('[data-tenaoshi-selected]')).toHaveCount(0);
          await expect(field).toHaveCount(0);
          await checkRevision(h1, target);
          await expectSameDocument(h1);
        },
      });
      await expect(field).toHaveCount(0);
      await page.keyboard.press('Delete');
      await expect(undo).toBeDisabled();
      assert.deepEqual(sources(project), original);
      console.log(name, 'PASS: no stale selection or approval after Back');
    }
    if (solidStart) {
      await checkStructure(file);
      await checkRevision(details, file);
      await expectSameDocument(details);
    }
  }
  if (name === 'next' && !project.pageStylesheet) {
    const details = frame.locator('main h1');
    const file = join(src, 'details/page.jsx');
    const source = read(file);

    await details.click();
    await page.getByLabel('Writeback mode').selectOption('staged');
    await expect(field).toHaveValue('Details');
    await field.fill('Draft');
    await button('Apply text').click();
    await button('Review changes').click();
    const dialog = page.getByRole('dialog', { name: 'Source changes' });
    await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
    const external = source.replace('>Details<', '>External<');
    try {
      writeFileSync(file, external);
      await expect(
        dialog.getByText('Source changed during review.', { exact: false }),
      ).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toHaveCount(
        0,
      );
      assert.equal(read(file), external);
    } finally {
      writeFileSync(file, source);
    }
    console.log(name, 'PASS: external change blocked approval');
  }
  if (name === 'sveltekit') {
    await openEditor();
    await verifyKitRoutes({
      page,
      frame,
      button,
      field,
      original,
      readSources: () => sources(project),
    });
  }
  if (name === 'astro-react') {
    await openEditor();
    const favorite = frame.locator('astro-island:not([ssr]) #favorite');
    await expect(favorite).toHaveText('お気に入り');
    assert.equal(
      await frame
        .locator('script')
        .evaluateAll(
          (scripts) =>
            scripts.filter((s) => s.textContent.includes('__tenaoshi_initialized__')).length,
        ),
      1,
    );
    const islandKey = relative(app, join(src, 'Favorite.jsx'));
    const readStamp = async () => {
      const id = await favorite.getAttribute('data-source');
      assert.ok(
        id && resolve(app, id.replace(/:\d+:\d+(?::[a-f0-9]+)?$/, '')) === join(app, islandKey),
        id,
      );
    };
    await readStamp();
    await button('Preview').click();
    await favorite.click();
    await expect(favorite).toHaveAttribute('aria-pressed', 'true');
    await button('Select').click();
    await favorite.click();
    await expect(favorite).toHaveAttribute('data-tenaoshi-selected');
    await expect(field).toHaveValue('お気に入り');
    await field.fill('保存する');
    await button('Apply text').click();
    await expect(favorite).toHaveText('保存する', { timeout: 15000 });
    await readStamp();
    assert.deepEqual(sources(project), {
      ...original,
      [islandKey]: original[islandKey].replace('お気に入り', '保存する'),
    });
    await undo.click();
    await expect(favorite).toHaveText('お気に入り', { timeout: 15000 });
    await readStamp();
    assert.deepEqual(sources(project), original);
    console.log(name, 'PASS: hydrated React Island source, save, refresh and Undo');
  }
  assert.deepEqual(errors, []);
}
