import assert from 'node:assert/strict';

// WebKit can report slightly different timeOrigin values for one document.
// A reload destroys this handle, even if the new page has the same URL.
export async function trackDocument(anchor) {
  const original = await anchor.evaluateHandle((node) => node.ownerDocument);
  return async (target) => {
    assert.ok(await target.evaluate((node, expected) => node.ownerDocument === expected, original));
  };
}
