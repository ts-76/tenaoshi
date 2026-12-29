import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect } from 'playwright/test';

const fixtures = {
  vue: `<script setup>
import {ref} from 'vue';
const on = ref(false);
</script>
<template>
<header><button @click="on = !on">Toggle</button>
<h1 :class="{active:on}" :style="{width:on?'210px':'180px'}">Board {{ on ? 2 : 1 }}</h1></header>
</template>`,
  svelte: `<script>let on = $state(false);</script>
<header><button onclick={()=>on=!on}>Toggle</button>
<h1 class:active={on} style:width={on?'210px':'180px'}>Board {on ? 2 : 1}</h1></header>`,
  solid: `import {createSignal} from 'solid-js';
export default function Overview(){
 const [on,setOn] = createSignal(false);
 return <header><button onClick={()=>setOn(!on())}>Toggle</button>
 <h1 classList={{active:on()}}>Board</h1><p>Value {on()}</p></header>
}`,
  astro: `---
const on = false;
---
<header><button>Toggle</button>
<h1 class:list={{active:on}} style={{width:on?'210px':'180px'}}>Board</h1><p>Value {on}</p></header>
<script>document.querySelector('header button').onclick=()=>document.querySelector('header h1').classList.toggle('active')</script>`,
};
export function dynamicFixture({ name, target }) {
  assert.ok(fixtures[name]);
  writeFileSync(target, fixtures[name]);
}
export async function checkDynamic(project, page, url, editor) {
  const { name, target } = project;
  const original = fixtures[name];
  const read = () => readFileSync(target, 'utf8');
  const frame = page.frameLocator('iframe[title="App preview"]');
  const heading = frame.locator('header h1');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = page.getByRole('textbox', { name: 'Text content', exact: true });
  const mixed = ['vue', 'svelte'].includes(name);
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await heading.click();
  await expect(field).toHaveValue('Board');
  await expect(page.locator('.selection-summary details')).toContainText('Style');
  await field.fill('Plan');
  await button('Apply text').click();
  await expect(heading).toHaveText(mixed ? 'Plan 1' : 'Plan');
  assert.equal(read(), original.replace('Board', 'Plan'));
  await button('Preview').click();
  await frame.locator('header button').click();
  await expect(heading).toContainClass('active');
  if (mixed) {
    await expect(heading).toHaveText('Plan 2');
    await expect(heading).toHaveCSS('width', '210px');
  }
  await button('Select').click();
  await button('Undo').click();
  await expect.poll(read).toBe(original);
  await expect(heading).toHaveText(/^Board/);
  if (!mixed) {
    await frame.locator('header p').click();
    await expect(page.locator('.selection-summary details')).toContainText('Text');
    await expect(field).toHaveCount(0);
  }
  await expect(button('Undo')).toBeDisabled();
  console.log(name, 'PASS: dynamic bindings, authored text, state change and Undo');
}
