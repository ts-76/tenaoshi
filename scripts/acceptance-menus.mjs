// Drive controls that live in the editor's toolbar menus (Tools, Settings, Board settings, Export).
const panels = (page) => page.locator('.toolbar-menu-panel');

export const inToolbarMenu = (page, name) =>
  page
    .locator('.toolbar-menu-item')
    .and(page.getByRole('button', { name, exact: typeof name === 'string', includeHidden: true }));

async function reveal(page, control) {
  const id = await panels(page).filter({ has: control }).getAttribute('id');
  const panel = page.locator(`[id="${id}"]`);
  if (!(await panel.evaluate((element) => element.matches(':popover-open')))) {
    const trigger = page.locator(`button[popovertarget="${id}"]`);
    // Leave a keyboard-focused control first. Its tooltip can cover the trigger.
    await trigger.focus();
    await trigger.click();
  }
  await control.waitFor();
  // Changing the language renames the control, so return its panel by id.
  return panel;
}

export async function chooseMenuItem(page, name) {
  const item = inToolbarMenu(page, name);
  await reveal(page, item);
  await item.click();
}

export async function setPreference(page, label, value) {
  const select = page.locator('.toolbar-menu-field').getByLabel(label, { exact: true });
  const panel = await reveal(page, select);
  await select.selectOption(value);
  await panel.evaluate((element) => element.hidePopover());
}
