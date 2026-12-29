import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect } from 'playwright/test';

const fixtures = {
  vue: `<script setup>
import {ref} from 'vue';
const on = ref(true);
</script>
<template>
<header><button @click="on = !on">Toggle</button>
<h1 class="workspace" :class="{ active: on }">Board</h1></header>
</template>`,
  svelte: `<script>
let on = $state(true);
</script>
<header><button onclick={()=>on=!on}>Toggle</button>
<h1 class="workspace" class:active={on}>Board</h1></header>`,
  solid: `import {createSignal} from 'solid-js';
import './style.css';
export default function Overview(){
 const [on,setOn] = createSignal(true);
 return <header><button onClick={()=>setOn(!on())}>Toggle</button>
 <h1 class="workspace" classList={{ active: on() }}>Board</h1></header>
}`,
  astro: `---
const on = true;
---
<header><button>Toggle</button>
<h1 class="workspace" class:list={{ active: on }}>Board</h1></header>
<script>document.querySelector('header button').onclick=()=>document.querySelector('header h1').classList.toggle('active')</script>`,
};

export function dynamicClassesFixture({ name, target }) {
  assert.ok(fixtures[name]);
  writeFileSync(target, fixtures[name]);
}

export async function checkDynamicClasses({ name, app, src, target }, page, url, editor) {
  const css = join(src, 'style.css');
  const read = () => [target, css].map((file) => readFileSync(file, 'utf8'));
  const original = read();
  const frame = page.frameLocator('iframe[title="App preview"]');
  const heading = frame.locator('header h1');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const toggle = frame.getByRole('button', { name: 'Toggle', exact: true });
  async function verifyToggle(extra) {
    // A staged preview can already show the new class while Astro is reloading.
    if (name === 'astro')
      await expect(heading).toHaveAttribute(
        'data-source-revision',
        createHash('sha256').update(readFileSync(target)).digest('hex'),
        { timeout: 15000 },
      );
    await button('Preview').click();
    const enabled = await heading.evaluate((el) => el.classList.contains('active'));
    for (const expected of [!enabled, enabled]) {
      await toggle.click();
      if (expected) await expect(heading).toContainClass('active');
      else await expect(heading).not.toContainClass('active');
      await expect(heading).toContainClass('workspace');
      if (extra) {
        await expect(heading).toContainClass(extra);
        await expect(heading).toHaveCSS('width', '240px');
      }
    }
    await button('Select').click();
  }
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await expect(heading).toContainClass('active');
  await verifyToggle();
  const before = await heading.evaluate((el) => getComputedStyle(el).width);
  await heading.click();
  await expect(heading).toHaveAttribute('data-tenaoshi-selected');
  await page.getByLabel('Writeback mode').selectOption('staged');
  await page.getByRole('combobox', { name: 'Edit styles in', exact: true }).click();
  await page.getByRole('option', { name: 'New class in style.css', exact: true }).click();
  const width = page.getByRole('textbox', { name: 'Width', exact: true });
  await width.fill('240');
  await width.press('Enter');
  await button('Review changes').click();
  const dialog = page.getByRole('dialog', { name: 'Source changes' });
  await expect(dialog.locator('pre')).toHaveCount(2);
  const diff = (file) => dialog.getByLabel('Diff for ' + relative(app, file), { exact: true });
  const change = await diff(target).innerText();
  const added = change.match(/class="workspace ([a-z][a-z0-9-]*)"/)?.[1];
  assert.ok(added && added !== 'active', change);
  await expect(diff(css)).toContainText('.' + added + ' {');
  await expect(diff(css)).toContainText('width: 240px;');
  assert.deepEqual(read(), original);
  await button('Apply changes').click();
  await expect(button('Review changes')).toHaveCount(0);
  await expect(heading).toHaveCSS('width', '240px', { timeout: 15000 });
  await expect(heading).toContainClass(added);
  assert.deepEqual(read(), [
    original[0].replace('class="workspace"', 'class="workspace ' + added + '"'),
    original[1].replace('@media', '.' + added + ' {\n  width: 240px;\n}\n@media'),
  ]);
  await verifyToggle(added);
  await button('Undo').click();
  await expect(heading).not.toContainClass(added);
  await expect(heading).toHaveCSS('width', before);
  await verifyToggle();
  assert.deepEqual(read(), original);
  console.log(name, 'PASS: independent class, reviewed source and CSS, toggle and Undo');
}
