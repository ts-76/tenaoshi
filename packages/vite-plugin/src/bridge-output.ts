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

export function injectAstroBridge(stampedCode: string, relativePath: string, bridgeScript: string) {
  // Astro renders its pages itself and never calls transformIndexHtml, so the bridge goes
  // into the page or layout that has the <head>. It is added after stamping: the stamps
  // hold positions in the file on disk. `is:inline` keeps Astro from processing the script.

  const script = `<script is:inline>${bridgeScript}</script>`;
  if (stampedCode.includes(script)) return stampedCode;
  const head = /<head(\s[^>]*)?>/;
  if (head.test(stampedCode)) {
    stampedCode = stampedCode.replace(head, (tag) => tag + script);
  } else if (
    relativePath.startsWith('src/pages/') &&
    /^\s*<[a-z][a-z0-9]*(?:\s|>)/.test(stampedCode)
  ) {
    // Astro supplies the document shell for a standalone native root.
    // Never prepend markup to frontmatter or inject into reused components.
    stampedCode = script + stampedCode;
  }
  return stampedCode;
}
