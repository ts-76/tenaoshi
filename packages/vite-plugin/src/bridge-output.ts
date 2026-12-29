// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
export function injectPageBridge(page: string, bridgeScript: string, fragment: boolean) {
  // A replacer function inserts the script literally; a replacement string would expand `$'` and `$&`.
  const head = /<head(\s[^>]*)?>/i;
  if (fragment && !head.test(page)) {
    // A fragment can omit head. Keep the doctype before any injected script.
    return page.replace(
      /^\s*(?:<!doctype\s+html>\s*)?(?:<html(?:\s[^>]*)?>)?/i,
      (prefix) => prefix + '<script>' + bridgeScript + '</script>',
    );
  }
  return page.replace(head, (tag) => `${tag}<script>${bridgeScript}</script>`);
}

// Only Astro pages own standalone roots. A layout can own the document head.
// Both anchors precede stamped content, so original coordinates remain valid.
export function injectAstroBridge(
  code: string,
  relativePath: string,
  bridgeScript: string,
  { head, root }: { head?: number; root?: number },
) {
  const at = head ?? (relativePath.startsWith('src/pages/') ? root : undefined);
  if (at === undefined || code.includes(bridgeScript)) return code;
  return code.slice(0, at) + '<script is:inline>' + bridgeScript + '</script>' + code.slice(at);
}
