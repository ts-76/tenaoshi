import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect } from 'playwright/test';

const fixtures = {
  vue: `<script setup>
import {ref} from 'vue';
const on=ref(false);
</script>
<template><header>
<button @click="on=!on">Toggle</button>
<h1 class="dynamic-title" :style="{color: on ? 'red' : 'blue'}">Board</h1>
</header></template>`,
  svelte: `<script>
let on=$state(false);
</script>
<header>
<button onclick={()=>on=!on}>Toggle</button>
<h1 class="dynamic-title" style:color={on ? 'red' : 'blue'}>Board</h1>
</header>`,
  solid: `import {createSignal} from 'solid-js';
export default function Overview(){
 const [on,setOn]=createSignal(false);
 return <header>
 <button onClick={()=>setOn(!on())}>Toggle</button>
 <h1 class="dynamic-title" style={{color: on() ? 'red' : 'blue'}}>Board</h1>
 </header>
}`,
  astro: `---
const on = false;
---
<header>
<button>Toggle</button>
<h1 class="dynamic-title" style={{color: on ? 'red' : 'blue'}}>Board</h1>
</header>
<script>
 const title=document.querySelector('.dynamic-title');
 document.querySelector('header button').onclick=()=>{
   title.style.color=title.style.color==='red'?'blue':'red';
 };
</script>`,
};
const bindings = {
  vue: ':class="{ lit: on }"',
  svelte: 'class:lit={on}',
  solid: 'classList={{ lit: on() }}',
  astro: 'class:list={{ lit: on }}',
};
export function dimensionFixture(project) {
  const { name, target, src } = project;
  project.dimensions = true;
  dynamicStylesFixture(project);
  writeFileSync(
    target,
    fixtures[name]
      .replace('class="dynamic-title"', 'id="metric" class="label dynamic-title" ' + bindings[name])
      .replace('title.style.color=', "title.classList.toggle('lit');title.style.color="),
  );
  const css = join(src, 'style.css');
  writeFileSync(
    css,
    read(css).replace(declaration, '.dynamic-title { width: 180px; height: 68px; }'),
  );
}
const declaration = '.dynamic-title { width: 180px; }';
const read = (path) => readFileSync(path, 'utf8');
export function dynamicStylesFixture({ name, src, target }) {
  assert.ok(fixtures[name]);
  writeFileSync(target, fixtures[name]);
  const css = join(src, 'style.css');
  writeFileSync(css, read(css) + '\n' + declaration + '\n');
}

export async function checkDynamicStyles(
  { name, app, src, target, dimensions },
  page,
  url,
  editor,
) {
  const css = join(src, 'style.css');
  const original = read(css);
  const component = dimensions ? read(target) : fixtures[name];
  const rule = dimensions ? '.dynamic-title { width: 180px; height: 68px; }' : declaration;
  const frame = page.frameLocator('iframe[title="App preview"]');
  const h1 = frame.locator('header h1');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  const destination = page.getByRole('combobox', { name: 'Edit styles in', exact: true });
  async function toggle(width, height = '68px') {
    await button('Preview').click();
    for (const color of ['rgb(255, 0, 0)', 'rgb(0, 0, 255)']) {
      await frame.locator('header button').click();
      await expect(h1).toHaveCSS('color', color);
      await expect(h1).toHaveCSS('width', width);
      if (dimensions) {
        await expect(h1).toHaveCSS('height', height);
        await expect(h1).toHaveAttribute('id', 'metric');
        await expect(h1).toContainClass('label');
        expect(await h1.evaluate((el) => el.classList.contains('lit'))).toBe(
          color === 'rgb(255, 0, 0)',
        );
      }
    }
    await button('Select').click();
  }
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await expect(h1).toHaveCSS('color', 'rgb(0, 0, 255)');
  await expect(h1).toHaveCSS('width', '180px');
  await toggle('180px');
  await h1.click();
  await expect(h1).toHaveAttribute('data-tenaoshi-selected');
  await page.getByLabel('Writeback mode').selectOption('staged');
  const dialog = page.getByRole('dialog', { name: 'Source changes' });
  const restrictions = page.locator('.inspector-scroll details').filter({
    has: page.getByText('Unavailable edits', { exact: true }),
  });
  await expect(restrictions).toContainText(
    'With a dynamic color, choose an existing external CSS width or height.',
  );
  async function review(px, property = 'width') {
    await destination.click();
    await page
      .getByRole('option', { name: '.dynamic-title · Base · style.css', exact: true })
      .click();
    const field =
      property === 'width' ? width : page.getByRole('textbox', { name: 'Height', exact: true });
    await expect(field).toBeEditable();
    await field.fill(String(px));
    await field.press('Enter');
    await button('Review changes').click();
    await expect(dialog.locator('pre')).toHaveCount(1);
    await expect(
      dialog.getByLabel('Diff for ' + relative(app, css), { exact: true }),
    ).toContainText(property + ': ' + px + 'px;');
    assert.equal(read(css), original);
    assert.equal(read(target), component);
  }
  await review(240);
  await button('Apply changes').click();
  await expect(button('Review changes')).toHaveCount(0);
  await expect(h1).toHaveCSS('width', '240px');
  await toggle('240px');
  assert.equal(read(css), original.replace(rule, rule.replace('180px', '240px')));
  assert.equal(read(target), component);
  await button('Undo').click();
  await expect(h1).toHaveCSS('width', '180px');
  await expect(h1).toHaveCSS('color', 'rgb(0, 0, 255)');
  assert.equal(read(css), original);
  assert.equal(read(target), component);
  await expect(button('Undo')).toBeDisabled();
  if (dimensions) {
    await h1.click();
    await review(82, 'height');
    await button('Apply changes').click();
    await expect(button('Review changes')).toHaveCount(0);
    await toggle('180px', '82px');
    assert.equal(read(css), original.replace(rule, rule.replace('68px', '82px')));
    assert.equal(read(target), component);
    await button('Undo').click();
    await expect(h1).toHaveCSS('height', '68px');
    assert.equal(read(css), original);
  }
  await h1.click();
  await review(260);
  const external = original.replace(rule, rule.replace('180px', '190px'));
  writeFileSync(css, external);
  await expect(dialog.getByText('Source changed during review.', { exact: false })).toBeVisible();
  await expect(button('Apply changes')).toHaveCount(0);
  await button('Discard changes').click();
  await expect(button('Undo')).toBeDisabled();
  await expect(h1).toHaveCSS('width', '190px');
  assert.equal(read(css), external);
  assert.equal(read(target), component);
  console.log(
    name,
    'PASS: dynamic color, reviewed external width, state changes, Undo and conflict',
  );
}
