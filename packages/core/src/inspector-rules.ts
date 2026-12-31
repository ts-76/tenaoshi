/** Matched, workspace-addressable CSS rules. The server rechecks file identity and selector. */
export interface InspectorRule {
  file: string;
  /** Raw Vite id for a compiled component stylesheet, never a CSS output path. */
  componentId?: string;
  componentStyle?: {
    file: string;
    index: number;
    line: number;
    column: number;
    expectedDigest: string;
  };
  selector: string;
  compiled?: { file: string; selector: string; media: string | null };
  media: string | null;
  matchesViewport?: true;
  /** Active non-width media still participates in the cascade. */
  matchesMedia?: true;
  /** Top-level arms that match this element, when the preview could test them. */
  matchedSelectors?: string[];
  cascade?: { properties: string[]; important: string[] };
  /** The original Tailwind entry is available and has no such selector. */
  generated?: true;
  /** Participates in the cascade without being an addressable editor target. */
  cascadeOnly?: true;
  layered?: true;
  container?: 'active' | 'unknown';
}

export function inspectorRules(
  win: Window,
  element: Element,
  stylesheets?: string[],
  limit = 60,
  mediaMatches = (query: string) => win.matchMedia(query).matches,
  onDeclaration?: (rule: InspectorRule, style: CSSStyleDeclaration) => void,
): InspectorRule[] {
  let result: InspectorRule[] = [];
  const seen = new Set<string>();
  const knownSheets = stylesheets && new Set(stylesheets);
  // This function runs both as a module and as inlined bridge code.
  function matchingArms(selector: string) {
    if (!selector.includes(',')) return;
    const arms: string[] = [];
    let depth = 0;
    let start = 0;
    // Consume strings, comments and escapes before looking for separators.
    for (const match of selector.matchAll(
      /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\.|[()[\],]/g,
    )) {
      const token = match[0];
      if (token === '(' || token === '[') depth++;
      if (token === ')' || token === ']') depth--;
      if (token === ',' && depth === 0) {
        arms.push(selector.slice(start, match.index).trim());
        start = match.index + 1;
      }
    }
    if (!arms.length) return;
    arms.push(selector.slice(start).trim());
    try {
      const matching = arms.filter((arm) => {
        if (!/:scope\b/i.test(arm)) return element.matches(arm);
        for (const match of win.document.querySelectorAll(arm)) {
          if (match === element) return true;
        }
        return false;
      });
      return matching.length ? matching : undefined;
    } catch {
      return;
    }
  }

  function authoredTailwindSelectors(text: string, file: string): Set<string> | undefined {
    const tailwind = /@import\s+["']tailwindcss(?:[/"'])|@tailwind\s+[\w-]+/;
    const encodedMap = text.match(
      /\/\*# sourceMappingURL=data:application\/json(?:;charset=[^;,]+)?;base64,([\w+/=]+)\s*\*\//,
    )?.[1];
    let source = text;
    if (encodedMap) {
      try {
        const bytes = Uint8Array.from(win.atob(encodedMap), (character) => character.charCodeAt(0));
        const map = JSON.parse(new TextDecoder().decode(bytes));
        const filename = file.replace(/\\/g, '/').split('/').pop();
        const matching = map.sources.flatMap((name: string, index: number) =>
          name.replace(/\\/g, '/').split('/').pop() === filename
            ? [map.sourcesContent?.[index]]
            : [],
        );
        if (matching.length !== 1 || typeof matching[0] !== 'string') return;
        source = matching[0];
      } catch {
        return;
      }
    }
    if (!tailwind.test(source)) return;
    try {
      const sheet = new CSSStyleSheet();
      // Constructable sheets ignore @import. Strip it before parsing.
      sheet.replaceSync(source.replace(/@import\s+[^;]+;|@tailwind\s+[\w-]+\s*;/g, ''));
      const selectors = new Set<string>();
      function collect(rules: CSSRuleList) {
        for (const rule of Array.from(rules)) {
          if (rule.type === 1) selectors.add((rule as CSSStyleRule).selectorText);
          if ('cssRules' in rule) collect((rule as CSSGroupingRule).cssRules);
        }
      }
      collect(sheet.cssRules);
      return selectors;
    } catch {
      return;
    }
  }

  // Batch writes before reading computed style. Keep the original declaration
  // blocks so media, nesting, scope and container conditions stay intact.
  const pending: { rule: InspectorRule; style: CSSStyleDeclaration; uncertain: boolean }[] = [];
  function flush() {
    if (!pending.length) return;
    const inactive = new Set<InspectorRule>();
    const marked = new Map<string, CSSStyleDeclaration>();
    try {
      const prefix = '--tenaoshi-query-' + Math.random().toString(36).slice(2) + '-';
      const reset = new CSSStyleSheet();
      // Reset inherited markers so only a direct match counts.
      reset.insertRule('* { ' + pending.map((_, i) => prefix + i + ':0').join(';') + ' }');
      const doc = win.document;
      const previous = Array.from(doc.adoptedStyleSheets);
      doc.adoptedStyleSheets = [...previous, reset];
      try {
        pending.forEach(({ style }, i) => {
          const marker = prefix + i;
          if (style.getPropertyValue(marker)) return;
          style.setProperty(marker, '1', 'important');
          marked.set(marker, style);
        });
        const computed = win.getComputedStyle(element);
        pending.forEach(({ rule, style, uncertain }, i) => {
          const marker = prefix + i;
          if (!marked.has(marker) || style.getPropertyValue(marker).trim() !== '1') return;
          const value = computed.getPropertyValue(marker).trim();
          if (value === '0') inactive.add(rule);
          if (value === '1' && !uncertain) rule.container = 'active';
        });
      } finally {
        try {
          for (const [marker, style] of marked) style.removeProperty(marker);
        } finally {
          doc.adoptedStyleSheets = previous;
        }
      }
    } catch {
      // Unverified declarations remain unknown, never an editable fallback.
    }
    pending.length = 0;
    if (inactive.size) result = result.filter((rule) => !inactive.has(rule));
  }

  function add(
    rules: CSSRuleList,
    file: string,
    media: string | null,
    authored: Set<string> | undefined,
    matchesViewport = false,
    matchesMedia = false,
    cascadeOnly = false,
    container = false,
    scoped = false,
    parent = '',
    layered = false,
  ) {
    function descend(
      children: CSSRuleList,
      selector = parent,
      layer = layered,
      query = container,
      scope = scoped,
    ) {
      add(
        children,
        file,
        media,
        authored,
        matchesViewport,
        matchesMedia,
        true,
        query,
        scope,
        selector,
        layer,
      );
    }
    for (const rule of Array.from(rules)) {
      if (pending.length >= 128) flush();
      if (result.length - pending.length >= limit) return;
      if (rule.type === 3) {
        const imported = (rule as CSSImportRule).styleSheet;
        if (imported) {
          try {
            // Imported declarations affect the cascade but cannot be edited
            // through the importing file. Keep their original source order.
            const url = new URL(imported.href!, win.location.href);
            if (url.origin !== win.location.origin) continue;
            const path = decodeURIComponent(url.pathname)
              .replace(/^\/__tenaoshi_proxy__\//, '')
              .replace(/^\//, '');
            add(
              imported.cssRules,
              path,
              null,
              undefined,
              false,
              false,
              true,
              false,
              false,
              '',
              layered || (rule as CSSImportRule).layerName != null,
            );
          } catch {
            // An inaccessible import must not hide subsequent local rules.
          }
        }
      } else if (typeof CSSContainerRule !== 'undefined' && rule instanceof CSSContainerRule) {
        descend(rule.cssRules, parent, layered, true);
      } else if (typeof CSSScopeRule !== 'undefined' && rule instanceof CSSScopeRule) {
        descend(rule.cssRules, '', layered, container, true);
      } else if (typeof CSSLayerBlockRule !== 'undefined' && rule instanceof CSSLayerBlockRule) {
        descend(rule.cssRules, parent, true);
      } else if (rule.type === 12) {
        const feature = rule as CSSSupportsRule;
        if (CSS.supports(feature.conditionText)) descend(feature.cssRules);
      } else if (media && rule.type === 4) {
        const nested = rule as CSSMediaRule;
        if (mediaMatches(nested.conditionText)) descend(nested.cssRules);
      } else if (rule.type === 4) {
        const mediaRule = rule as CSSMediaRule;
        const matchesWidth = Array.from(mediaRule.media).some(
          (query) => /[\s(](?:(?:min|max)-)?width(?=[\s:)=<>])/i.test(query) && mediaMatches(query),
        );
        add(
          mediaRule.cssRules,
          file,
          mediaRule.conditionText,
          authored,
          matchesWidth,
          mediaMatches(mediaRule.conditionText),
          cascadeOnly,
          container,
          scoped,
          parent,
          layered,
        );
      } else if (
        rule.type === 1 ||
        (typeof CSSNestedDeclarations !== 'undefined' && rule instanceof CSSNestedDeclarations)
      ) {
        const block = rule as CSSStyleRule | CSSNestedDeclarations;
        // Nested declarations inherit the enclosing style selector. A nested
        // style rule can instead match a descendant even if the parent doesn't.
        let selector = parent || (scoped ? ':scope' : '');
        if ('selectorText' in block) {
          selector = block.selectorText;
          if (parent) {
            selector = selector.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\.|&/g, (token) =>
              token === '&' ? ':is(' + parent + ')' : token,
            );
          }
        }
        if (!selector || selector.length > 1024) continue;
        try {
          if (
            (!file || parent || layered || scoped || rule.parentStyleSheet?.ownerRule) &&
            !container
          )
            continue;
          // A plain class has no scope or namespace binding. Skip unrelated
          // rules before adding temporary markers to the live stylesheet.
          if (
            container &&
            !scoped &&
            !parent &&
            /^\.[a-zA-Z_][\w-]*$/.test(selector) &&
            !element.matches(selector)
          )
            continue;
          // matches() lacks the stylesheet's namespace and scope bindings.
          // Let the original declaration decide every container match, and
          // avoid ranking selectors whose matching arms we cannot resolve.
          const syntax = selector.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\.|\|=/g, '');
          const uncertain = scoped || (container && /[&|]/.test(syntax));
          if (container || element.matches(selector)) {
            const key = JSON.stringify([file, selector, media]);
            // The menu needs one lookup per source, but equal-specificity
            // declarations must retain their individual positions.
            const matchedSelectors = uncertain ? undefined : matchingArms(selector);
            const match: InspectorRule = {
              file,
              selector,
              media,
              ...(container && {
                container: 'unknown',
                ...(layered && { layered: true }),
              }),
              ...((cascadeOnly || seen.has(key)) && { cascadeOnly: true }),
              ...(matchedSelectors && { matchedSelectors }),
              ...(matchesViewport && { matchesViewport: true }),
              ...(matchesMedia && { matchesMedia: true }),
              ...(authored && !container && !authored.has(selector) && { generated: true }),
            };
            if (!cascadeOnly) seen.add(key);
            result.push(match);
            const style = block.style;
            if (container) pending.push({ rule: match, style, uncertain });
            if (style && !match.generated) {
              onDeclaration?.(match, style);
              const properties = Array.from(style);
              match.cascade = {
                properties,
                important: properties.filter(
                  (name) => style.getPropertyPriority(name) === 'important',
                ),
              };
            }
          }
        } catch {
          /* CSSOM selector is unavailable to matches(). */
        } finally {
          if ('cssRules' in block && block.cssRules?.length) descend(block.cssRules, selector);
        }
      }
    }
  }

  for (const sheet of [
    ...Array.from(win.document.styleSheets),
    ...(win.document.adoptedStyleSheets ?? []),
  ]) {
    const owner = sheet.ownerNode;
    const viteId = owner instanceof Element ? owner.getAttribute('data-vite-dev-id') : null;
    let file = '';
    if (viteId) file = viteId;
    else if (sheet.href) {
      const url = new URL(sheet.href, win.location.href);
      if (url.origin === win.location.origin)
        try {
          const pathname = decodeURIComponent(url.pathname).replace(/^\/__tenaoshi_proxy__/, '');
          file = pathname.startsWith('/@fs/') ? pathname.slice(5) : pathname.replace(/^\//, '');
        } catch {
          // A malformed path cannot be a workspace destination.
        }
    }
    try {
      const rules = sheet.cssRules;
      if (viteId && viteId.length <= 2048 && /\.(?:vue|svelte|astro)\?/.test(viteId)) {
        // Preserve the dev query separately so a virtual lang.css module never
        // becomes a destination for a new global rule.
        const source = viteId.slice(0, viteId.indexOf('?'));
        const first = result.length;
        add(rules, source, null, undefined);
        for (let i = first; i < result.length; i++) {
          if (result[i].file === source) result[i].componentId = viteId;
        }
        continue;
      }
      // Inline and constructed stylesheets can override workspace CSS, but
      // must never appear as writable files or contribute to the source menu.
      if (!/\.(?:css|scss)$/i.test(file) || file.length > 2048) {
        add(rules, '', null, undefined, false, false, true);
        continue;
      }
      if (stylesheets && stylesheets.length < 60 && knownSheets && !knownSheets.has(file)) {
        knownSheets.add(file);
        stylesheets.push(file);
      }
      const authored =
        /\.css$/i.test(file) && owner?.textContent
          ? authoredTailwindSelectors(owner.textContent, file)
          : undefined;
      add(rules, file, null, authored);
    } catch {
      /* Cross-origin or inaccessible stylesheet. */
    }
  }
  flush();
  return result.slice(0, limit);
}

/** Shared by the editor and the serialized preview bridge. */
export function componentSelector(file: string, id: string, compiled: string) {
  if (!id.startsWith(file + '?')) return;
  const query = id.slice(file.length + 1);
  const vue = /^vue&type=style&index=(\d+)&scoped=([a-f0-9]+)&lang\.css$/.exec(query);
  const astro = /^astro&type=style&index=(\d+)&lang\.css$/.exec(query);
  let selector;
  let index = 0;
  if (file.endsWith('.vue') && vue) {
    const scope = '[data-v-' + vue[2] + ']';
    if (!compiled.endsWith(scope)) return;
    selector = compiled.slice(0, -scope.length);
    index = Number(vue[1]);
  } else if (file.endsWith('.svelte') && query === 'svelte&type=style&lang.css') {
    selector = compiled.match(/^(.+)\.s-[\w-]+$/)?.[1];
  } else if (file.endsWith('.astro') && astro) {
    selector = compiled.match(/^(.+)\[data-astro-cid-[\w-]+\]$/)?.[1];
    index = Number(astro[1]);
  }
  if (selector && /^(?:[a-z][\w-]*|\.[A-Za-z_][\w-]*)$/.test(selector)) return { index, selector };
}
