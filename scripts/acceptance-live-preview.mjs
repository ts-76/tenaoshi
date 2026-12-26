export async function dockLivePreview(popup) {
  const dock = popup.getByRole('button', { name: 'Dock preview', exact: true });
  await dock.waitFor();
  await Promise.all([
    popup.waitForEvent('close', { timeout: 10000 }),
    dock.click().catch((error) => {
      // The button closes its own window. Chromium can report that closure
      // before the pointer action resolves, even when the click worked.
      if (
        !error.message.startsWith(
          'locator.click: Target page, context or browser has been closed',
        ) ||
        !error.message.includes('performing click action')
      ) {
        throw error;
      }
    }),
  ]);
}
