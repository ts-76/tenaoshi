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
const declaration = '.dynamic-title { width: 180px; }';
const read = (path) => readFileSync(path, 'utf8');
export function dynamicStylesFixture({ name, src, target }) {
  assert.ok(fixtures[name]);
  writeFileSync(target, fixtures[name]);
  const css = join(src, 'style.css');
  writeFileSync(css, read(css) + '\n' + declaration + '\n');
}

export async function checkDynamicStyles({ name, app, src, target }, page, url, editor) {
  const css = join(src, 'style.css');
  const original = read(css);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const h1 = frame.locator('header h1');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  const destination = page.getByRole('combobox', { name: 'Edit styles in', exact: true });
  async function toggle(width) {
    await button('Preview').click();
    for (const color of ['rgb(255, 0, 0)', 'rgb(0, 0, 255)']) {
      await frame.locator('header button').click();
      await expect(h1).toHaveCSS('color', color);
      await expect(h1).toHaveCSS('width', width);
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
    'With a dynamic color, only an existing external CSS width is editable.',
  );
  async function review(px) {
    await destination.click();
    await page
      .getByRole('option', { name: '.dynamic-title · Base · style.css', exact: true })
      .click();
    await expect(width).toBeEditable();
    await width.fill(String(px));
    await width.press('Enter');
    await button('Review changes').click();
    await expect(dialog.locator('pre')).toHaveCount(1);
    await expect(
      dialog.getByLabel('Diff for ' + relative(app, css), { exact: true }),
    ).toContainText('width: ' + px + 'px;');
    assert.equal(read(css), original);
    assert.equal(read(target), fixtures[name]);
  }
  await review(240);
  await button('Apply changes').click();
  await expect(button('Review changes')).toHaveCount(0);
  await expect(h1).toHaveCSS('width', '240px');
  await toggle('240px');
  assert.equal(read(css), original.replace(declaration, declaration.replace('180px', '240px')));
  assert.equal(read(target), fixtures[name]);
  await button('Undo').click();
  await expect(h1).toHaveCSS('width', '180px');
  await expect(h1).toHaveCSS('color', 'rgb(0, 0, 255)');
  assert.equal(read(css), original);
  assert.equal(read(target), fixtures[name]);
  await expect(button('Undo')).toBeDisabled();
  await h1.click();
  await review(260);
  const external = original.replace(declaration, declaration.replace('180px', '190px'));
  writeFileSync(css, external);
  await expect(dialog.getByText('Source changed during review.', { exact: false })).toBeVisible();
  await expect(button('Apply changes')).toHaveCount(0);
  await button('Discard changes').click();
  await expect(button('Undo')).toBeDisabled();
  await expect(h1).toHaveCSS('width', '190px');
  assert.equal(read(css), external);
  assert.equal(read(target), fixtures[name]);
  console.log(
    name,
    'PASS: dynamic color, reviewed external width, state changes, Undo and conflict',
  );
}
