import assert from 'node:assert/strict';
import { join } from 'node:path';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { expect } from 'playwright/test';

const fixtures = {
  vue: `<script setup>
import {ref} from 'vue';
const on = ref(false);
const filtered = ref(false);
const reversed = ref(false);
</script>
<template>
<header><button @click="on = !on">Toggle</button>
<h1 :class="{active:on}" :style="{width:on?'210px':'180px'}">Board {{ on ? 2 : 1 }}</h1></header>
<button id="reverse" @click="reversed=!reversed">Reverse</button>
<button id="filter" @click="filtered=!filtered">Filter</button>
<ul><li v-for='row in [{"id":"a","text":"Alpha"},{"id":"b","text":"Beta"}]' :key="row.id" :data-row-key="row.id">{{ row.text }}</li></ul>
<span v-if="filtered" id="filtered"></span>
<span v-if="reversed" id="reversed"></span>
</template>
<style>ul:has(~ #reversed){display:flex;flex-direction:column-reverse}ul:has(+ #filtered) [data-row-key="a"]{display:none}</style>`,
  svelte: `<script>
let on = $state(false);
let filtered = $state(false);
let reversed = $state(false);
</script>
<header><button onclick={()=>on=!on}>Toggle</button>
<h1 class:active={on} style:width={on?'210px':'180px'}>Board {on ? 2 : 1}</h1></header>
<h2>Commented<!-- note --></h2>
<button id="reverse" onclick={()=>reversed=!reversed}>Reverse</button>
<button id="filter" onclick={()=>filtered=!filtered}>Filter</button>
<ul>{#each [{"id":"a","text":"Alpha"},{"id":"b","text":"Beta"}] as row (row.id)}
  <li data-row-key={row.id}>{row.text}</li>
{/each}</ul>
{#if filtered}<span id="filtered"></span>{/if}
{#if reversed}<span id="reversed"></span>{/if}
<style>ul:has(~ #reversed){display:flex;flex-direction:column-reverse}ul:has(+ #filtered) [data-row-key="a"]{display:none}</style>`,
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
  let releaseTree;
  if (mixed) {
    // Hold the initial source revision until the first double-click reaches the editor.
    await page.routeWebSocket(
      (url) => url.pathname === '/__tenaoshi/ws',
      (socket) => {
        const server = socket.connectToServer();
        server.onMessage((value) => {
          const message = JSON.parse(value);
          if (!releaseTree && message.type === 'tree' && message.file?.endsWith('.' + name))
            releaseTree = () => socket.send(value);
          else socket.send(value);
        });
      },
    );
  }
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  if (mixed) {
    const toggle = frame.locator('header button');
    await toggle.dblclick();
    await expect.poll(() => !!releaseTree).toBe(true);
    await expect(toggle).not.toHaveAttribute('contenteditable', /.+/);
    releaseTree();
    await expect(toggle).toHaveAttribute('contenteditable', 'plaintext-only');
    await expect(page.locator('.canvas-error')).toHaveCount(0);
    await toggle.press('Escape');
    await expect(toggle).not.toHaveAttribute('contenteditable', /.+/);
    assert.equal(read(), original);
  }
  await heading.click();
  await expect(field).toHaveValue('Board');
  await expect(page.locator('.selection-summary details')).toContainText('Style');
  if (mixed) {
    const mode = page.getByLabel('Writeback mode');
    for (const value of ['instant', 'staged']) {
      await mode.selectOption(value);
      await heading.dblclick();
      await expect(
        page
          .locator('.canvas-error')
          .getByText('Edit the fixed text in Properties.', { exact: true }),
      ).toBeVisible();
      await expect(heading).not.toHaveAttribute('contenteditable', /.+/);
      await field.focus();
      await field.blur();
      await expect(field).toHaveValue('Board');
      await expect(heading).toHaveText('Board 1');
      await expect(button('Undo')).toBeDisabled();
      await expect(button('Review changes')).toHaveCount(0);
      assert.equal(read(), original);
    }
    await mode.selectOption('instant');
  }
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
  if (mixed) {
    const toggle = frame.locator('header button');
    await toggle.click();
    await expect(field).toHaveValue('Toggle');
    await toggle.dblclick();
    await expect(toggle).toHaveAttribute('contenteditable', 'plaintext-only');
    await toggle.fill('Switch');
    await toggle.blur();
    await expect.poll(read).toBe(original.replace('Toggle', 'Switch'));
    await button('Undo').click();
    await expect.poll(read).toBe(original);
    await expect(toggle).toHaveText('Toggle');
  }
  if (name === 'svelte') {
    const commented = frame.locator('header + h2');
    await commented.dblclick();
    await expect(commented).toHaveAttribute('contenteditable', 'plaintext-only');
    await commented.fill('Updated');
    await commented.blur();
    await expect.poll(read).toBe(original.replace('Commented', 'Updated'));
    await expect(commented).toHaveText('Updated');
    await button('Undo').click();
    await expect.poll(read).toBe(original);
    await expect(commented).toHaveText('Commented');
  }
  if (mixed) await checkKeyedRow(page, frame, field, button, read, original);
  console.log(name, 'PASS: dynamic bindings, authored text, state change and Undo');
}

async function checkKeyedRow(page, frame, field, button, read, original) {
  const row = frame.locator('[data-row-key="b"]');
  const first = frame.locator('[data-row-key="a"]');
  await button('Preview').click();
  const reversed = () =>
    row.evaluate(
      (el) =>
        el.getBoundingClientRect().top < el.previousElementSibling.getBoundingClientRect().top,
    );
  await frame.locator('#reverse').click();
  await expect.poll(reversed).toBe(true);
  await frame.locator('#filter').click();
  await expect(first).toBeHidden();
  await button('Select').click();
  await row.click();
  await expect(page.locator('.selection-summary')).toContainText(
    'Use Staged mode to review one keyed row.',
  );
  await expect(field).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(row).toHaveText('Beta');
  await expect(button('Undo')).toBeDisabled();
  assert.equal(read(), original);
  await page.getByLabel('Writeback mode').selectOption('staged');
  await expect(field).toHaveValue('Beta');
  await field.fill('Bravo');
  await button('Apply text').click();
  await button('Review changes').click();
  const dialog = page.getByRole('dialog', { name: 'Source changes' });
  await expect(dialog.locator('pre')).toContainText('"Bravo"');
  assert.equal(read(), original);
  await button('Apply changes').click();
  await expect(row).toHaveText('Bravo');
  await button('Preview').click();
  if (await first.isHidden()) await frame.locator('#filter').click();
  await expect(first).toBeVisible();
  if (await reversed()) await frame.locator('#reverse').click();
  await expect.poll(reversed).toBe(false);
  await expect(first).toHaveText('Alpha');
  await expect(row).toHaveText('Bravo');
  await button('Select').click();
  assert.equal(read(), original.replace('Beta', 'Bravo'));
  await button('Undo').click();
  await expect(row).toHaveText('Beta');
  assert.equal(read(), original);
  console.log('PASS: keyed data only after review and Undo');
}

export function constRowsFixture(project) {
  rowsFixture(project, true);
}
export function rowsFixture({ name, target, src }, named = false) {
  const data = named ? 'records' : '[{"id":"a","text":"Alpha"},{"id":"b","text":"Beta"}]';
  const list =
    name === 'vue'
      ? '<li v-for="row in records" :key="row.id" :data-row-key="row.id">{{ row.text }}</li>'
      : name === 'svelte'
        ? '{#each records as row (row.id)}<li data-row-key={row.id}>{row.text}</li>{/each}'
        : name === 'solid'
          ? `<For each={${data}}>{row => <li data-row-key={row.id}>{row.text}</li>}</For>`
          : `{${data}.map(row => <li ${name === 'react' ? 'key={row.id} ' : ''}data-row-key={row.id}>{row.text}</li>)}`;
  const header = `<header><input type="checkbox" id="reverse"/><input type="checkbox" id="filter"/><ul>${list}</ul></header>`;
  const imports = name === 'solid' ? "import {For} from 'solid-js';" : "import React from 'react';";
  const declaration = named
    ? 'const records = [ {id:"a", text:"Alpha"}, /* keep */ {id:"b", text:"Beta"} ];'
    : '';
  writeFileSync(
    target,
    name === 'vue'
      ? '<script setup>' + declaration + '</script><template>' + header + '</template>'
      : name === 'svelte'
        ? '<script>' + declaration + '</script>' + header
        : name === 'astro'
          ? (named ? '---\n' + declaration + '\n---\n' : '') + header
          : `${imports}${declaration}
export default function Overview() {return ${header}}`,
  );
  appendFileSync(
    join(src, 'style.css'),
    `
#reverse:checked ~ ul {display:flex; flex-direction:column-reverse}
#filter:checked ~ ul [data-row-key="a"] {display:none}
`,
  );
}
export async function checkRows({ name, target }, page, url, editor) {
  const read = () => readFileSync(target, 'utf8');
  const frame = page.frameLocator('iframe[title="App preview"]');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = page.getByRole('textbox', { name: 'Text content', exact: true });
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await checkKeyedRow(page, frame, field, button, read, read());
  console.log(name, 'PASS: keyed row after filtering and reversing display order');
}
