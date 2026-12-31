import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { expect } from 'playwright/test';
import { expectLayerSelection } from './layer-actions.mjs';
export function mixedFixture({ name, target }) {
  writeFileSync(
    target,
    name === 'astro'
      ? `---
const count = 7;
---
<header><h1>Score <!--keep-->{count}</h1><p>{count} points</p><span>A{count}B</span></header>`
      : `import {createSignal} from 'solid-js';
export default function Overview(){
 const [count,setCount]=createSignal(7);
 return <header><button onClick={()=>setCount(8)}>Increment</button><h1>Score {/*keep*/}{count()}</h1><p>{count()} points</p><span>A{count()}B</span></header>
}`,
  );
}
export async function checkMixed({ name, target }, page, url, editor) {
  const read = () => readFileSync(target, 'utf8');
  const before = read();
  const frame = page.frameLocator('iframe[title="App preview"]');
  const button = (label) => page.getByRole('button', { name: label, exact: true });
  const field = page.getByRole('textbox', { name: 'Text content', exact: true });
  await page.goto(editor);
  await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
  await page.getByLabel('Writeback mode').selectOption('staged');
  for (const [tag, literal, replacement] of [
    ['h1', 'Score', 'Total'],
    ['p', 'points', 'units'],
  ]) {
    const node = frame.locator('header ' + tag);
    const revision = (code) =>
      expect(node).toHaveAttribute(
        'data-source-revision',
        createHash('sha256').update(code).digest('hex'),
        { timeout: 15000 },
      );
    await revision(before);
    await node.click();
    await expectLayerSelection(page, node);
    await expect(field).toHaveValue(literal);
    await field.click();
    await field.fill(replacement);
    await button('Apply text').click();
    if (tag === 'h1') {
      const other = frame.locator('header p');
      await other.click();
      await expectLayerSelection(page, other);
      await expect(field).toHaveValue('points');
      await field.fill('Unexpected');
      await button('Apply text').click();
      await expect(
        page
          .getByText(
            'Select the first layer and apply its fixed text before editing another layer.',
          )
          .first(),
      ).toBeVisible();
      // Rejected text stays in the field until the user cancels it.
      await expect(field).toHaveValue('Unexpected');
      await field.press('Escape');
      await expect(field).toHaveValue('points');
      await node.click();
      await expectLayerSelection(page, node);
    }
    await button('Review changes').click();
    const diff = page.getByRole('dialog', { name: 'Source changes' }).locator('pre');
    await expect(diff).toContainText(replacement);
    await expect(diff).not.toContainText('Unexpected');
    assert.equal(read(), before);
    await button('Apply changes').click();
    await expect(button('Review changes')).toHaveCount(0);
    const after = before.replace(literal, replacement);
    assert.equal(read(), after);
    await revision(after);
    const rendered = tag === 'h1' ? replacement + ' 7' : '7 ' + replacement;
    await expect(node).toHaveText(rendered);
    if (name === 'solid') {
      await button('Preview').click();
      await frame.locator('header button').click();
      await expect(node).toHaveText(rendered.replace('7', '8'));
      await button('Select').click();
    }
    await button('Undo').click();
    await revision(before);
    assert.equal(read(), before);
  }
  if (name === 'solid') {
    const heading = frame.locator('header h1');
    for (const [value, expected] of [
      ['A & B', 'Score'],
      ['Again', 'A & B'],
    ]) {
      await heading.click();
      await expectLayerSelection(page, heading);
      await expect(field).toHaveValue(expected);
      await field.fill(value);
      await button('Apply text').click();
      await button('Review changes').click();
      await button('Apply changes').click();
      await expect(button('Review changes')).toHaveCount(0);
      await expect(heading).toHaveText(value + ' 7');
      await expect(heading).toHaveAttribute(
        'data-source-revision',
        createHash('sha256').update(read()).digest('hex'),
      );
    }
    await button('Undo').click();
    await expect(heading).toHaveText('A & B 7');
    await button('Undo').click();
    await expect(heading).toHaveText('Score 7');
    assert.equal(read(), before);
  }
  const ambiguous = frame.locator('header span');
  await ambiguous.click();
  await expectLayerSelection(page, ambiguous);
  await expect(page.locator('.selection-summary details')).toContainText('Text');
  await expect(field).toHaveCount(0);
  console.log(name, 'PASS: fixed text on each side, comments, expression and Undo');
}
