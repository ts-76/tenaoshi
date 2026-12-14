export interface TraceDeclaration {
  file: string;
  selector: string;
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
): DeclarationTrace {
  const rows: TraceDeclaration[] = [];
  const layers = new Map<string, number>();
  let incomplete = false;
  function layerIndex(name: string) {
    if (!layers.has(name)) layers.set(name, layers.size);
    return layers.get(name)!;
  }
  type Scope = {
    file: string;
    conditions: string[];
    media: string | null;
    layer?: string;
    inactive?: boolean;
    uncertain?: boolean;
    readOnly?: boolean;
  };
  function collect(style: CSSStyleDeclaration, selector: string, scope: Scope, inline = false) {
    const props = Array.from(style).filter((name) => names.includes(name));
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
          scope.uncertain || props.length > 1 || !value || /^(revert|revert-layer)$/i.test(value),
      });
    }
  }
  function match(style: CSSStyleDeclaration, selector: string, scope: Scope) {
    if (
      !names.some((n) => style.getPropertyValue(n)) &&
      !Array.from(style).some((n) => names.includes(n))
    )
      return;
    const pseudo = /(?<![\\:]):(hover|focus-visible|focus|active|disabled)\b(?!-)/i;
    // Only simulate a terminal state on the selected element. Compound
    // conditions on ancestors and nested pseudo-classes need a real interaction.
    const pending = pseudo.exec(selector);
    if (pending && pending.index + pending[0].length === selector.length) {
      const base = selector.slice(0, pending.index);
      if (!element.matches(!base || /[ >+~]$/.test(base) ? base + '*' : base)) return;
      const active =
        state === pending[1].toLowerCase() || (state === 'focus-visible' && pending[1] === 'focus');
      collect(style, selector, {
        ...scope,
        inactive: scope.inactive || !active,
        conditions: [...scope.conditions, pending[0]],
      });
    } else if (element.matches(selector)) {
      collect(style, selector, {
        ...scope,
        uncertain:
          scope.uncertain || !!pending || selector.includes('&') || selector.includes(':scope'),
      });
    } else if (pending && state) incomplete = true;
  }
  function walk(rules: CSSRuleList, scope: Scope, parent = '') {
    for (const rule of Array.from(rules)) {
      if (rows.length >= 120) {
        incomplete = true;
        return;
      }
      if (rule instanceof CSSStyleRule) {
        const selector = parent
          ? rule.selectorText.replaceAll('&', ':is(' + parent + ')')
          : rule.selectorText;
        for (const arm of split(selector)) {
          try {
            match(rule.style, arm, {
              ...scope,
              readOnly: scope.readOnly || !!parent || arm !== selector,
              uncertain: scope.uncertain || !!parent,
            });
          } catch {
            incomplete = true;
          }
        }
        if (rule.cssRules?.length) walk(rule.cssRules, { ...scope, readOnly: true }, selector);
      } else if (rule instanceof CSSMediaRule) {
        const media = rule.conditionText;
        walk(
          rule.cssRules,
          {
            ...scope,
            media,
            conditions: [...scope.conditions, '@media ' + media],
            inactive: scope.inactive || !matchMedia(media).matches,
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
        if (rule.styleSheet) visit(rule.styleSheet, true);
        else incomplete = true;
      } else if (
        typeof CSSNestedDeclarations !== 'undefined' &&
        rule instanceof CSSNestedDeclarations
      ) {
        if (parent) match(rule.style, parent, { ...scope, uncertain: true, readOnly: true });
      } else if (
        typeof CSSGroupingRule !== 'undefined' &&
        rule instanceof CSSGroupingRule &&
        !(rule instanceof CSSKeyframesRule)
      ) {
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
  function visit(sheet: CSSStyleSheet, imported = false) {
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
        conditions: query ? ['@media ' + query] : [],
        inactive: !!query && !matchMedia(query).matches,
        uncertain: imported,
        readOnly: imported || !file || !!query,
      });
    } catch {
      incomplete = true;
    }
  }
  const doc = element.ownerDocument;
  for (const sheet of [...Array.from(doc.styleSheets), ...doc.adoptedStyleSheets]) visit(sheet);
  if (element instanceof HTMLElement || element instanceof SVGElement)
    collect(element.style, 'style', { file: '', media: null, conditions: [] }, true);
  return { rows, incomplete };
}
