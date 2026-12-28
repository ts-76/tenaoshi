export interface TraceDeclaration {
  file: string;
  selector: string;
  matchedSelectors?: string[];
  property: string;
  value: string;
  important: boolean;
  conditions: string[];
  media: string | null;
  layer?: string;
  layerOrder?: number;
  inline?: boolean;
  inactive?: boolean;
  uncertain?: boolean;
  readOnly?: boolean;
}
export interface DeclarationTrace {
  rows: TraceDeclaration[];
  incomplete: boolean;
}

// Serialized into the preview bridge. Read the live CSSOM without touching
// the source, the stylesheet, or the editor's writable rule catalogue.
export function inspectDeclarations(
  element: Element,
  names: string[],
  state?: string,
  independentProperties = false,
  mediaMatches = (query: string) => matchMedia(query).matches,
): DeclarationTrace {
  const requested = new Set(names);
  const rows: TraceDeclaration[] = [];
  const layers = new Map<string, number>();
  let incomplete = false;
  function layerIndex(name: string) {
    if (!layers.has(name)) layers.set(name, layers.size);
    return layers.get(name)!;
  }
  type Scope = {
    matchedSelectors?: string[];
    file: string;
    conditions: string[];
    media: string | null;
    layer?: string;
    inactive?: boolean;
    uncertain?: boolean;
    readOnly?: boolean;
  };
  function collect(style: CSSStyleDeclaration, selector: string, scope: Scope, inline = false) {
    const props = Array.from(style).filter((name) => requested.has(name));
    for (const property of props) {
      if (rows.length >= 120) {
        incomplete = true;
        return;
      }
      const value = style.getPropertyValue(property);
      rows.push({
        ...scope,
        inline,
        selector,
        property,
        value: value.slice(0, 512) + (value.length > 512 ? '…' : ''),
        important: style.getPropertyPriority(property) === 'important',
        layerOrder: scope.layer ? layers.get(scope.layer) : undefined,
        uncertain:
          scope.uncertain ||
          (!independentProperties && props.length > 1) ||
          !value ||
          /^(revert|revert-layer)$/i.test(value),
      });
    }
  }
  function match(style: CSSStyleDeclaration, selector: string, scope: Scope) {
    if (
      !names.some((n) => style.getPropertyValue(n)) &&
      !Array.from(style).some((n) => requested.has(n))
    )
      return;
    const pseudo = /(?<![\\:]):(hover|focus-visible|focus|active|disabled)\b(?!-)/i;
    const active: string[] = [];
    const inactive: string[] = [];
    const conditions = new Set<string>();
    let uncertain = scope.uncertain;
    for (const arm of split(selector)) {
      try {
        const pending = pseudo.exec(arm);
        const live = element.matches(arm);
        // Element.matches binds :scope to the element, not the stylesheet scope.
        // Keep plausible candidates without guessing their scope or proximity.
        if (/:scope\b/i.test(arm)) {
          if (live || element.matches(arm.replace(/:scope\b/gi, ':is(*)')) || arm.includes('(')) {
            uncertain = true;
            active.push(arm);
          }
          continue;
        }
        if (pending && pending.index + pending[0].length === arm.length) {
          const base = arm.slice(0, pending.index);
          if (!live && !element.matches(!base || /[ >+~]$/.test(base) ? base + '*' : base))
            continue;
          const name = pending[1].toLowerCase();
          const applies = !state
            ? live
            : state === name ||
              (state === 'focus-visible' && name === 'focus') ||
              (name === 'disabled' && live);
          (applies ? active : inactive).push(arm);
          if (!selector.includes(',')) conditions.add(pending[0]);
        } else if (state && pending) {
          // A state on an ancestor or inside a function cannot be simulated
          // reliably. First exclude unrelated simple selectors.
          const relaxed = arm.replace(new RegExp(pseudo.source, 'gi'), ':is(*)');
          // Replacing a state inside :not() or another function may narrow
          // the match. A state outside functions can safely be relaxed.
          const nestedState = Array.from(arm.matchAll(new RegExp(pseudo.source, 'gi'))).some((m) =>
            arm.slice(0, m.index).includes('('),
          );
          if (live || nestedState || element.matches(relaxed)) {
            uncertain = true;
            active.push(arm);
          }
        } else if (live) active.push(arm);
      } catch {
        if (!scope.inactive) incomplete = true;
      }
    }
    if (!active.length && !inactive.length) return;
    // A selector list owns one declaration block. Only matching arms count
    // toward specificity, but the writer needs the original selector list.
    collect(style, selector, {
      ...scope,
      matchedSelectors: active.length ? active : inactive,
      inactive: scope.inactive || !active.length,
      uncertain: uncertain || selector.includes('&'),
      conditions: [...scope.conditions, ...conditions],
    });
  }
  function walk(rules: CSSRuleList, scope: Scope, parent = '') {
    for (const rule of Array.from(rules)) {
      if (rows.length >= 120) {
        incomplete = true;
        return;
      }
      if (rule instanceof CSSStyleRule) {
        // A single class followed by &:hover (or another simple state)
        // has the same specificity as its flat form, including escaped colons.
        const simpleState =
          parent &&
          /^\.(?:[\w-]|\\:)+$/.test(parent) &&
          /^&:(hover|focus-visible|focus|active|disabled)$/.test(rule.selectorText);
        const selector = simpleState
          ? parent + rule.selectorText.slice(1)
          : parent
            ? rule.selectorText.replaceAll('&', ':is(' + parent + ')')
            : rule.selectorText;
        const uncertain = scope.uncertain || (!!parent && !simpleState);
        match(rule.style, selector, {
          ...scope,
          readOnly: scope.readOnly || !!parent,
          uncertain,
        });
        if (rule.cssRules?.length)
          walk(rule.cssRules, { ...scope, uncertain, readOnly: true }, selector);
      } else if (rule instanceof CSSMediaRule) {
        const media = rule.conditionText;
        walk(
          rule.cssRules,
          {
            ...scope,
            media,
            conditions: [...scope.conditions, '@media ' + media],
            inactive: scope.inactive || !mediaMatches(media),
            readOnly: scope.readOnly || !!scope.media,
          },
          parent,
        );
      } else if (rule instanceof CSSSupportsRule) {
        walk(
          rule.cssRules,
          {
            ...scope,
            conditions: [...scope.conditions, '@supports ' + rule.conditionText],
            readOnly: true,
            inactive: scope.inactive || !CSS.supports(rule.conditionText),
          },
          parent,
        );
      } else if (
        typeof CSSLayerStatementRule !== 'undefined' &&
        rule instanceof CSSLayerStatementRule
      ) {
        if (!scope.inactive && !scope.layer)
          for (const name of rule.nameList) layerIndex(name.split('.')[0]);
      } else if (typeof CSSLayerBlockRule !== 'undefined' && rule instanceof CSSLayerBlockRule) {
        const layer = rule.name || '<anonymous ' + layers.size + '>';
        if (!scope.inactive && !scope.layer) layerIndex(layer.split('.')[0]);
        walk(
          rule.cssRules,
          {
            ...scope,
            layer,
            conditions: [...scope.conditions, '@layer ' + layer],
            readOnly: true,
            uncertain: scope.uncertain || !!scope.layer || layer.includes('.'),
          },
          parent,
        );
      } else if (rule instanceof CSSImportRule) {
        // A layered import establishes order even if it contains no matching
        // declarations. Nested layers in it must not reserve top-level names.
        const layer =
          rule.layerName === null ? undefined : rule.layerName || '<anonymous ' + layers.size + '>';
        const inactive =
          scope.inactive ||
          (!!rule.media.mediaText && !mediaMatches(rule.media.mediaText)) ||
          (!!rule.supportsText && !CSS.supports(rule.supportsText));
        if (layer && !inactive && !scope.layer) layerIndex(layer.split('.')[0]);
        if (rule.styleSheet)
          visit(rule.styleSheet, {
            ...scope,
            inactive,
            layer: layer ?? scope.layer,
            conditions: [...scope.conditions, '@import' + (layer ? ' layer(' + layer + ')' : '')],
          });
        else if (!inactive) incomplete = true;
      } else if (
        typeof CSSNestedDeclarations !== 'undefined' &&
        rule instanceof CSSNestedDeclarations
      ) {
        // A declaration inside a nested media rule retains its parent selector.
        if (parent) match(rule.style, parent, { ...scope, readOnly: true });
      } else if (
        typeof CSSGroupingRule !== 'undefined' &&
        rule instanceof CSSGroupingRule &&
        !(rule instanceof CSSKeyframesRule)
      ) {
        // Only exclude a scope when its explicit root is independent of
        // state and nesting. Keep implicit roots and limits unresolved.
        if (
          typeof CSSScopeRule !== 'undefined' &&
          rule instanceof CSSScopeRule &&
          rule.start &&
          !/[:&\\|]/.test(rule.start) &&
          !element.closest(rule.start)
        )
          continue;
        walk(
          rule.cssRules,
          {
            ...scope,
            readOnly: true,
            uncertain: true,
            conditions: [...scope.conditions, rule.cssText.split('{')[0].trim()],
          },
          parent,
        );
      }
    }
  }
  function split(selector: string) {
    const parts: string[] = [];
    let start = 0,
      depth = 0;
    for (const m of selector.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\.|[()[\],]/g)) {
      const c = m[0];
      if (c === '(' || c === '[') depth++;
      if (c === ')' || c === ']') depth--;
      if (!depth && c === ',') {
        parts.push(selector.slice(start, m.index).trim());
        start = m.index + 1;
      }
    }
    return [...parts, selector.slice(start).trim()];
  }
  function visit(sheet: CSSStyleSheet, imported?: Scope) {
    const owner = sheet.ownerNode;
    if (sheet.disabled || (owner instanceof Element && owner.id === '__tenaoshi_styles__')) return;
    try {
      const file =
        (owner instanceof Element && owner.getAttribute('data-vite-dev-id')) ||
        (sheet.href
          ? decodeURIComponent(new URL(sheet.href).pathname).replace(
              /^\/(?:__tenaoshi_proxy__\/)?/,
              '',
            )
          : '');
      const query = sheet.media?.mediaText;
      walk(sheet.cssRules, {
        file,
        media: null,
        layer: imported?.layer,
        conditions: [...(imported?.conditions ?? []), ...(query ? ['@media ' + query] : [])],
        inactive: imported?.inactive || (!!query && !mediaMatches(query)),
        uncertain: !!imported,
        readOnly: !!imported || !file || !!query,
      });
    } catch {
      if (!imported?.inactive) incomplete = true;
    }
  }
  const doc = element.ownerDocument;
  for (const sheet of [...Array.from(doc.styleSheets), ...doc.adoptedStyleSheets]) visit(sheet);
  if (element instanceof HTMLElement || element instanceof SVGElement)
    collect(element.style, 'style', { file: '', media: null, conditions: [] }, true);
  return { rows, incomplete };
}
