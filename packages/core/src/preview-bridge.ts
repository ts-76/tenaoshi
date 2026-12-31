// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
// @ts-nocheck
import { measureSelectionVisuals } from './mcp-visual-diagnostics.js';
import { stampDigest } from './stamp-digest.js';
import {
  trustedWindowMessage,
  markLayerCopy,
  assetPaste,
  editorShortcut,
  previewSizing,
  isPreviewAutoLayoutWrapper,
} from './window-messages.js';
import { createFrameQueries } from './frame-queries.js';
import { createElementInstances } from './element-instances.js';
import { createPreviewOverrides } from './staged-edits.js';
import { createWorkbenchDrag } from './workbench-drag.js';
import { canvasLandings, canvasAbsoluteBasis } from './canvas-placement.js';
import { inspectDeclarations } from './declaration-trace.js';
import { componentSelector, inspectorRules } from './inspector-rules.js';
import { getAnnotationPoint } from './annotation-anchor.js';
import { installCanvasGestureForwarding, canvasNavigationKey } from './canvas-gestures.js';
import { livePreviewBridge, livePreviewFrameName } from './live-preview-bridge.js';

/**
 * The bridge script for the app page in the editor iframe. The Vite plugin puts it in the page
 * head, and the server proxy injects it into pages it serves; both send the same code.
 * __TENAOSHI_*_ATTR__ placeholders become the configured attribute names.
 */
export function buildBridgeScript(
  sourceAttr: string,
  hoverAttr: string,
  selectedAttr: string,
  snapThresholdPx: number,
): string {
  const call = `(${tenaoshiBridge.toString()})(${snapThresholdPx}, ${trustedWindowMessage.toString()}, ${createFrameQueries.toString()}, ${createElementInstances.toString()}, ${markLayerCopy.toString()}, ${assetPaste.toString()}, ${editorShortcut.toString()}, ${previewSizing.toString()}, ${isPreviewAutoLayoutWrapper.toString()}, ${createPreviewOverrides.toString()}, ${createWorkbenchDrag.toString()}, ${canvasLandings.toString()}, ${canvasAbsoluteBasis.toString()}, ${inspectorRules.toString()},${componentSelector.toString()}, ${getAnnotationPoint.toString()}, ${installCanvasGestureForwarding.toString()}, ${canvasNavigationKey.toString()}, ${stampDigest.toString()}, ${inspectDeclarations.toString()}, ${measureSelectionVisuals.toString()});`;
  // Replacer functions insert the names literally; a replacement string would expand `$&`.
  // An SSR layout can wait for a client effect before the editor touches hydrated DOM.
  const start = `(function(start){
    if (window !== window.top && window.name === ${JSON.stringify(livePreviewFrameName)}) {
      if (!window.__tenaoshi_initialized__) {
        window.__tenaoshi_initialized__ = true;
        (${livePreviewBridge.toString()})();
      }
      return;
    }
    if (document.documentElement?.hasAttribute?.('data-tenaoshi-defer') &&
        !document.querySelector('meta[name="tenaoshi-build-error"]') && !window.__tenaoshiHydrated)
      window.addEventListener('tenaoshi:hydrated', start, { once: true });
    else start();
  })(function(){${call}});`;
  return (
    '\n' +
    start
      .replace(/__TENAOSHI_SOURCE_ATTR__/g, () => sourceAttr)
      .replace(/__TENAOSHI_HOVER_ATTR__/g, () => hoverAttr)
      .replace(/__TENAOSHI_SELECTED_ATTR__/g, () => selectedAttr) +
    '\n'
  );
}

/**
 * Runs in the user's page inside the editor iframe, never in Node. buildBridgeScript sends this
 * function's source text, so the body must not use imports or anything declared outside it.
 * __TENAOSHI_*_ATTR__ strings are replaced with the configured attribute names.
 */
export function tenaoshiBridge(
  snapThresholdPx,
  trustedWindowMessage,
  createFrameQueries,
  createElementInstances,
  markLayerCopy,
  assetPaste,
  editorShortcut,
  previewSizing,
  isPreviewAutoLayoutWrapper,
  createPreviewOverrides,
  createWorkbenchDrag,
  canvasLandings,
  canvasAbsoluteBasis,
  inspectorRules,
  componentSelector,
  getAnnotationPoint,
  installCanvasGestureForwarding,
  canvasNavigationKey,
  stampDigest,
  inspectDeclarations,
  measureSelectionVisuals,
) {
  // ── GUARD: Only activate inside the Tenaoshi editor iframe ──────────────
  // When accessed directly in a browser tab (localhost:5173), window === window.top.
  // We bail out immediately so end-users see a normal, uneditable page.
  if (window === window.top) return;

  if (window.__tenaoshi_initialized__) return;
  window.__tenaoshi_initialized__ = true;
  var elementInstances = createElementInstances();
  var runFrameQuery = createFrameQueries(window, {
    source: '__TENAOSHI_SOURCE_ATTR__',
    selected: '__TENAOSHI_SELECTED_ATTR__',
    hover: '__TENAOSHI_HOVER_ATTR__',
  });
  var previewOverrides = createPreviewOverrides();
  var comparisonInstantText = createPreviewOverrides();
  var comparisonStyles = new Set<{ style: CSSStyleDeclaration }>();
  var comparisonPreviewUrl: string | undefined;
  var comparisonStyleElement: HTMLStyleElement | undefined;
  var comparisonStyleTarget: Element | undefined;
  var comparisonRules: CSSStyleRule[] = [];
  function previewStylexRule(
    target: Element,
    property: string,
    value: string,
    previous: string | number,
    media: string | null,
  ) {
    const matches: CSSStyleRule[] = [];
    const sample = document.createElement('span').style;
    sample.setProperty(property, String(previous));
    if (!sample.getPropertyValue(property) && typeof previous === 'number')
      sample.setProperty(property, previous + 'px');
    const expected = sample.getPropertyValue(property);
    if (!expected) return false;
    const normalize = (query: string | null) => query?.replace(/\s+/g, '') ?? null;
    const condition = normalize(media);
    function visit(rules: CSSRuleList, query: string | null) {
      for (const rule of Array.from(rules)) {
        if (rule.type === 1) {
          const style = rule as CSSStyleRule;
          const compiledCondition = normalize(query);
          // StyleX can append an upper bound when another condition supersedes this one.
          if (
            (compiledCondition === condition ||
              (condition && compiledCondition?.startsWith(condition + 'and('))) &&
            /^(?:\.[\w-]+)+$/.test(style.selectorText) &&
            target.matches(style.selectorText) &&
            style.style.getPropertyValue(property) === expected
          )
            matches.push(style);
        } else if ('cssRules' in rule) {
          const group = rule as CSSGroupingRule;
          if (rule.type === 4) {
            if (!query) visit(group.cssRules, (rule as CSSMediaRule).conditionText);
          } else visit(group.cssRules, query);
        }
      }
    }
    for (const sheet of [
      ...Array.from(document.styleSheets),
      ...(document.adoptedStyleSheets ?? []),
    ]) {
      try {
        visit(sheet.cssRules, null);
      } catch {
        /* Inaccessible stylesheet. */
      }
    }
    if (matches.length !== 1) return false;
    const original = matches[0];
    const parent = (original.parentRule as CSSGroupingRule | null) ?? original.parentStyleSheet;
    if (!parent) return false;
    const index = Array.from(parent.cssRules).indexOf(original) + 1;
    const marker = 'data-tenaoshi-resize-preview';
    const inserted = parent.insertRule(
      original.selectorText + ':where([' + marker + ']) {}',
      index,
    );
    const rule = parent.cssRules[inserted] as CSSStyleRule;
    rule.style.setProperty(property, value, original.style.getPropertyPriority(property));
    comparisonRules.push(rule);
    comparisonStyleTarget = target;
    target.setAttribute(marker, '');
    return true;
  }
  function clearComparisonStyles() {
    for (const element of comparisonStyles) previewOverrides.clearStyle(element, 'canvas');
    comparisonStyles.clear();
    for (const rule of comparisonRules) {
      const parent = (rule.parentRule as CSSGroupingRule | null) ?? rule.parentStyleSheet;
      if (!parent) continue;
      const index = Array.from(parent.cssRules).indexOf(rule);
      if (index >= 0) parent.deleteRule(index);
    }
    comparisonRules = [];
    comparisonStyleElement?.remove();
    comparisonStyleTarget?.removeAttribute('data-tenaoshi-resize-preview');
    comparisonStyleElement = undefined;
    comparisonStyleTarget = undefined;
  }
  var previewDocumentId = Math.random().toString(36).slice(2);
  function postToEditor(message, origin) {
    window.parent.postMessage({ ...message, documentId: previewDocumentId }, origin);
  }
  var workbenchDrag = createWorkbenchDrag(window, postToEditor);

  // A module can throw before creating the app without opening a framework
  // error overlay. Report only the startup failure, without error details.
  let startupError = false;
  let renderedSource = false;
  function hasRenderedSource() {
    if (!renderedSource) {
      // Vite can stamp the empty HTML mount point before the app renders.
      const candidates = document.querySelectorAll(
        'body [__TENAOSHI_SOURCE_ATTR__]:not(script, style, noscript, template, meta, link, title)',
      );
      renderedSource = Array.prototype.some.call(candidates, function (element) {
        const source = element.getAttribute('__TENAOSHI_SOURCE_ATTR__');
        // A sized element from Vite's entry HTML can still be an empty mount point.
        if (/\.html?:\d+:\d+(?::[a-f0-9]+)?$/i.test(source)) return false;
        const { width, height } = element.getBoundingClientRect();
        return width > 0 && height > 0 && window.getComputedStyle(element).visibility === 'visible';
      });
    }
    return renderedSource;
  }
  function hasAppContent() {
    const body = document.body;
    return (
      hasRenderedSource() ||
      !!body?.innerText?.trim() ||
      !!body?.querySelector('button, canvas, iframe, img, input, select, svg, textarea, video')
    );
  }
  window.addEventListener('error', function (event) {
    if (typeof event.message === 'string' && !hasAppContent()) startupError = true;
  });
  window.addEventListener('unhandledrejection', function () {
    if (!hasAppContent()) startupError = true;
  });

  // Inject highlight styles
  var hiddenLayers = new Set();
  var blockedLayers = new Set();
  var style = document.createElement('style');
  style.id = '__tenaoshi_styles__';
  style.textContent = [
    'html:not([data-tenaoshi-export])[data-tenaoshi-workbench-overlay]:not([data-tenaoshi-workbench-dragging]) [__TENAOSHI_HOVER_ATTR__]:not([__TENAOSHI_SELECTED_ATTR__]){outline:1px solid #5187eb!important;outline-offset:0!important;}',
    'html:not([data-tenaoshi-export])[data-tenaoshi-workbench-overlay="multiple"] [__TENAOSHI_SELECTED_ATTR__], html:not([data-tenaoshi-export])[data-tenaoshi-scrolling] [__TENAOSHI_SELECTED_ATTR__]{outline:1px solid #3478ed!important;outline-offset:0!important;}',
    // Editing must preserve authored layout, typography and gradient paint.
    'html[data-tenaoshi-design-mode] *, html[data-tenaoshi-design-mode] *::before, html[data-tenaoshi-design-mode] *::after { animation: none !important; transition: none !important; caret-color: transparent; }',
    'html[data-tenaoshi-design-mode] [contenteditable]:not([contenteditable="false"]) { caret-color: auto; }',
    'html[data-tenaoshi-design-mode] :is([data-tenaoshi-workbench-draggable], [data-tenaoshi-workbench-draggable] *):not([contenteditable], [contenteditable] *){cursor:grab!important;} html[data-tenaoshi-design-mode] [data-tenaoshi-workbench-draggable]{touch-action:none;} html[data-tenaoshi-workbench-dragging] :is([data-tenaoshi-workbench-draggable], [data-tenaoshi-workbench-draggable] *){cursor:grabbing!important;}',
  ].join(' ');
  // Keep design-mode rules after authored styles for equal-specificity ties.
  document.head.appendChild(style);
  // Only Hide belongs in the first layer, where important rules take precedence.
  var hideStyle = document.createElement('style');
  hideStyle.id = '__tenaoshi_hide__';
  // An empty clip removes paint and hit testing even when inline important
  // visibility and pointer-events win. Leave the app's style attributes intact.
  hideStyle.textContent =
    '@layer { [data-tenaoshi-preview-hidden], [data-tenaoshi-preview-hidden] * { visibility: hidden !important; pointer-events: none !important; clip-path: inset(50%) !important; interactivity: inert !important; } }';
  if (document.head.firstChild) document.head.insertBefore(hideStyle, document.head.firstChild);
  else document.head.appendChild(hideStyle);
  // Older engines need the HTML fallback. Mark only attributes we added so
  // Show and clone cleanup both preserve the application's own inert state.
  var cssInert = window.CSS?.supports?.('interactivity', 'inert');
  function revealLayer(node) {
    if (node.getAttribute('data-tenaoshi-preview-hidden') === 'added-inert')
      node.removeAttribute('inert');
    node.removeAttribute('data-tenaoshi-preview-hidden');
  }
  var interactionMode = false;
  var inlineEditEpoch = 0;
  var inlineRequest = 0;
  var pendingInline;
  document.addEventListener(
    'pointerdown',
    function () {
      pendingInline?.(false);
    },
    true,
  );
  var routeEpoch = 0;
  var editorShortcuts = false;
  var commandPaletteFocus = null;
  if (document.documentElement) {
    document.documentElement.setAttribute('data-tenaoshi-design-mode', '');
    // The editor draws selection chrome over the frame; the page outlines only hover and multiple selection.
    document.documentElement.setAttribute('data-tenaoshi-workbench-overlay', 'single');
  }

  var hovered = null;
  var hoveredFromLayer = false;
  var selected = null;
  // Where the selection sits among the stamped elements: a remount after a save can move every stamp.
  var selectedSlot = null;
  var selectionTreeDirty = true;
  function rememberSlot(el) {
    // Geometry refreshes and scrolling do not change the stamp counts.
    if (!selectionTreeDirty && selectedSlot?.id === elementInstances.identify(el)) return;
    selectionTreeDirty = false;
    var stamped = document.querySelectorAll('[__TENAOSHI_SOURCE_ATTR__]');
    var selectedSource = el.getAttribute('__TENAOSHI_SOURCE_ATTR__');
    var counts = new Map();
    var sameTagStamps = new Set();
    for (var i = 0; i < stamped.length; i++) {
      var source = stamped[i].getAttribute('__TENAOSHI_SOURCE_ATTR__');
      counts.set(source, (counts.get(source) || 0) + 1);
      if (stamped[i].tagName === el.tagName) sameTagStamps.add(source);
    }
    selectedSlot = {
      id: elementInstances.identify(el),
      index: Array.prototype.indexOf.call(stamped, el),
      count: stamped.length,
      nodes: new WeakSet(stamped),
      counts,
      sameTagStamps,
      uniqueSource: counts.get(selectedSource) === 1 ? selectedSource : null,
    };
  }

  function deselectElement(el) {
    el.removeAttribute('__TENAOSHI_SELECTED_ATTR__');
    if (selected === el) selected = document.querySelector('[__TENAOSHI_SELECTED_ATTR__]');
    postToEditor(
      {
        type: 'tenaoshi:element-deselected',
        source: getElId(el),
        instanceId: elementInstances.identify(el),
      },
      '*',
    );
    if (selected) sendMsg('tenaoshi:element-selected', selected, false, true);
  }
  var readyStateSent = false;
  var readyInterval = null;

  // ── CST: CSS Selector Tree element detection (100% fallback) ──────────
  // Generates a unique CSS selector path for ANY DOM element, even those
  // without the Vite-stamped source attribute. Used as a stable identifier
  // so the editor can track, highlight, and inspect any clicked element.
  function getCSSPath(el) {
    if (!el || el === document.documentElement) return 'html';
    if (el === document.body) return 'body';
    // Prefer id — guarantees uniqueness in one step
    if (el.id && /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(el.id)) {
      return '#' + el.id;
    }
    var tag = el.tagName.toLowerCase();
    var parent = el.parentNode;
    if (!parent) return tag;
    // Build a class-based selector and test uniqueness within parent
    var classes = [];
    for (var i = 0; i < el.classList.length; i++) {
      var c = el.classList[i];
      // skip tenaoshi-internal classes
      if (c.indexOf('__tenaoshi') === 0) continue;
      classes.push('.' + CSS.escape(c));
    }
    var classSel = tag + classes.join('');
    // Only use class selector if it matches exactly one sibling
    try {
      if (classes.length > 0 && parent.querySelectorAll(classSel).length === 1) {
        return getCSSPath(parent) + ' > ' + classSel;
      }
    } catch (_e) {
      /* malformed class, fall through */
    }
    // Fall back to nth-child index — always unique
    var siblings = parent.children;
    var idx = 1;
    for (var j = 0; j < siblings.length; j++) {
      if (siblings[j] === el) break;
      if (siblings[j].tagName === el.tagName) idx++;
    }
    return getCSSPath(parent) + ' > ' + tag + ':nth-of-type(' + idx + ')';
  }

  // Returns the element's stable identifier: sourceAttr value if present,
  // otherwise a synthetic __tenaoshi_cst_<cssPath> key.
  function getElId(el) {
    var src = el.getAttribute && el.getAttribute('__TENAOSHI_SOURCE_ATTR__');
    if (src) return src;
    return '__tenaoshi_cst_' + getCSSPath(el);
  }

  // Resolves the deepest meaningful target element at (x, y).
  // Priority: sourceAttr ancestor → direct elementFromPoint → walk up to first
  // non-tenaoshi element with a non-zero bounding rect.
  function resolveElementAtPoint(x, y, preferSrc) {
    var direct = document.elementFromPoint(x, y);
    if (!direct || direct === document.body || direct === document.documentElement) return null;
    // Prefer source-attributed ancestor if any
    if (preferSrc !== false) {
      var src = direct.closest && direct.closest('[__TENAOSHI_SOURCE_ATTR__]');
      if (src) return src;
    }
    // Walk up until we find an element with a non-trivial bounding rect
    var cur = direct;
    while (cur && cur !== document.body) {
      if (cur.nodeType === 1) {
        var r = cur.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return cur;
      }
      cur = cur.parentNode;
    }
    return direct;
  }

  function getElementTextContent(el) {
    if (!el || el.nodeType !== 1) return undefined;
    var tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') return el.value;
    if (tag === 'svg' || tag === 'img' || tag === 'canvas' || tag === 'video') return undefined;

    // Direct text node children
    var directText = '';
    el.childNodes.forEach(function (n) {
      if (n.nodeType === 3) directText += n.textContent;
    });
    directText = directText.trim();

    if (!el.children || el.children.length === 0) {
      return (directText || el.textContent || '').trim();
    }

    if (directText.length > 0) {
      return directText;
    }

    var inlineTags = {
      span: 1,
      b: 1,
      strong: 1,
      em: 1,
      i: 1,
      code: 1,
      a: 1,
      small: 1,
      sub: 1,
      sup: 1,
      mark: 1,
      u: 1,
      s: 1,
      abbr: 1,
      label: 1,
    };
    var isInlineOnly = true;
    for (var i = 0; i < el.children.length; i++) {
      if (!inlineTags[el.children[i].tagName.toLowerCase()]) {
        isInlineOnly = false;
        break;
      }
    }
    if (isInlineOnly) {
      return (el.innerText || el.textContent || '').trim();
    }

    return undefined;
  }

  // Like sendMsg() but works for ANY element — with or without sourceAttr.
  // ── DOM tree serializer ─────────────────────────────────────────────────
  // Builds a lightweight node tree from live DOM for the Layers panel.
  // Skips script/style/noscript/template and Tenaoshi-injected nodes.
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, META: 1, LINK: 1, TITLE: 1 };
  var MAX_DEPTH = 12;
  function clearCopiedHide(el) {
    // cloneNode copies attributes but cannot carry a session toggle to a new identity.
    if (el.hasAttribute('data-tenaoshi-preview-hidden') && !hiddenLayers.has(el)) revealLayer(el);
  }
  function directLayerText(el) {
    var text = '';
    el.childNodes.forEach(function (n) {
      if (n.nodeType === 3) text += n.textContent;
    });
    return text.trim().replace(/\s+/g, ' ');
  }
  function layerClassName(el) {
    return (
      typeof el.className === 'string' ? el.className : el.getAttribute('class') || ''
    ).trim();
  }
  // An Astro island may replace its server markup during hydration.
  function pendingIsland(el) {
    return el && el.closest && el.closest('astro-island[ssr]');
  }

  function serializeDOMNode(el, depth) {
    if (!el || el.nodeType !== 1) return null;
    clearCopiedHide(el);
    if (SKIP_TAGS[el.tagName] || (el.tagName === 'ASTRO-ISLAND' && el.hasAttribute('ssr')))
      return null;
    if (el.hasAttribute('data-tenaoshi-bridge')) return null;
    if (el.id === '__tenaoshi_styles__') return null;
    var id = getElId(el);
    var tag = el.tagName.toLowerCase();
    var cls = layerClassName(el);
    var text = directLayerText(el);
    if (!text && (!el.children || el.children.length === 0)) {
      text = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
    }
    if (text) text = text.slice(0, 60);

    var alt = '';
    var src = '';
    var imageLabel = '';
    if (tag === 'img') {
      alt = el.getAttribute('alt') || '';
      src = el.getAttribute('src') || '';
      var imgName = '';
      if (src) {
        try {
          var cleanSrc = src.split('?')[0].split('#')[0];
          var lastSlash = Math.max(
            cleanSrc.lastIndexOf('/'),
            cleanSrc.lastIndexOf(String.fromCharCode(92)),
          );
          imgName = lastSlash >= 0 ? cleanSrc.substring(lastSlash + 1) : cleanSrc;
        } catch (_e) {}
      }
      imageLabel = alt || imgName || 'Image';
    }

    // Keep the visual tree bounded, but retain identities for canvas-only targets.
    var canvasDescendants;
    if (depth === MAX_DEPTH && el.children.length) {
      canvasDescendants = Array.from(el.querySelectorAll('*'), function (node) {
        clearCopiedHide(node);
        return {
          instanceId: elementInstances.identify(node),
          parentId: elementInstances.identify(node.parentElement),
          label: (
            directLayerText(node) ||
            layerClassName(node).split(' ')[0] ||
            node.getAttribute('aria-label') ||
            node.getAttribute('alt') ||
            node.id ||
            node.localName
          ).slice(0, 60),
          id: node.getAttribute('__TENAOSHI_SOURCE_ATTR__') || '',
        };
      });
    }
    var children = [];
    if (depth < MAX_DEPTH && el.children) {
      for (var i = 0; i < el.children.length; i++) {
        var child = serializeDOMNode(el.children[i], depth + 1);
        if (child) children.push(child);
      }
    }
    return {
      id: id,
      instanceId: elementInstances.list(el),
      name: tag,
      className: cls,
      text: text || undefined,
      alt: alt || undefined,
      src: src || undefined,
      imageLabel: imageLabel || undefined,
      autoLayout:
        isPreviewAutoLayoutWrapper(
          el,
          '__TENAOSHI_SOURCE_ATTR__',
          '__TENAOSHI_HOVER_ATTR__',
          '__TENAOSHI_SELECTED_ATTR__',
        ) || undefined,
      children: children,
      canvasDescendants: canvasDescendants,
    };
  }

  // `rendered`: the page was just rendered from source (loaded, or elements or stamps changed), so its stamps are current.
  var lastAnnotationViewport = '';
  function annotationViewport() {
    if (!window.location) return;
    return {
      path: window.location.pathname,
      x: window.scrollX,
      y: window.scrollY,
      suffix: (window.location.search || '') + (window.location.hash || ''),
    };
  }
  let themeSheet: CSSStyleSheet | undefined;
  let themeUrl = '';
  function clearTheme() {
    if (!themeSheet) return;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (sheet) => sheet !== themeSheet,
    );
    themeSheet = undefined;
    themeUrl = '';
  }
  function sendAnnotationViewport(force) {
    if (themeSheet && themeUrl !== window.location.href) clearTheme();
    if (comparisonPreviewUrl && comparisonPreviewUrl !== window.location.href) {
      clearComparisonStyles();
      previewOverrides.clearText();
      comparisonInstantText.clearText();
      comparisonPreviewUrl = undefined;
    }
    var viewport = annotationViewport();
    if (!viewport) return;
    var position = { ...viewport, title: document.title };
    var signature = JSON.stringify(position);
    if (!force && signature === lastAnnotationViewport) return;
    lastAnnotationViewport = signature;
    postToEditor(
      {
        type: 'tenaoshi:annotation-viewport',
        ...position,
        documentId: previewDocumentId,
      },
      '*',
    );
  }
  window.addEventListener(
    'scroll',
    function () {
      sendAnnotationViewport(false);
    },
    { passive: true },
  );
  // SPA routers can change the URL without touching the DOM or firing popstate.
  if (window.navigation && 'oncurrententrychange' in window.navigation) {
    window.navigation.addEventListener('currententrychange', function () {
      sendAnnotationViewport(false);
    });
  } else if (window.history) {
    ['pushState', 'replaceState'].forEach(function (method) {
      var original = window.history[method];
      if (typeof original !== 'function') return;
      window.history[method] = function () {
        var result = original.apply(this, arguments);
        sendAnnotationViewport(false);
        return result;
      };
    });
  }
  window.addEventListener('hashchange', function () {
    sendAnnotationViewport(true);
  });
  window.addEventListener('popstate', function () {
    sendAnnotationViewport(true);
  });

  // A router can retain the layout while replacing the page. Cancel pending
  // inline edits and selection recovery before the old nodes disappear.
  window.addEventListener('tenaoshi:navigate', function () {
    routeEpoch++;
    window.__tenaoshi_inline_editing__?.blur();
    var marked = document.querySelectorAll('[__TENAOSHI_SELECTED_ATTR__]');
    for (var i = 0; i < marked.length; i++) marked[i].removeAttribute('__TENAOSHI_SELECTED_ATTR__');
    selected = null;
    selectedSlot = null;
    workbenchDrag.setTarget(null, '', 0);
    postToEditor({ type: 'tenaoshi:clear-selection', fromPointer: true }, '*');
  });
  window.addEventListener('tenaoshi:navigated', function () {
    sendDOMTree(true);
  });

  function sendDOMTree(rendered, stylesChanged) {
    selectionTreeDirty = true;
    var body = document.body;
    if (!body) return;
    // Remember a successful source render even if a later render empties the tree.
    hasRenderedSource();
    elementInstances.reset();
    var tree = [];
    for (var i = 0; i < body.children.length; i++) {
      var node = serializeDOMNode(body.children[i], 0);
      if (node) tree.push(node);
    }
    postToEditor(
      {
        type: 'tenaoshi:dom-tree',
        documentId: previewDocumentId,
        tree: tree,
        rendered: !!rendered,
        stylesChanged: !!stylesChanged,
      },
      '*',
    );
    sendAnnotationViewport(false);
  }

  function sendReadyState() {
    if (readyStateSent) return;
    // Try sourceAttr element first; fall back to any visible element in body
    var el =
      document.querySelector('[__TENAOSHI_SOURCE_ATTR__]') ||
      (document.body && document.body.firstElementChild);
    if (el) {
      var src = (el.getAttribute && el.getAttribute('__TENAOSHI_SOURCE_ATTR__')) || getElId(el);
      postToEditor(
        {
          type: 'tenaoshi:ready',
          documentId: previewDocumentId,
          source: src,
          title: document.title,
          ...annotationViewport(),
        },
        '*',
      );
      sendDOMTree(true);
      readyStateSent = true;
      if (readyInterval) {
        clearInterval(readyInterval);
        readyInterval = null;
      }
    }
  }

  window.addEventListener('pagehide', function () {
    clearTheme();
    readyStateSent = false;
    postToEditor({ type: 'tenaoshi:document-departed', documentId: previewDocumentId }, '*');
  });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) {
      lastAnnotationViewport = '';
      sendReadyState();
    }
  });

  window.__tenaoshi_refresh_selection__ = function () {
    if (selected) {
      sendMsg('tenaoshi:element-selected', selected, false, true);
    }
  };

  function stampFile(stamp) {
    var match = /^(.*?):[0-9]+:[0-9]+(?::[a-fA-F0-9]+)?$/.exec(stamp);
    return match && match[1];
  }

  // A render can add or remove layers from other files without changing
  // any of the selected file's source positions or their multiplicity.
  function sameFileStamps(src, all) {
    var file = stampFile(src);
    if (!file) return false;
    var remaining = new Map();
    selectedSlot.counts.forEach(function (count, key) {
      if (stampFile(key) === file) remaining.set(key, count);
    });
    for (var i = 0; i < all.length; i++) {
      var key = all[i].getAttribute('__TENAOSHI_SOURCE_ATTR__');
      if (stampFile(key) !== file) continue;
      var count = remaining.get(key);
      if (!count) return false;
      if (count === 1) remaining.delete(key);
      else remaining.set(key, count - 1);
    }
    return remaining.size === 0;
  }

  window.__tenaoshi_update_selection_node__ = function () {
    var all = document.querySelectorAll('[__TENAOSHI_SOURCE_ATTR__]');
    if (selected && selected.isConnected === false) {
      var src = selected.getAttribute('__TENAOSHI_SOURCE_ATTR__');
      var replacement = null;
      var ambiguousInstanceId;
      var remountedTemplate;
      if (src && selectedSlot && selectedSlot.uniqueSource === src) {
        // Unrelated stamps can change during a reorder. Match the selected source first.
        var matches = 0;
        for (var i = 0; i < all.length; i++) {
          var stamp = all[i].getAttribute('__TENAOSHI_SOURCE_ATTR__');
          if (stamp === src) {
            matches++;
            // A surviving sibling can inherit the source coordinates of a removed row.
            if (!selectedSlot.nodes.has(all[i])) replacement = all[i];
          }
        }
        if (matches > 1) replacement = null;
        // A save can shift adjacent rows onto each other's coordinates. When both
        // candidates are new and stamps changed, only the editor can verify a remap.
        var slot = selectedSlot.count === all.length ? all[selectedSlot.index] : null;
        var newSlot = slot && !selectedSlot.nodes.has(slot);
        if (newSlot && matches === 0) replacement = slot;
        else if (!slot || (newSlot && replacement && replacement !== slot)) {
          if (!replacement || !sameFileStamps(src, all)) {
            // A component reload can reset a filter and change the row count.
            // Let the editor verify a new, unique node against the exact saved revision.
            if (replacement && replacement.tagName === selected.tagName) {
              var digest = replacement.getAttribute('__TENAOSHI_SOURCE_ATTR__-revision');
              if (digest)
                remountedTemplate = { instanceId: elementInstances.identify(replacement), digest };
            }
            ambiguousInstanceId = selectedSlot.id;
            replacement = null;
          }
        }
        // A JSX swap can preserve every coordinate but change the element
        // occupying it. Let the editor verify the move against the save.
        if (replacement && replacement.tagName !== selected.tagName) {
          var file = stampFile(src);
          // Count mounted siblings too. A repeated row can reuse one old
          // instance and mount a second instance at the same source stamp.
          var currentCounts = new Map();
          for (var k = 0; k < all.length; k++) {
            var currentStamp = all[k].getAttribute('__TENAOSHI_SOURCE_ATTR__');
            currentCounts.set(currentStamp, (currentCounts.get(currentStamp) || 0) + 1);
          }
          for (var j = 0; j < all.length; j++) {
            var candidate = all[j];
            if (candidate.tagName !== selected.tagName || selectedSlot.nodes.has(candidate))
              continue;
            var candidateStamp = candidate.getAttribute('__TENAOSHI_SOURCE_ATTR__');
            // A sibling remounted at its own unique stamp with the same tag
            // supplies no evidence of a swap.
            if (
              selectedSlot.counts.get(candidateStamp) === 1 &&
              currentCounts.get(candidateStamp) === 1 &&
              selectedSlot.sameTagStamps.has(candidateStamp)
            )
              continue;
            if (stampFile(candidateStamp) === file) {
              ambiguousInstanceId = selectedSlot.id;
              replacement = null;
              break;
            }
          }
        }
      }
      if (document.querySelector('[__TENAOSHI_SELECTED_ATTR__]')) {
        // Prefer the surviving selection over guessing a new primary in a batch.
        deselectElement(selected);
      } else {
        selected = replacement;
        if (selected) selected.setAttribute('__TENAOSHI_SELECTED_ATTR__', '');
        else
          postToEditor(
            { type: 'tenaoshi:clear-selection', ambiguousInstanceId, remountedTemplate },
            '*',
          );
      }
    }
    if (hovered && hovered.isConnected === false) {
      var src = hovered.getAttribute('__TENAOSHI_SOURCE_ATTR__');
      var replacement = null;
      if (src) {
        for (var i = 0; i < all.length; i++) {
          if (all[i].getAttribute('__TENAOSHI_SOURCE_ATTR__') === src) {
            replacement = all[i];
            break;
          }
        }
      }
      hovered = replacement;
      if (!hovered) postToEditor({ type: 'tenaoshi:element-hover-exit' }, '*');
    }
  };

  // Components that hold el, innermost first. React keeps each component's props on its
  // fiber, and the __TENAOSHI_SOURCE_ATTR__ prop there is where that component is used, not where it is defined.
  function tenaoshiComponentName(type) {
    if (!type) return 'Component';
    for (var depth = 0; type && depth < 8; type = type.type, depth++) {
      var name =
        type.displayName ||
        type.name ||
        (type.render && (type.render.displayName || type.render.name));
      if (typeof name === 'string' && name) return name.slice(0, 128);
    }
    return 'Component';
  }
  function tenaoshiRootElement(fiber) {
    for (var child = fiber.child, depth = 0; child && depth < 50; child = child.child, depth++) {
      if (typeof child.type === 'string') return child.stateNode;
    }
    return null;
  }
  function tenaoshiOwners(el) {
    var owners = [];
    try {
      var key = Object.keys(el).find(function (name) {
        return name.indexOf('__reactFiber$') === 0;
      });
      if (!key) return owners;
      // React's development build records the component that created each element. The definition of
      // that component holds el, also when el is not its root, and also when el is passed to another
      // component as a child. A production build has no record: only a component whose root is el is found.
      var host = el[key];
      var propsKey = key.replace('__reactFiber$', '__reactProps$');
      if (
        host.alternate &&
        host.memoizedProps !== el[propsKey] &&
        host.alternate.memoizedProps === el[propsKey]
      ) {
        host = host.alternate;
      }
      var dev = '_debugOwner' in host;
      // A className reaches el through a further component only if that component has the same root.
      var anchor = el;
      for (
        var fiber = dev ? host._debugOwner : host.return, depth = 0;
        fiber && depth < 50 && owners.length < 6;
        fiber = dev ? fiber._debugOwner : fiber.return, depth++
      ) {
        if (!dev && typeof fiber.type === 'string') break;
        var props = fiber.memoizedProps;
        if (!fiber.type || !props || typeof props !== 'object') {
          if (dev) break;
          continue;
        }
        var root = tenaoshiRootElement(fiber);
        if (root !== anchor && (owners.length || !dev)) break;
        var stamp = props['__TENAOSHI_SOURCE_ATTR__'];
        // A component that library code created has no usage in source to edit.
        if (typeof stamp !== 'string') {
          if (dev) break;
          continue;
        }
        if (owners.length && owners[owners.length - 1].source === stamp) continue;
        anchor = root;
        var simple = Object.create(null);
        Object.keys(props)
          .slice(0, 100)
          .forEach(function (name) {
            var value = props[name];
            if (
              name.length <= 128 &&
              name !== 'children' &&
              name !== 'className' &&
              name !== '__TENAOSHI_SOURCE_ATTR__' &&
              name !== '__TENAOSHI_SOURCE_ATTR__-revision' &&
              name.indexOf('data-gl-') !== 0 &&
              ((typeof value === 'string' && value.length <= 256) ||
                typeof value === 'number' ||
                typeof value === 'boolean' ||
                value === null)
            )
              simple[name] = value;
          });
        owners.push({
          name: tenaoshiComponentName(fiber.type),
          source: stamp,
          props: simple,
          root: root === el,
        });
      }
    } catch (_e) {
      /* Owner data is optional; selection works without it. */
    }
    return owners;
  }

  // Reports an element to the editor: its source, instance, bounds and the computed styles the inspector reads.
  function svgSelection(el, style) {
    if (typeof SVGElement === 'undefined' || !(el instanceof SVGElement)) return;
    var root = el.localName === 'svg' ? el : el.ownerSVGElement;
    if (
      !root ||
      (root !== el &&
        (el.parentElement !== root ||
          el.hasAttribute('transform') ||
          !['rect', 'ellipse', 'circle', 'line', 'path', 'polygon'].includes(el.localName)))
    )
      return;
    var box = root.viewBox.baseVal;
    var bounds = root.hasAttribute('viewBox')
      ? [box.x, box.y, box.width, box.height]
      : [0, 0, root.clientWidth, root.clientHeight];
    if (!(bounds[2] > 0 && bounds[3] > 0)) return;
    var attrs = {};
    for (var key of [
      'x',
      'y',
      'width',
      'height',
      'cx',
      'cy',
      'rx',
      'ry',
      'r',
      'x1',
      'x2',
      'y1',
      'y2',
      'points',
      'd',
    ]) {
      if (el.hasAttribute(key)) attrs[key] = el.getAttribute(key);
    }
    // Computed colors serialize alpha as rgba(..., 0) or color(... / 0). Missing alpha also paints as zero.
    // Leave paint servers alone: their fallback color may be transparent.
    function transparent(color) {
      return (
        color === 'transparent' ||
        /^(?:rgba\([^)]*,\s*0|[a-z0-9-]+\([^)]*\/\s*(?:0%?|none))\)$/i.test(color)
      );
    }
    var noFill =
      style.fill === 'none' || transparent(style.fill) || parseFloat(style.fillOpacity) === 0;
    var noStroke =
      style.stroke === 'none' ||
      transparent(style.stroke) ||
      parseFloat(style.strokeWidth) === 0 ||
      parseFloat(style.strokeOpacity) === 0;
    return {
      bounds: bounds,
      attrs: attrs,
      needsPaint: noFill && noStroke,
      resetFillOpacity: parseFloat(style.fillOpacity) === 0,
      transparentColor: transparent(style.color),
    };
  }
  // Grid guides use layout pixels relative to the selected border box.
  // Preview zoom is outside this document and is handled by the editor.
  function hasGridTransform(el) {
    for (var node = el; node; node = node.parentElement) {
      var style = window.getComputedStyle(node);
      if (
        style.transform !== 'none' ||
        (style.scale && style.scale !== 'none') ||
        (style.rotate && style.rotate !== 'none') ||
        (style.offsetPath && style.offsetPath !== 'none') ||
        (style.zoom && Number(style.zoom) !== 1)
      )
        return true;
    }
    return false;
  }
  var watchingStates = false;
  const tokenHighlights = new Set<Animation>();
  function liveStates(el, force) {
    if ((!force && !watchingStates) || !el.matches) return '';
    return [':hover', ':active', ':focus', ':focus-visible', ':disabled']
      .filter(function (pseudo) {
        // In quirks mode a bare :hover or :active can miss non-link elements.
        return el.matches(':is(*)' + pseudo);
      })
      .join('');
  }
  // Engines differ on whether a single clipped axis uses the margin.
  // Probe once, only for a grid that needs the distinction.
  var singleAxisMargin;
  function supportsSingleAxisMargin() {
    if (singleAxisMargin !== undefined) return singleAxisMargin;
    var box = document.createElement('div');
    var child = document.createElement('div');
    box.style.cssText =
      'all:initial;position:fixed;top:0;left:0;width:4px;height:4px;overflow:clip visible;overflow-clip-margin:4px;opacity:0;pointer-events:none';
    child.style.cssText = 'all:initial;display:block;width:8px;height:4px;pointer-events:auto';
    box.appendChild(child);
    document.documentElement.appendChild(box);
    try {
      singleAxisMargin = document.elementsFromPoint(6, 2).includes(child);
      return singleAxisMargin;
    } finally {
      box.remove();
    }
  }
  // Paint containment clips even the otherwise visible axis.

  function gridClipExtent(cs, horizontal, size, start) {
    var overflow = horizontal ? cs.overflowX : cs.overflowY;
    var paint = /\b(paint|strict|content)\b/.test(cs.contain);
    if (overflow === 'visible' && !paint) return undefined;
    var offset = 0;
    if (
      (overflow === 'clip' || overflow === 'visible') &&
      cs.overflowClipMargin &&
      cs.overflowClipMargin !== '0px' &&
      (paint ||
        (cs.overflowX === 'clip' && cs.overflowY === 'clip') ||
        (cs.display.includes('grid') && supportsSingleAxisMargin()))
    ) {
      var margin = cs.overflowClipMargin;
      var pixels = margin.match(/-?[0-9.]+px/);
      if (pixels) offset = parseFloat(pixels[0]);
      var side = horizontal ? (start ? 'Left' : 'Right') : start ? 'Top' : 'Bottom';
      if (margin.includes('content-box')) offset -= parseFloat(cs['padding' + side]);
      if (margin.includes('border-box')) offset += parseFloat(cs['border' + side + 'Width']);
    }
    return String(start ? -offset : size + offset);
  }
  function sendMsg(type, el, isShift, refresh, selectedDisplays, selectionSnapshot) {
    if (type === 'tenaoshi:element-hovered') {
      postToEditor(
        {
          type: 'tenaoshi:overlay',
          instanceId: elementInstances.identify(el),
          isHover: true,
          fromLayer: hoveredFromLayer,
        },
        '*',
      );
      return;
    }
    if (pendingIsland(el)) return;
    if (type === 'tenaoshi:element-selected') rememberSlot(el);
    var r = el.getBoundingClientRect();
    var cs = window.getComputedStyle(el);
    var computedStyles = {
      writingMode: cs.writingMode,
      direction: cs.direction,
      gridScrollLeft: String(el.scrollLeft),
      gridScrollTop: String(el.scrollTop),
      gridClipLeft: gridClipExtent(cs, true, 0, true),
      gridClipTop: gridClipExtent(cs, false, 0, true),
      gridClientWidth: gridClipExtent(cs, true, el.clientWidth),
      gridClientHeight: gridClipExtent(cs, false, el.clientHeight),
      gridTransformed: cs.display?.includes('grid') && hasGridTransform(el) ? 'yes' : 'no',
      gridTemplateColumns: cs.gridTemplateColumns,
      gridTemplateRows: cs.gridTemplateRows,
      gridAutoFlow: cs.gridAutoFlow,
      minWidth: cs.minWidth,
      maxWidth: cs.maxWidth,
      minHeight: cs.minHeight,
      maxHeight: cs.maxHeight,
      overflow: cs.overflow,
      borderStyle: cs.borderStyle,
      borderTopLeftRadius: cs.borderTopLeftRadius,
      borderTopRightRadius: cs.borderTopRightRadius,
      borderBottomRightRadius: cs.borderBottomRightRadius,
      borderBottomLeftRadius: cs.borderBottomLeftRadius,
      fontStyle: cs.fontStyle,
      textDecorationLine: cs.textDecorationLine,
      right: cs.right,
      bottom: cs.bottom,
      tagName: el.tagName.toLowerCase(),
      display: cs.display,
      flexDirection: cs.flexDirection,
      justifyContent: cs.justifyContent,
      alignContent: cs.alignContent,
      alignItems: cs.alignItems,
      flexWrap: cs.flexWrap,
      gap: cs.gap,
      rowGap: cs.rowGap,
      columnGap: cs.columnGap,
      marginTop: cs.marginTop,
      marginBottom: cs.marginBottom,
      marginLeft: cs.marginLeft,
      marginRight: cs.marginRight,
      paddingTop: cs.paddingTop,
      paddingBottom: cs.paddingBottom,
      paddingLeft: cs.paddingLeft,
      paddingRight: cs.paddingRight,
      fontFamily: cs.fontFamily,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      translate: cs.translate,
      lineHeight: cs.lineHeight,
      letterSpacing: cs.letterSpacing,
      textAlign: cs.textAlign,
      textDecoration: cs.textDecoration,
      color: cs.color,
      backgroundColor: cs.backgroundColor,
      background: cs.background,
      backgroundImage: cs.backgroundImage,
      opacity: cs.opacity,
      borderColor: cs.borderColor,
      borderWidth: cs.borderWidth,
      borderRadius: cs.borderRadius,
      boxShadow: cs.boxShadow,
      transform: cs.transform,
      width: cs.width,
      height: cs.height,
      position: cs.position,
      top: cs.top,
      left: cs.left,
      flex: cs.flex,
      flexGrow: cs.flexGrow,
      flexBasis: cs.flexBasis,
      flexShrink: cs.flexShrink,
      alignSelf: cs.alignSelf,
      inlineStyle: el.getAttribute?.('style') ?? null,
    };
    postToEditor(
      {
        type: 'tenaoshi:overlay',
        liveStates: liveStates(el),
        source: getElId(el),
        instanceId: elementInstances.identify(el),
        sourceDigest: el.getAttribute('__TENAOSHI_SOURCE_ATTR__-revision'),
        isUnstamped: !el.hasAttribute('__TENAOSHI_SOURCE_ATTR__'),
        isShift: !!isShift,
        refresh: !!refresh,
        ...(selectionSnapshot && { selectionSnapshot: true }),
        rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        isHover: false,
        owners: tenaoshiOwners(el),
        computedStyles: computedStyles,
        svg: type === 'tenaoshi:element-selected' ? svgSelection(el, cs) : undefined,
        plainImage: plainImage(el),
        selectedDisplays: selectedDisplays,
        sizing: type === 'tenaoshi:element-selected' ? previewSizing(el, cs) : null,
        textEditable:
          el instanceof HTMLElement &&
          !el.children.length &&
          !/^(input|textarea|select|script|style)$/.test(el.localName) &&
          Array.prototype.some.call(el.childNodes, function (node) {
            return node.nodeType === 3;
          }),
        applicationText:
          (el instanceof HTMLElement && el.isContentEditable) ||
          !!el.closest('input, textarea, select, [role~="textbox"]'),
        rowKey: el.getAttribute('data-row-key'),
        textContent: getElementTextContent(el),
      },
      '*',
    );
  }

  function plainImage(el) {
    return (
      !!el &&
      el.isConnected &&
      el.localName === 'img' &&
      !el.closest('picture') &&
      !el.hasAttribute('srcset')
    );
  }

  // The bounded layer tree omits deep canvas selections. Resolve those only
  // while marked, without making them available to unrelated edit commands.
  function comparisonElement(id) {
    return (
      elementInstances.find(id) ||
      Array.from(document.querySelectorAll('[__TENAOSHI_SELECTED_ATTR__]')).find(
        (node) => elementInstances.identify(node) === id,
      )
    );
  }

  function selectPointerElement(target, isShift) {
    if (pendingIsland(target)) return;
    if (!isShift) {
      var old = document.querySelectorAll('[__TENAOSHI_SELECTED_ATTR__]');
      for (var i = 0; i < old.length; i++) {
        old[i].removeAttribute('__TENAOSHI_SELECTED_ATTR__');
      }
    }

    if (isShift && target.hasAttribute('__TENAOSHI_SELECTED_ATTR__')) {
      deselectElement(target);
    } else {
      selected = target;
      target.setAttribute('__TENAOSHI_SELECTED_ATTR__', '');
      sendMsg('tenaoshi:element-selected', target, isShift);
    }
  }

  document.addEventListener(
    'pointerdown',
    function (e) {
      // The editor cannot see this press, and selecting prevents a focus change.
      postToEditor({ type: 'tenaoshi:preview-pointerdown' }, '*');
      if (interactionMode) return;
      workbenchDrag.clearClick();
      if (e.target.isContentEditable) return;
      var selectTarget = resolveElementAtPoint(e.clientX, e.clientY);
      if (!selectTarget || !e.isPrimary || e.button !== 0) return;
      if (
        !workbenchDrag.begin(e, selectTarget, function () {
          selectPointerElement(selectTarget, false);
        })
      ) {
        selectPointerElement(selectTarget, !!e.shiftKey);
      }
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );

  document.addEventListener(
    'pointermove',
    function (e) {
      if (interactionMode) return;
      if (workbenchDrag.move(e)) return;
      var el = resolveElementAtPoint(e.clientX, e.clientY);
      if (el) {
        if (hovered !== el || hoveredFromLayer) {
          if (hovered) hovered.removeAttribute('__TENAOSHI_HOVER_ATTR__');
          hovered = el;
          hoveredFromLayer = false;
          el.setAttribute('__TENAOSHI_HOVER_ATTR__', '');
          sendMsg('tenaoshi:element-hovered', el);
        }
      } else if (hovered) {
        hovered.removeAttribute('__TENAOSHI_HOVER_ATTR__');
        hovered = null;
        hoveredFromLayer = false;
        postToEditor({ type: 'tenaoshi:element-hover-exit' }, '*');
      }
    },
    true,
  );

  document.addEventListener(
    'pointerup',
    function (e) {
      if (interactionMode) return;
      workbenchDrag.end(e);
    },
    true,
  );

  document.addEventListener(
    'lostpointercapture',
    function (e) {
      workbenchDrag.cancel(e.pointerId);
    },
    true,
  );
  document.addEventListener(
    'pointercancel',
    function (e) {
      workbenchDrag.cancel(e.pointerId);
    },
    true,
  );

  document.addEventListener(
    'contextmenu',
    function (e) {
      if (interactionMode) return;
      // ── CST CONTEXTMENU DETECTION ─────────────────────────────────────
      var target = e.target;
      if (target.nodeType === 3) target = target.parentNode;
      // Try sourceAttr walk-up first
      var srcEl = target && target.closest && target.closest('[__TENAOSHI_SOURCE_ATTR__]');
      if (!srcEl) {
        // CST fallback
        srcEl = resolveElementAtPoint(e.clientX, e.clientY, false);
        if (srcEl && (srcEl === document.body || srcEl === document.documentElement)) srcEl = null;
      }
      if (srcEl) {
        e.preventDefault();
        var layerStack = [];
        var curr = srcEl;
        while (curr && curr !== document.body && curr !== document.documentElement) {
          if (curr.hasAttribute && curr.hasAttribute('__TENAOSHI_SOURCE_ATTR__')) {
            var src = curr.getAttribute('__TENAOSHI_SOURCE_ATTR__') || '';
            var tagName = (curr.tagName || '').toLowerCase();
            var name = curr.getAttribute('data-gl-name') || tagName;
            layerStack.push({ source: src, tagName: tagName, name: name });
          }
          curr = curr.parentElement;
        }
        postToEditor(
          {
            type: 'tenaoshi:contextmenu',
            source: getElId(srcEl),
            clientX: e.clientX,
            clientY: e.clientY,
            layerStack: layerStack,
          },
          '*',
        );
      }
    },
    true,
  );

  document.addEventListener(
    'click',
    function (e) {
      if (workbenchDrag.consumeClick(e)) return;
      if (interactionMode || e.target.isContentEditable) return;
      var target = e.target;
      if (target.nodeType === 3) target = target.parentNode;
      var el = target && target.closest && target.closest('[__TENAOSHI_SOURCE_ATTR__]');
      if (!el) el = resolveElementAtPoint(e.clientX, e.clientY, false);
      if (el) {
        e.preventDefault();
        e.stopPropagation();
      } else {
        var old = document.querySelectorAll('[__TENAOSHI_SELECTED_ATTR__]');
        for (var i = 0; i < old.length; i++) {
          old[i].removeAttribute('__TENAOSHI_SELECTED_ATTR__');
        }
        selected = null;
        postToEditor({ type: 'tenaoshi:clear-selection', fromPointer: true }, '*');
      }
    },
    true,
  );

  document.addEventListener(
    'dblclick',
    async function (e) {
      if (interactionMode || e.target.isContentEditable) return;
      var el = resolveElementAtPoint(e.clientX, e.clientY);
      if (el) {
        e.preventDefault();
        e.stopPropagation();
        var old = document.querySelectorAll('[__TENAOSHI_SELECTED_ATTR__]');
        for (var i = 0; i < old.length; i++) {
          old[i].removeAttribute('__TENAOSHI_SELECTED_ATTR__');
        }
        selected = el;
        el.setAttribute('__TENAOSHI_SELECTED_ATTR__', '');
        sendMsg('tenaoshi:element-selected', el, false);

        if (blockedLayers.has(elementInstances.identify(el))) return;
        var textVal = getElementTextContent(el);
        // Rich text/container edits need a source-aware operation; contentEditable
        // would flatten their nested markup before a source write can validate it.
        if (
          el instanceof HTMLElement &&
          typeof textVal === 'string' &&
          textVal.trim() &&
          el.children.length === 0
        ) {
          var originalText = el.textContent;
          var editEpoch = inlineEditEpoch;
          var editRoute = routeEpoch;
          // An interpolation can render into the very same text node as its literal.
          var stamp = el.getAttribute('__TENAOSHI_SOURCE_ATTR__') || '';
          if (/\.(vue|svelte):\d+:\d+/i.test(stamp)) {
            pendingInline?.(false);
            var requestId = ++inlineRequest;
            var allowed = await new Promise(function (resolve) {
              var timer = setTimeout(function () {
                finish(false);
              }, 5000);
              function finish(result) {
                clearTimeout(timer);
                pendingInline = null;
                resolve(result);
              }
              pendingInline = finish;
              postToEditor(
                {
                  type: 'tenaoshi:check-inline-text',
                  requestId,
                  documentId: previewDocumentId,
                  epoch: editEpoch,
                  instanceId: elementInstances.identify(el),
                  source: stamp,
                  text: textVal,
                },
                '*',
              );
            });
            if (
              !allowed ||
              interactionMode ||
              selected !== el ||
              !el.isConnected ||
              editEpoch !== inlineEditEpoch ||
              editRoute !== routeEpoch ||
              el.textContent !== originalText ||
              el.getAttribute('__TENAOSHI_SOURCE_ATTR__') !== stamp ||
              blockedLayers.has(elementInstances.identify(el))
            )
              return;
          }
          var originalContentEditable = el.getAttribute('contenteditable');
          el.contentEditable = 'plaintext-only';
          el.focus();

          // Select all text content
          var range = document.createRange();
          range.selectNodeContents(el);
          var sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
          }

          // Add visual indicator styling
          var prevOutline = el.style.outline;
          var prevOutlineOffset = el.style.outlineOffset;
          el.style.outline = '2px dashed #38bdf8';
          el.style.outlineOffset = '2px';

          window.__tenaoshi_inline_editing__ = el;

          var finished = false;
          function commitInlineEdit() {
            if (finished) return;
            finished = true;
            if (originalContentEditable === null) el.removeAttribute('contenteditable');
            else el.setAttribute('contenteditable', originalContentEditable);
            el.style.outline = prevOutline;
            el.style.outlineOffset = prevOutlineOffset;
            window.__tenaoshi_inline_editing__ = null;

            var newText = el.textContent ? el.textContent.trim() : '';
            var src =
              (el.getAttribute && el.getAttribute('__TENAOSHI_SOURCE_ATTR__')) || getElId(el);
            // Let the editor apply the preview only after accepting this edit's session.
            if (el.textContent !== originalText) el.textContent = originalText;
            if (editEpoch !== inlineEditEpoch || editRoute !== routeEpoch) return;
            if (newText !== (originalText ? originalText.trim() : '')) {
              // The edit is trimmed, but an edge space that separates the text from adjacent page text is a word break.
              var value = newText,
                before = el.previousSibling,
                after = el.nextSibling;
              if (
                value &&
                (originalText || '').charAt(0) === ' ' &&
                before &&
                before.nodeType === 3 &&
                (before.nodeValue || '').slice(-1).trim()
              )
                value = ' ' + value;
              if (
                value &&
                (originalText || '').slice(-1) === ' ' &&
                after &&
                after.nodeType === 3 &&
                (after.nodeValue || '').charAt(0).trim()
              )
                value += ' ';
              postToEditor(
                {
                  type: 'tenaoshi:inline-text-edit',
                  documentId: previewDocumentId,
                  epoch: editEpoch,
                  source: src,
                  instanceId: elementInstances.identify(el),
                  previousValue: originalText || '',
                  value: value,
                },
                '*',
              );
            }
          }

          el.addEventListener('blur', function onBlur() {
            commitInlineEdit();
            el.removeEventListener('blur', onBlur);
          });

          el.addEventListener('keydown', function onKeyDown(ev) {
            if (ev.key === 'Enter' && !ev.shiftKey) {
              ev.preventDefault();
              el.blur();
              el.removeEventListener('keydown', onKeyDown);
            }
            if (ev.key === 'Escape') {
              ev.preventDefault();
              el.textContent = originalText;
              el.blur();
              el.removeEventListener('keydown', onKeyDown);
            }
          });
        }
      }
    },
    true,
  );

  function getEditorUrl() {
    return (
      (window.location.ancestorOrigins && window.location.ancestorOrigins[0]) || document.referrer
    );
  }

  window.addEventListener(
    'paste',
    function (event) {
      if (!editorShortcuts || interactionMode || !getEditorUrl()) return;
      const payload = assetPaste(event);
      if (!payload) return;
      event.stopImmediatePropagation();
      postToEditor(payload, new URL(getEditorUrl()).origin);
    },
    true,
  );
  for (const name of ['dragover', 'drop']) {
    window.addEventListener(
      name,
      function (event) {
        if (!editorShortcuts || interactionMode || !event.dataTransfer?.types.includes('Files'))
          return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (name === 'drop' && getEditorUrl()) {
          const files = event.dataTransfer.files;
          postToEditor(
            { type: 'tenaoshi:image-drop', file: files.length === 1 ? files[0] : null },
            new URL(getEditorUrl()).origin,
          );
        }
      },
      true,
    );
  }

  installCanvasGestureForwarding(window, {
    enabled: function () {
      return editorShortcuts && !interactionMode;
    },
    editorUrl: getEditorUrl,
    documentId: previewDocumentId,
    selectedAttribute: '__TENAOSHI_SELECTED_ATTR__',
    navigationKey: canvasNavigationKey,
    trustedMessage: trustedWindowMessage,
  });

  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && workbenchDrag.cancel()) {
      e.preventDefault();
      return;
    }
    var action = editorShortcuts && !interactionMode && editorShortcut(e, true);
    if (action && action !== 'paste') {
      if (action === 'command-palette') commandPaletteFocus = document.activeElement;
      if (action === 'copy') markLayerCopy();
      else e.preventDefault();
      postToEditor({ type: 'tenaoshi:editor-shortcut', action: action }, '*');
    }
  });

  var pendingComparison = null;
  function scrollComparison(request, expires) {
    // A manual page action supersedes any pending centering request.
    pendingComparison = null;
    const { direction, x, y, source } = request;
    const paging = direction === 1 || direction === -1;
    // Responsive reflow may have moved the pinned element. Prefer a unique
    // source occurrence, falling back to the pin for repeated or large layers.
    if (typeof source === 'string' && source) {
      // Vite stamps absolute paths while stored annotations are project-relative.
      const targets = Array.from(document.querySelectorAll('[__TENAOSHI_SOURCE_ATTR__]')).filter(
        (node) => {
          const stamp = node.getAttribute('__TENAOSHI_SOURCE_ATTR__').replaceAll('\\', '/');
          return stamp === source || stamp.endsWith('/' + source);
        },
      );
      // A script or app shell can trigger ready before the annotated
      // component mounts. Keep the coordinate fallback until its stamp arrives.
      if (!paging && !targets.length && Date.now() < expires) {
        pendingComparison = { request, expires };
      }
      if (targets.length === 1) {
        const target = targets[0];
        // scrollIntoView can move the embedding approval dialog. Scroll
        // each inner pane directly, then center within this window only.
        // Reveal clipped targets without letting hidden panes consume page commands.
        const scrollable = paging ? /^(auto|scroll|overlay)$/ : /^(auto|scroll|overlay|hidden)$/;
        for (
          let pane = target.parentElement;
          pane && pane !== document.scrollingElement;
          pane = pane.parentElement
        ) {
          const style = getComputedStyle(pane);
          const vertical =
            scrollable.test(style.overflowY) && pane.scrollHeight > pane.clientHeight;
          const horizontal =
            scrollable.test(style.overflowX) && pane.scrollWidth > pane.clientWidth;
          if (paging) {
            if (!vertical) continue;
            const previous = pane.scrollTop;
            pane.scrollBy({ top: direction * pane.clientHeight * 0.8, behavior: 'instant' });
            if (previous !== pane.scrollTop) return;
            continue;
          }
          if (!vertical && !horizontal) continue;
          const box = pane.getBoundingClientRect();
          const rect = target.getBoundingClientRect();
          // DOMRects include ancestor transforms. Scroll offsets and borders
          // are in the pane's local CSS pixels, independently on each axis.
          const scaleX = box.width / pane.offsetWidth;
          const scaleY = box.height / pane.offsetHeight;
          pane.scrollBy({
            left:
              horizontal && scaleX > 0 && Number.isFinite(scaleX)
                ? (rect.left + rect.width / 2 - box.left) / scaleX -
                  pane.clientLeft -
                  pane.clientWidth / 2
                : 0,
            top:
              vertical && scaleY > 0 && Number.isFinite(scaleY)
                ? (rect.top + rect.height / 2 - box.top) / scaleY -
                  pane.clientTop -
                  pane.clientHeight / 2
                : 0,
            behavior: 'instant',
          });
        }
        const rect = target.getBoundingClientRect();
        if (!paging && rect.height <= window.innerHeight && rect.height > 0) {
          window.scrollBy({
            left: rect.left + rect.width / 2 - window.innerWidth / 2,
            top: rect.top + rect.height / 2 - window.innerHeight / 2,
            behavior: 'instant',
          });
          return;
        }
      }
    }
    if (paging) {
      window.scrollBy({ top: direction * window.innerHeight * 0.8, behavior: 'instant' });
      return;
    }
    if (Number.isFinite(x) && Number.isFinite(y))
      window.scrollTo({
        left: x - window.innerWidth / 2,
        top: y - window.innerHeight / 2,
        behavior: 'instant',
      });
  }

  // Sample both states synchronously in the After frame so unrelated differences
  // between app startups do not count as CSS changes. Exclude inherited custom
  // properties themselves: only their effect on rendered properties counts.
  function measureImpact(patch, selector, measureCascade) {
    const token = patch.property.startsWith('--');
    const nodes = document.querySelectorAll(token ? ':root, body, body *' : patch.selector);
    const properties = token
      ? [
          'color',
          'background-color',
          'font-size',
          'font-weight',
          'line-height',
          'letter-spacing',
          'opacity',
          'width',
          'height',
          'margin',
          'padding',
          'gap',
          'border-color',
          'border-radius',
          'box-shadow',
          'transform',
          'fill',
          'stroke',
        ]
      : [patch.property];
    const samples = [];
    let skipped = 0;
    for (let i = 0; i < Math.min(500, nodes.length); i++) {
      const node = nodes[i];
      const style = getComputedStyle(node);
      if (!node.getClientRects().length || style.visibility !== 'visible') {
        skipped++;
        continue;
      }
      const label =
        node.localName +
        (node.id
          ? '#' + node.id
          : Array.from(node.classList)
              .slice(0, 2)
              .map((name) => '.' + name)
              .join(''));
      samples.push({
        node,
        label: label.slice(0, 100) + ' [' + (i + 1) + ']',
        before: properties.map((prop) => style.getPropertyValue(prop)),
      });
    }
    return () => {
      const changes = [];
      const cascade = [];
      let cascadeSkipped = 0;
      for (const { node, label, before } of samples) {
        const style = getComputedStyle(node);
        let changed = false;
        for (let i = 0; i < properties.length; i++) {
          const value = style.getPropertyValue(properties[i]);
          if (value !== before[i]) {
            changes.push(
              label +
                ' · ' +
                properties[i] +
                ' · ' +
                before[i].slice(0, 80) +
                ' → ' +
                value.slice(0, 80),
            );
            changed = true;
            break;
          }
        }
        if (measureCascade && !changed && node.matches(selector)) {
          if (cascade.length >= 8) cascadeSkipped++;
          else cascade.push({ label, trace: inspectDeclarations(node, [patch.property]) });
        }
      }
      return {
        checked: samples.length,
        skipped: skipped + Math.max(0, nodes.length - 500),
        count: changes.length,
        examples: changes.slice(0, 50),
        cascade: measureCascade
          ? { selector, samples: cascade, skipped: cascadeSkipped }
          : undefined,
      };
    };
  }

  window.addEventListener('message', async function (e) {
    // The editor may have another origin than this page. The referrer names it only until
    // the page navigates; ancestorOrigins names the embedding page for the whole session.
    if (!trustedWindowMessage(e, window.parent, getEditorUrl())) return;
    if (!e.data || (e.data.documentId && e.data.documentId !== previewDocumentId)) return;
    if (e.data.type === 'tenaoshi:comparison-preview') {
      const operation = e.data.operation;
      if (!operation) return;
      const clearsStyles =
        operation.type === 'tenaoshi:clear-preview' &&
        operation.channel === 'canvas' &&
        !operation.sourceId &&
        !operation.source;
      const clearsText = operation.type === 'tenaoshi:clear-text-preview';
      if (
        e.data.url !== window.location.href &&
        !(e.data.url === null && (clearsStyles || clearsText))
      )
        return;
      if (!clearsStyles && !clearsText) comparisonPreviewUrl = e.data.url;
      if (clearsText) {
        if (operation.channel !== 'instant') previewOverrides.clearText(operation.keep === true);
        if (operation.channel !== 'staged')
          comparisonInstantText.clearText(operation.keep === true);
        return;
      }
      const source = operation.sourceId || operation.source;
      if (!source) {
        if (clearsStyles) {
          clearComparisonStyles();
        }
        return;
      }
      // Instance IDs belong to the editing document. Require one exact source match here.
      const matches = Array.from(document.querySelectorAll('[__TENAOSHI_SOURCE_ATTR__]')).filter(
        function (el) {
          return el.getAttribute('__TENAOSHI_SOURCE_ATTR__') === source;
        },
      );
      if (matches.length !== 1) return;
      const target = matches[0];
      if (operation.type === 'tenaoshi:optimistic-text' && typeof operation.value === 'string') {
        const overrides =
          operation.channel === 'instant' ? comparisonInstantText : previewOverrides;
        overrides.previewText(target, operation.value);
      }
      if (operation.type === 'tenaoshi:preview-style' && Array.isArray(operation.rules)) {
        clearComparisonStyles();
        const declarations = new Map<string, CSSStyleDeclaration[]>();
        inspectorRules(window, target, undefined, Infinity, undefined, (rule, style) => {
          const key = JSON.stringify([rule.file, rule.selector, rule.media]);
          const matches = declarations.get(key) ?? [];
          matches.push(style);
          declarations.set(key, matches);
        });
        for (const rule of operation.rules) {
          if (rule.targetOnly) {
            if (rule.media && !window.matchMedia(rule.media).matches) continue;
            if (
              rule.blockedBy?.some(
                ({ media, className }) =>
                  (!className || target.classList.contains(className)) &&
                  window.matchMedia(media).matches,
              )
            )
              continue;
            const inlineStyles = {};
            const scopedStyles = {};
            for (const [name, value] of Object.entries(rule.styles)) {
              const property = name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
              const previous = rule.stylexValues?.[name];
              if (
                previous !== undefined &&
                previewStylexRule(target, property, String(value), previous, rule.media)
              )
                continue;
              if (target.style?.getPropertyValue(property)) inlineStyles[property] = value;
              else scopedStyles[property] = value;
            }
            if (Object.keys(inlineStyles).length) {
              previewOverrides.applyStyle(target, inlineStyles, 'canvas', true);
              comparisonStyles.add(target);
            }
            if (Object.keys(scopedStyles).length) {
              if (!comparisonStyleElement) {
                comparisonStyleElement = document.createElement('style');
                comparisonStyleTarget = target;
                target.setAttribute('data-tenaoshi-resize-preview', '');
                document.head.appendChild(comparisonStyleElement);
              }
              const sheet = comparisonStyleElement.sheet;
              if (sheet) {
                const index = sheet.insertRule(
                  '[data-tenaoshi-resize-preview] {}',
                  sheet.cssRules.length,
                );
                const declaration = { style: (sheet.cssRules[index] as CSSStyleRule).style };
                previewOverrides.applyStyle(declaration, scopedStyles, 'canvas');
              }
            }
            continue;
          }
          const matches = declarations.get(JSON.stringify([rule.file, rule.selector, rule.media]));
          if (matches?.length !== 1) continue;
          const declaration = { style: matches[0] };
          previewOverrides.applyStyle(declaration, rule.styles, 'canvas', true);
          comparisonStyles.add(declaration);
        }
      }
      return;
    }
    if (e.data.type === 'tenaoshi:reload-preview') {
      window.location.reload();
      return;
    }
    if (e.data.type === 'tenaoshi:watch-states') {
      watchingStates = e.data.enabled === true;
      // Opening details with the keyboard may already be inside a hover.
      // Publish it before the first trace, even if it ends before the next frame.
      if (watchingStates && selected && selected.isConnected !== false) {
        lastSentRect = null;
        sendMsg('tenaoshi:element-selected', selected, false, true);
      }
      return;
    }
    if (e.data.type === 'tenaoshi:health-check' && readyStateSent) {
      postToEditor(
        {
          type: 'tenaoshi:health-result',
          requestId: e.data.requestId,
          documentId: previewDocumentId,
          hotUpdateAttempted: window.__tenaoshi_hot_update_attempted__ === true,
        },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:clear-theme') {
      clearTheme();
      return;
    }
    if (e.data.type === 'tenaoshi:preview-theme') {
      const { requestId, variables, documentId } = e.data;
      if (
        documentId !== previewDocumentId ||
        typeof requestId !== 'string' ||
        !requestId ||
        requestId.length > 128
      )
        return;
      let themeCount = 0;
      try {
        if (!Array.isArray(variables) || !variables.length || variables.length > 600) throw Error();
        // Keep application styles and inline priorities intact, even if they change during preview.
        const sheet = new CSSStyleSheet();
        sheet.insertRule(':root {}');
        const declarations = sheet.cssRules[0].style;
        for (const item of variables) {
          const { name, value } = item;
          if (
            typeof name !== 'string' ||
            !/^--[a-z_][\w-]{0,79}$/i.test(name) ||
            typeof value !== 'string' ||
            value.length > 128 ||
            (!(
              /^(?:#[a-f\d]{3,8}|(?:rgb|oklch)\([\d.e+% /-]+\))$/i.test(value) &&
              CSS.supports('color', value)
            ) &&
              !/^(?:\d+|\d*\.\d+)(?:px|rem|em|%|vh|vw|ch)?$/.test(value))
          )
            throw Error();
          declarations.setProperty(name, value, 'important');
        }
        if (declarations.length !== variables.length) throw Error();
        document.adoptedStyleSheets = [
          ...document.adoptedStyleSheets.filter((s) => s !== themeSheet),
          sheet,
        ];
        themeSheet = sheet;
        themeUrl = window.location.href;
        themeCount = declarations.length;
      } catch {
        clearTheme();
      }
      postToEditor({ type: 'tenaoshi:preview-theme-result', requestId, themeCount }, e.origin);
      return;
    }
    if (e.data.type === 'tenaoshi:rendered-audit') {
      const { requestId } = e.data;
      if (typeof requestId !== 'string' || !requestId || requestId.length > 128 || !document.body)
        return;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const audit = { pixel: canvas.getContext('2d', { willReadFrequently: true }) };
      const samples = [];
      const seen = new Set();
      const walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
      );
      let visited = 0,
        limited = false;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (++visited > 3000 || samples.length >= 400) {
          limited = true;
          break;
        }
        if (node.nodeType !== Node.TEXT_NODE || !node.nodeValue?.trim()) continue;
        const el = node.parentElement;
        if (!(el instanceof HTMLElement) || seen.has(el)) continue;
        seen.add(el);
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const style = getComputedStyle(el);
        if (
          style.visibility !== 'visible' ||
          (el.checkVisibility &&
            !el.checkVisibility({ opacityProperty: true, contentVisibilityAuto: true }))
        )
          continue;
        let source = '',
          depth = 0;
        for (let parent = el; parent; parent = parent.parentElement) {
          if (++depth > 64) {
            limited = true;
            break;
          }
          source ||= parent.getAttribute('__TENAOSHI_SOURCE_ATTR__') || '';
        }
        if (depth > 64) continue;
        const size = parseFloat(style.fontSize);
        if (!Number.isFinite(size) || size <= 0) continue;
        const threshold =
          size >= 24 || (size >= 56 / 3 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
        let ratio = null;
        try {
          if (!style.webkitTextFillColor || style.webkitTextFillColor === style.color)
            ratio = measureSelectionVisuals(el, audit).contrastRatio;
        } catch {
          // Canvas reads may be unavailable for this document.
        }
        samples.push({
          source: source.slice(0, 240),
          tag: el.localName.slice(0, 64),
          size,
          threshold,
          ratio,
        });
      }
      postToEditor(
        { type: 'tenaoshi:rendered-audit-result', requestId, renderedAudit: { samples, limited } },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:highlight-token') {
      for (const animation of tokenHighlights) animation.cancel();
      tokenHighlights.clear();
      const { kind, value, requestId } = e.data;
      if (!requestId || typeof value !== 'string' || value.length > 160) return;
      if (kind === 'component') {
        const sources = e.data.sources;
        if (
          !Array.isArray(sources) ||
          sources.length > 101 ||
          !sources.every((s) => typeof s === 'string' && s.length < 2048)
        )
          return;
        const frame = { outline: '3px solid #e02c87', outlineOffset: '-2px' };
        for (const [prop, raw] of Object.entries(e.data.styles ?? {})) {
          if (
            !/^(?:color|backgroundColor|borderColor|borderRadius|fontSize|fontWeight|lineHeight|gap|(?:padding|margin)(?:Left|Right|Top|Bottom)?)$/.test(
              prop,
            )
          )
            continue;
          if (
            typeof raw !== 'string' ||
            raw.length > 256 ||
            !/^[-a-zA-Z0-9#().%, /]+$/.test(raw) ||
            /(?:url|var|env|attr|image)\s*\(/i.test(raw)
          )
            continue;
          const probe = document.createElement('span').style;
          probe[prop] = raw;
          if (probe[prop]) frame[prop] = probe[prop];
        }
        const nodes = document.querySelectorAll('[__TENAOSHI_SOURCE_ATTR__]');
        let count = 0;
        for (let i = 0; i < Math.min(nodes.length, 2000); i++) {
          const node = nodes[i];
          const source = node.getAttribute('__TENAOSHI_SOURCE_ATTR__').replaceAll('\\', '/');
          if (!sources.some((s) => source === s || source.endsWith('/' + s))) continue;
          const rect = node.getBoundingClientRect();
          if (
            !rect.width ||
            !rect.height ||
            rect.bottom <= 0 ||
            rect.right <= 0 ||
            rect.left >= innerWidth ||
            rect.top >= innerHeight ||
            getComputedStyle(node).visibility !== 'visible'
          )
            continue;
          if (++count > 50) continue;
          const animation = node.animate([frame, frame], 5000);
          tokenHighlights.add(animation);
          animation.onfinish = () => tokenHighlights.delete(animation);
        }
        postToEditor(
          {
            type: 'tenaoshi:highlight-token-result',
            requestId,
            highlight: { count, limited: nodes.length > 2000 || count > 50 },
          },
          e.origin,
        );
        return;
      }
      const color = kind === 'color';
      const probe = document.createElement('span').style;
      if (color) probe.color = value;
      const target = color ? probe.color : value;
      if (!target || (!color && !/^\d+(?:\.\d+)?px$/.test(value))) return;
      const properties = color
        ? ['color', 'backgroundColor', 'fill', 'stroke']
        : [
            'marginLeft',
            'marginRight',
            'marginTop',
            'marginBottom',
            'paddingLeft',
            'paddingRight',
            'paddingTop',
            'paddingBottom',
            'rowGap',
            'columnGap',
          ];
      const nodes = document.body.getElementsByTagName('*');
      let count = 0;
      for (let i = 0; i < Math.min(nodes.length, 500); i++) {
        const el = nodes[i];
        const rect = el.getBoundingClientRect();
        if (
          !rect.width ||
          !rect.height ||
          rect.bottom <= 0 ||
          rect.right <= 0 ||
          rect.left >= innerWidth ||
          rect.top >= innerHeight
        )
          continue;
        const style = getComputedStyle(el);
        if (style.visibility !== 'visible' || style.opacity === '0') continue;
        const match =
          properties.some((prop) => {
            if (style[prop] !== target) return false;
            if (prop === 'fill' || prop === 'stroke') return el instanceof SVGElement;
            if (prop === 'color')
              return (
                Array.from(el.childNodes).some(
                  (child) => child.nodeType === 3 && child.textContent.trim(),
                ) || el.matches('input,textarea,select')
              );
            return true;
          }) ||
          (color &&
            ['Top', 'Left', 'Bottom', 'Right'].some(
              (edge) =>
                style['border' + edge + 'Width'] !== '0px' &&
                style['border' + edge + 'Color'] === target,
            ));
        if (!match) continue;
        count++;
        if (count <= 50) {
          const outline = { outline: '3px solid #e02c87', outlineOffset: '-2px' };
          const animation = el.animate([outline, outline], 5000);
          tokenHighlights.add(animation);
          animation.onfinish = () => tokenHighlights.delete(animation);
        }
      }
      postToEditor(
        {
          type: 'tenaoshi:highlight-token-result',
          requestId,
          highlight: { count, limited: nodes.length > 500 || count > 50 },
        },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:impact-pages') {
      const paths = new Set();
      for (const link of Array.from(document.links).slice(0, 200)) {
        if (
          link.origin !== location.origin ||
          link.hasAttribute('download') ||
          link.search ||
          link.hash
        )
          continue;
        paths.add(link.pathname.replace(/^\/__tenaoshi_proxy__(?=\/|$)/, '') || '/');
        if (paths.size >= 30) break;
      }
      postToEditor(
        { type: 'tenaoshi:impact-pages-result', requestId: e.data.requestId, paths: [...paths] },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:measure-overflow') {
      if (document.readyState !== 'complete')
        await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));
      await document.fonts?.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const root = document.scrollingElement || document.documentElement;
      const failed =
        window.performance?.getEntriesByType?.('navigation')[0]?.responseStatus >= 400 ||
        !!document.querySelector('meta[name="tenaoshi-http-error"][content="1"]');
      postToEditor(
        {
          type: 'tenaoshi:overflow-result',
          requestId: e.data.requestId,
          href: location.href,
          width: window.innerWidth,
          failed,
          overflowPx: Math.max(0, root.scrollWidth - root.clientWidth),
        },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:compare-css') {
      const { patch, migration, jsx, after, path, suffix, measure, measureCascade } = e.data;
      let impact;
      if (measure && document.readyState !== 'complete') {
        postToEditor({ type: 'tenaoshi:css-pending' }, e.origin);
        return;
      }
      let ok = false;
      try {
        const route = location.pathname.replace(/^\/__tenaoshi_proxy__(?=\/|$)/, '') || '/';
        if (
          measure &&
          (window.performance?.getEntriesByType?.('navigation')[0]?.responseStatus >= 400 ||
            document.querySelector('meta[name="tenaoshi-http-error"][content="1"]'))
        )
          throw new Error();
        if (measure && (location.search + location.hash !== suffix || innerWidth !== e.data.width))
          throw new Error();
        let project;
        if (jsx) {
          if (route !== path || location.search + location.hash !== suffix) throw new Error();
          const roots = [];
          const digests = new Map();
          for (const node of document.querySelectorAll('[__TENAOSHI_SOURCE_ATTR__]')) {
            const stamp = node.getAttribute('__TENAOSHI_SOURCE_ATTR__').replaceAll('\\', '/');
            if (stamp === jsx.nextStamp) roots.push(node);
            else if (stamp.endsWith('/' + jsx.source)) {
              // A suffix only narrows the search. Require the complete canonical Vite stamp.
              if (!digests.has(stamp)) {
                // Preserve DOM order and bound in-flight hashing on unbounded preview content.
                // react-doctor-disable-next-line react-doctor/async-await-in-loop
                digests.set(stamp, await stampDigest(stamp));
              }
              if (digests.get(stamp) === jsx.viteStampDigest) roots.push(node);
            }
          }
          if (!roots.length) {
            postToEditor({ type: 'tenaoshi:css-pending' }, e.origin);
            return;
          }
          const root = roots[0];
          const matches = (node, item) =>
            node instanceof HTMLElement &&
            node.localName === item.tag &&
            node.getAttribute('class') === item.className;
          if (roots.length !== 1 || !matches(root, jsx)) throw new Error();
          const nodes = jsx.self ? [root] : Array.from(root.childNodes);
          if (nodes.length !== jsx.items.length) throw new Error();
          const ordered = jsx.items.map((item) => {
            const node = nodes[item.index];
            if (
              !matches(node, item) ||
              node.childNodes.length !== 1 ||
              node.firstChild.nodeType !== Node.TEXT_NODE ||
              node.textContent !== item.before
            )
              throw new Error();
            return node;
          });
          // Keep the original stamped nodes, including the annotation target.
          // Never parse proposed markup or install handlers or attributes.
          project = () => {
            ordered.forEach((node, i) => {
              node.firstChild.data = jsx.items[i].after;
            });
            if (!jsx.self) root.replaceChildren(...ordered);
          };
        }
        const matchingSheets = (file) =>
          Array.from(document.styleSheets).filter((sheet) => {
            const vite = sheet.ownerNode?.getAttribute('data-vite-dev-id');
            if (vite) return vite.replaceAll('\\', '/').endsWith('/' + file);
            if (!sheet.href) return false;
            const url = new URL(sheet.href);
            return (
              url.origin === location.origin &&
              decodeURIComponent(url.pathname)
                .replace(/^\/__tenaoshi_proxy__\//, '/')
                .slice(1) === file
            );
          });

        const edits = [];
        if (
          migration &&
          (path !== route ||
            location.search + location.hash !== suffix ||
            innerWidth !== e.data.width ||
            !migration.replacements.length)
        )
          throw new Error();
        if (migration?.definitions) {
          const sheets = matchingSheets(migration.definitions.file);
          if (!sheets.length) {
            postToEditor({ type: 'tenaoshi:css-pending' }, e.origin);
            return;
          }
          if (sheets.length !== 1 || sheets[0].disabled) throw new Error();
          for (const rule of migration.definitions.rules) {
            if (
              !/^(?::root, \[data-theme="light"\]|\[data-theme="dark"\]) \{(?:\n  --[\w-]+: (?:var\(--[\w-]+\)|#[\da-f]+|(?:rgb|oklch)\([\d.e+% /-]+\)|[\d.]+(?:px|rem|em|%|vh|vw|ch)?);)+\n\}$/.test(
                rule,
              )
            )
              throw new Error();
            edits.push(() => sheets[0].insertRule(rule, sheets[0].cssRules.length));
          }
        }
        if (!patch && !migration) ok = !!project;
        const patches = migration?.replacements ?? (patch ? [patch] : []);
        for (const patch of patches) {
          ok = false;
          if (
            migration &&
            (!/^var\(--[\w-]+, [#\w.% /()+,-]+\)$/.test(patch.after) ||
              /url\s*\(/i.test(patch.after))
          )
            throw new Error();
          const sheets = matchingSheets(patch.file);
          // The app shell can be ready before Vite executes its CSS imports.
          // Only absence is transient. A loaded but mismatched rule must fail.
          if (path === route && sheets.length === 0) {
            postToEditor({ type: 'tenaoshi:css-pending' }, e.origin);
            return;
          }
          if (path === route && sheets.length === 1 && !sheets[0].disabled) {
            // Normalize whitespace and escapes using the same CSS parser as the live sheet.
            const parsed = new CSSStyleSheet();
            parsed.insertRule(patch.selector + ' {}');
            const selector = parsed.cssRules[0].selectorText;
            const rules = Array.from(sheets[0].cssRules).filter(
              (rule) => selector && rule.selectorText === selector,
            );
            const prop = patch.property;
            const expected = document.createElement('div').style;
            expected.setProperty(prop, patch.before);
            const old = expected.getPropertyValue(prop);
            expected.removeProperty(prop);
            expected.setProperty(prop, patch.after);
            const value = expected.getPropertyValue(prop);
            const priority = patch.important ? 'important' : '';
            if (
              rules.length === 1 &&
              old &&
              value &&
              old !== value &&
              rules[0].style.getPropertyValue(prop).trim() === old.trim() &&
              rules[0].style.getPropertyPriority(prop) === priority
            ) {
              const finish =
                measure && after
                  ? measureImpact(patch, selector, measureCascade === true)
                  : undefined;
              if (after) {
                const apply = () => rules[0].style.setProperty(prop, value, priority);
                if (migration) edits.push(apply);
                else apply();
              }
              impact = finish?.();
              ok =
                !!migration ||
                rules[0].style.getPropertyValue(prop).trim() === (after ? value : old).trim();
            }
          }

          if (!ok) throw new Error();
        }
        if (migration && after) {
          ok = false;
          for (const edit of edits) edit();
          ok = true;
        }
        if (ok && after && project) project();
      } catch {
        // Inaccessible or transformed stylesheets cannot be compared reliably.
      }
      postToEditor({ type: 'tenaoshi:css-result', ok, impact }, e.origin);
      return;
    }
    if (e.data.type === 'tenaoshi:verify-document' || e.data.type === 'tenaoshi:probe-preview') {
      const probe = e.data.type === 'tenaoshi:probe-preview';
      const nextOverlay = document.querySelector('nextjs-portal')?.shadowRoot;
      if (startupError && hasAppContent()) startupError = false;
      const buildError =
        startupError ||
        !!document.querySelector(
          'vite-error-overlay, template[data-next-error-message], meta[name="tenaoshi-build-error"]',
        ) ||
        !!nextOverlay?.querySelector('[data-nextjs-dialog-overlay], [data-nextjs-dialog]');
      if (!readyStateSent && (!probe || !buildError)) return;
      postToEditor(
        {
          type: probe ? 'tenaoshi:preview-probed' : 'tenaoshi:verified-document',
          challenge: e.data.challenge,
          ...(probe && {
            ...annotationViewport(),
            title: document.title,
            buildError,
          }),
        },
        e.origin,
      );
      if (
        readyStateSent &&
        !buildError &&
        probe &&
        (e.data.refreshTree || e.data.currentDocument !== previewDocumentId)
      ) {
        sendDOMTree(e.data.currentDocument !== previewDocumentId);
        // A click can land after the app renders but before the editor verifies
        // this document. Bring that selection forward with the current tree.
        if (
          selected?.isConnected &&
          elementInstances.identify(selected) !== e.data.selectedInstance
        )
          sendMsg('tenaoshi:element-selected', selected, false, false, undefined, true);
      }
      return;
    }
    if (e.data.type === 'tenaoshi:layer-protection') {
      var nextHidden = new Set(
        e.data.hidden
          .map(function (id) {
            return elementInstances.find(id);
          })
          .filter(Boolean),
      );
      hiddenLayers.forEach(function (node) {
        if (!nextHidden.has(node)) revealLayer(node);
      });
      nextHidden.forEach(function (node) {
        if (hiddenLayers.has(node)) return;
        var addInert = !cssInert && !node.hasAttribute('inert');
        if (addInert) node.setAttribute('inert', '');
        node.setAttribute('data-tenaoshi-preview-hidden', addInert ? 'added-inert' : '');
      });
      hiddenLayers = nextHidden;
      blockedLayers = new Set(e.data.blocked);
      return;
    }
    if (e.data.type === 'tenaoshi:enable-editor-shortcuts') editorShortcuts = true;
    if (e.data.type === 'tenaoshi:restore-command-palette-focus') {
      const target = commandPaletteFocus;
      commandPaletteFocus = null;
      // Restore the control inside the iframe only if the editor restored the frame itself.
      if (document.hasFocus() && target?.isConnected && typeof target.focus === 'function')
        target.focus({ preventScroll: true });
      return;
    }
    if (e.data.type === 'tenaoshi:workbench-select-point') {
      if (!interactionMode && Number.isFinite(e.data.x) && Number.isFinite(e.data.y)) {
        var hit = resolveElementAtPoint(e.data.x, e.data.y);
        if (hit) selectPointerElement(hit, !!e.data.isShift);
      }
      return;
    }
    if (e.data.type === 'tenaoshi:refresh-inspector-selection') {
      var refreshed = elementInstances.find(e.data.instanceId);
      if (refreshed?.hasAttribute('__TENAOSHI_SELECTED_ATTR__'))
        sendMsg('tenaoshi:element-selected', refreshed, false, true);
      return;
    }
    if (e.data.type === 'tenaoshi:comparison-scroll') {
      scrollComparison(e.data, Date.now() + 10000);
      return;
    }
    if (e.data.type === 'tenaoshi:annotation-scroll') {
      if (Number.isFinite(e.data.x) && Number.isFinite(e.data.y)) {
        window.scrollTo(e.data.x - window.innerWidth / 2, e.data.y - window.innerHeight / 2);
      }
      return;
    }
    if (e.data.type === 'tenaoshi:annotation-point') {
      var target = e.data.instanceId && elementInstances.find(e.data.instanceId);
      var point = getAnnotationPoint(window, '__TENAOSHI_SOURCE_ATTR__', e.data.point, target);
      postToEditor(
        { type: 'tenaoshi:annotation-point-result', requestId: e.data.requestId, point },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:compare-elements') {
      // Sample every selected instance in one turn, without changing pseudo states.
      const ids = e.data.ids;
      if (!Array.isArray(ids) || ids.length < 2 || ids.length > 20) return;
      const names = ['color', 'background-color', 'font-size', 'row-gap', 'column-gap'];
      for (const prefix of ['margin', 'padding']) {
        for (const edge of ['top', 'right', 'bottom', 'left']) names.push(prefix + '-' + edge);
      }
      const traceNames = names.concat('all');
      for (const prefix of ['margin', 'padding']) {
        for (const edge of ['inline-start', 'inline-end', 'block-start', 'block-end'])
          traceNames.push(prefix + '-' + edge);
      }
      const samples = ids.map(function (id) {
        const element = comparisonElement(id);
        if (!element || !element.isConnected) return null;
        const computed = window.getComputedStyle(element);
        const values = {};
        for (const name of names) values[name] = computed.getPropertyValue(name);
        return {
          id,
          label: (
            directLayerText(element) ||
            element.getAttribute('aria-label') ||
            element.localName
          ).slice(0, 60),
          values,
          writingMode: computed.writingMode,
          direction: computed.direction,
          states: liveStates(element, true),
          trace: inspectDeclarations(element, traceNames, undefined, true),
        };
      });
      postToEditor(
        {
          type: 'tenaoshi:compare-elements-result',
          requestId: e.data.requestId,
          comparison: { width: window.innerWidth, samples },
        },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:measure-layers') {
      var nodes = e.data.ids.map(function (id) {
        return elementInstances.find(id);
      });
      var boxes = [];
      var visibleOnly = e.data.visibleOnly === true;
      var common = nodes[0] && nodes[0].parentElement;
      var supported = !!common;
      var clipBounds = [];
      for (var ancestor = common; ancestor; ancestor = ancestor.parentElement) {
        var parentStyle = window.getComputedStyle(ancestor);
        if (
          parentStyle.transform !== 'none' ||
          parentStyle.scale !== 'none' ||
          parentStyle.rotate !== 'none' ||
          Number(parentStyle.zoom || 1) !== 1
        )
          supported = false;
        if (visibleOnly && ancestor !== document.documentElement) {
          clipBounds.push({
            ancestor,
            clipX: parentStyle.overflowX !== 'visible',
            clipY: parentStyle.overflowY !== 'visible',
          });
        }
      }
      clipBounds.reverse();
      var visibleBounds = new Map();
      var visibleLeft = 0;
      var visibleTop = 0;
      var visibleRight = window.innerWidth;
      var visibleBottom = window.innerHeight;
      for (var clip of clipBounds) {
        var element = clip.ancestor;
        if (clip.clipX || clip.clipY) {
          var bounds = element.getBoundingClientRect();
          var left = bounds.left + element.clientLeft;
          var top = bounds.top + element.clientTop;
          if (clip.clipX) {
            visibleLeft = Math.max(visibleLeft, left);
            visibleRight = Math.min(visibleRight, left + element.clientWidth);
          }
          if (clip.clipY) {
            visibleTop = Math.max(visibleTop, top);
            visibleBottom = Math.min(visibleBottom, top + element.clientHeight);
          }
        }
        visibleBounds.set(element, [visibleLeft, visibleTop, visibleRight, visibleBottom]);
      }
      nodes.forEach(function (node, index) {
        if (!supported || !node || node.parentElement !== common || !(node instanceof HTMLElement))
          return;
        var css = window.getComputedStyle(node);
        if (
          css.visibility !== 'visible' ||
          css.display === 'inline' ||
          css.display === 'contents' ||
          Number(css.zoom || 1) !== 1
        )
          return;
        var rect = node.getBoundingClientRect();
        if (visibleOnly) {
          // An absolutely positioned element escapes overflow below its containing block.
          var clipParent = css.position === 'absolute' ? node.offsetParent : common;
          var [left, top, right, bottom] = visibleBounds.get(clipParent) ?? [
            0,
            0,
            window.innerWidth,
            window.innerHeight,
          ];
          if (
            rect.width <= 0 ||
            rect.height <= 0 ||
            Math.max(rect.left, left) >= Math.min(rect.right, right) ||
            Math.max(rect.top, top) >= Math.min(rect.bottom, bottom) ||
            node.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false
          )
            return;
        }
        boxes.push({
          id: e.data.ids[index],
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
          translate: css.translate,
        });
      });
      postToEditor(
        { type: 'tenaoshi:measure-layers-result', requestId: e.data.requestId, boxes },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:check-image') {
      postToEditor(
        {
          type: 'tenaoshi:check-image-result',
          requestId: e.data.requestId,
          plainImage: plainImage(elementInstances.find(e.data.instanceId)),
        },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:watch-rendered') {
      const { stamps, hash, digest, requestId } = e.data;
      const nodes = document.querySelectorAll('[__TENAOSHI_SOURCE_ATTR__]');
      let renderedInstances;
      if (
        Array.isArray(stamps) &&
        stamps.length === 2 &&
        stamps.every((stamp) => typeof stamp === 'string') &&
        /^[a-f0-9]{8}$/.test(hash) &&
        /^[a-f0-9]{64}$/.test(digest) &&
        nodes.length <= 10000
      ) {
        let confirmed = false;
        let uncertain = false;
        let count = 0;
        for (const node of nodes) {
          const source = node.getAttribute('__TENAOSHI_SOURCE_ATTR__').replaceAll('\\', '/');
          if (!stamps.some((stamp) => source === stamp || source === stamp + ':' + hash)) continue;
          if (node.getAttribute('__TENAOSHI_SOURCE_ATTR__-revision') !== digest) {
            uncertain = true;
            break;
          }
          confirmed = true;
          if (node.getClientRects().length && getComputedStyle(node).visibility === 'visible')
            count++;
        }
        if (confirmed && !uncertain) renderedInstances = count;
      }
      postToEditor(
        { type: 'tenaoshi:watch-rendered-result', requestId, renderedInstances },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:class-impact') {
      const name = e.data.name;
      if (typeof name !== 'string' || !/^[a-zA-Z_-][\w-]{0,255}$/.test(name)) return;
      const scope = e.data.component;
      let nodes;
      if (scope) {
        const matches = [];
        for (const sheet of document.styleSheets) {
          const id = sheet.ownerNode?.getAttribute('data-vite-dev-id');
          if (!id || !id.startsWith(scope.file + '?')) continue;
          try {
            for (const rule of sheet.cssRules) {
              if (!(rule instanceof CSSStyleRule)) continue;
              const found = componentSelector(scope.file, id, rule.selectorText);
              if (
                found?.index === scope.index &&
                found?.selector === '.' + name &&
                !sheet.disabled &&
                !sheet.media.mediaText
              )
                matches.push(rule.selectorText);
            }
          } catch {
            matches.push(null);
          }
        }
        if (matches.length !== 1 || !matches[0]) {
          postToEditor(
            { type: 'tenaoshi:class-impact-result', requestId: e.data.requestId },
            e.origin,
          );
          return;
        }
        nodes = document.querySelectorAll(matches[0]);
      } else nodes = document.getElementsByClassName(name);
      const examples = [];
      for (let i = 0; i < Math.min(5, nodes.length); i++) {
        const node = nodes[i];
        examples.push(node.localName + (node.id ? '#' + node.id.slice(0, 64) : ''));
      }
      postToEditor(
        {
          type: 'tenaoshi:class-impact-result',
          requestId: e.data.requestId,
          impact: {
            count: nodes.length,
            examples,
            path: location.pathname,
            width: window.innerWidth,
            active: !e.data.media || window.matchMedia(e.data.media).matches,
          },
        },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:inspector-rules') {
      var inspected = elementInstances.find(e.data.instanceId);
      // Keep using the browser's media parser for Boolean combinations and
      // device conditions while evaluating geometry at the draft's viewport.
      const viewport = e.data.viewport;
      const width =
        Number.isFinite(viewport?.width) && viewport.width > 0 ? viewport.width : innerWidth;
      const height =
        Number.isFinite(viewport?.height) && viewport.height > 0 ? viewport.height : innerHeight;
      const deltas = { width: innerWidth - width, height: innerHeight - height };
      function matchAtDraftViewport(query: string) {
        const shift = (value: string, dimension: 'width' | 'height') => {
          const delta = deltas[dimension];
          return delta ? `calc(${value} ${delta < 0 ? '-' : '+'} ${Math.abs(delta)}px)` : value;
        };
        const groups: number[] = [];
        let offset = 0;
        let adjusted = '';
        for (const { 0: paren, index } of query.matchAll(/[()]/g)) {
          if (paren === '(') {
            groups.push(index);
            continue;
          }
          const start = groups.pop();
          if (start === undefined || start < offset) continue;
          const feature = query.slice(start + 1, index);
          const orientation = /^\s*orientation\s*:\s*(portrait|landscape)\s*$/i.exec(feature);
          const legacy = /^\s*((?:(?:min|max)-)?(width|height))\s*:\s*(.+?)\s*$/i.exec(feature);
          const terms = feature.split(/([<>]=?|=)/).map((term) => term.trim());
          const name = terms.findIndex((term) => /^(width|height)$/i.test(term));
          let replacement: string;
          if (orientation) {
            const matches = width <= height === (orientation[1].toLowerCase() === 'portrait');
            replacement = matches ? 'width >= 0px' : 'width < 0px';
          } else if (legacy) {
            const dimension = legacy[2].toLowerCase() === 'width' ? 'width' : 'height';
            replacement = `${legacy[1]}: ${shift(legacy[3], dimension)}`;
          } else if (name !== -1 && (terms.length === 3 || terms.length === 5)) {
            const dimension = terms[name].toLowerCase() === 'width' ? 'width' : 'height';
            replacement = terms
              .map((term, i) => (i === name || i % 2 ? term : shift(term, dimension)))
              .join(' ');
          } else continue;
          adjusted += query.slice(offset, start) + '(' + replacement + ')';
          offset = index + 1;
        }
        return matchMedia(adjusted + query.slice(offset)).matches;
      }
      const mediaMatches = deltas.width || deltas.height ? matchAtDraftViewport : undefined;
      if (Array.isArray(e.data.measureNames)) {
        let measurement;
        let flowTrace;
        if (inspected) {
          const computed = window.getComputedStyle(inspected);
          const rect = inspected.getBoundingClientRect();
          const values = { 'rect-width': rect.width + 'px', 'rect-height': rect.height + 'px' };
          for (const name of e.data.measureNames.slice(0, 32))
            Object.assign(values, { [name]: computed.getPropertyValue(name) });
          measurement = {
            page: location.href,
            width: window.innerWidth,
            height: window.innerHeight,
            values,
            visual: e.data.measureVisual === true ? measureSelectionVisuals(inspected) : undefined,
          };
          if (e.data.traceFlow && mediaMatches) {
            const ancestors = [];
            let node: Element | null = inspected;
            while (node && ancestors.length < 32) {
              ancestors.push({
                trace: inspectDeclarations(
                  node,
                  ['writing-mode', 'direction', 'all'],
                  undefined,
                  true,
                  mediaMatches,
                ),
                direction: node instanceof HTMLElement ? node.dir : undefined,
              });
              node = node.parentElement;
            }
            flowTrace = { ancestors, complete: !node && inspected.getRootNode() === document };
          }
        }
        postToEditor(
          {
            type: 'tenaoshi:inspector-rules-result',
            requestId: e.data.requestId,
            measurement,
            flowTrace,
            owners: inspected && e.data.includeOwners ? tenaoshiOwners(inspected) : undefined,
          },
          e.origin,
        );
        return;
      }
      if (Array.isArray(e.data.traceNames)) {
        const names = e.data.traceNames.slice(0, 24);
        const trace = inspected
          ? inspectDeclarations(inspected, names, e.data.traceState, false, mediaMatches)
          : undefined;
        // The declaration ranking does not model animation or transition origins.
        // Include paused and filling effects, but ignore unrelated properties.
        let traceProperties;
        if (
          trace &&
          e.data.computeProperty &&
          inspected.getAnimations().some((animation) => {
            const effect = animation.effect;
            if (!effect || effect.pseudoElement || effect.getComputedTiming().progress == null)
              return false;
            traceProperties ??= new Set(names);
            return effect
              .getKeyframes()
              .some((frame) =>
                Object.keys(frame).some((key) =>
                  traceProperties.has(
                    key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()),
                  ),
                ),
              );
          })
        )
          trace.incomplete = true;
        postToEditor(
          {
            type: 'tenaoshi:inspector-rules-result',
            requestId: e.data.requestId,
            computed:
              inspected && e.data.computeProperty
                ? window.getComputedStyle(inspected).getPropertyValue(e.data.traceNames[0])
                : undefined,
            trace,
          },
          e.origin,
        );
        return;
      }
      var stylesheets = [];
      // Look one match ahead so exactly 60 matches remain editable.
      var rules = inspected ? inspectorRules(window, inspected, stylesheets, 61, mediaMatches) : [];
      var motion;
      if (inspected && e.data.motion) {
        // Design mode suppresses computed animation-name. Read authored rules
        // without toggling that mode or starting animations on the page.
        var keyframes = Object.create(null);
        var animations = [];
        var scannedSheets = new Set();
        function scanMotionSheet(sheet) {
          if (!sheet || sheet.ownerNode === style || scannedSheets.has(sheet)) return;
          scannedSheets.add(sheet);
          var list;
          try {
            list = sheet.cssRules;
          } catch (_e) {
            // An inaccessible import must not hide later rules in the importing sheet.
            return;
          }
          collectMotion(list, null, null);
        }
        function motionSelector(text, parent) {
          if (!parent) return text;
          // Resolve each list item independently. An ordinary scoped selector
          // starts below its root, while an explicit :scope or & can match it.
          var anchor = parent === ':scope' ? parent : ':is(' + parent + ')';
          var depth = 0;
          var start = 0;
          var explicit = false;
          var items = [];
          function finish(end) {
            // Selector boundaries use the same descendant rules as styles.
            // Keep identifier characters such as NBSP and escaped spaces.
            var item = text.slice(start, end);
            if (!explicit || /^[\t\n\f\r ]*[>+~]/.test(item)) item = anchor + ' ' + item;
            items.push(item);
            start = end + 1;
            explicit = false;
          }
          // Ignore commas and nesting markers in strings and escaped names.
          var tokens = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\.|[(),&]|:scope\b/g;
          var match;
          while ((match = tokens.exec(text))) {
            var token = match[0];
            if (token === '(') depth++;
            else if (token === ')') depth--;
            else if (!depth && token === ',') finish(match.index);
            else if (token === '&' || (token === ':scope' && parent === ':scope')) explicit = true;
          }
          finish(text.length);
          return items
            .join(', ')
            .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\.|&/g, function (token) {
              return token === '&' ? anchor : token;
            });
        }
        function implicitMotionRoot(sheet) {
          // Imported sheets share the embedding style or link's context.
          while (sheet && sheet.parentStyleSheet) sheet = sheet.parentStyleSheet;
          var owner = sheet && sheet.ownerNode;
          return (owner && owner.parentElement) || document.documentElement;
        }
        function beyondLimit(root, selector, target) {
          for (const limit of root.querySelectorAll(selector)) {
            if (limit.contains(target)) return true;
          }
          return false;
        }
        // Use the browser's :scope matching against each concrete root. The
        // root itself is eligible, but descendants beyond a scope limit aren't.
        function scopedMatch(node, selector, scope, target) {
          if (!scope) return node.matches(selector);
          // All enclosing limits apply to the final subject, even when an
          // intermediate scope root is above the limit.
          target = target || node;
          for (var root = node; root; root = root.parentElement) {
            if (scope.root && root !== scope.root) continue;
            if (!scopedMatch(root, scope.start, scope.outer, target)) continue;
            if (scope.end && beyondLimit(root, scope.end, target)) continue;
            if (root === node) {
              if (root.matches(selector)) return true;
            } else {
              for (const match of root.querySelectorAll(selector)) {
                if (match === node) return true;
              }
            }
          }
          return false;
        }
        function collectMotion(list, condition, parent, scope) {
          for (var entry of list) {
            if (entry.type === 3) {
              scanMotionSheet(entry.styleSheet);
              continue;
            }
            if (entry.type === 7) {
              keyframes[entry.name] = (keyframes[entry.name] || 0) + 1;
              continue;
            }
            if (typeof CSSScopeRule !== 'undefined' && entry instanceof CSSScopeRule) {
              var start = entry.start
                ? motionSelector(entry.start, parent || (scope && ':scope'))
                : '*';
              collectMotion(entry.cssRules, condition, null, {
                start: start,
                root: entry.start ? null : implicitMotionRoot(entry.parentStyleSheet),
                end: entry.end && motionSelector(entry.end, ':scope'),
                outer: scope,
              });
              continue;
            }
            var selector =
              entry.type === 1
                ? motionSelector(entry.selectorText, parent || (scope && ':scope'))
                : parent || (scope && entry.style && ':scope');
            // CSSNestedDeclarations inside a grouping rule inherit their enclosing selector.
            if (
              selector &&
              entry.style &&
              Array.from(entry.style).some(function (key) {
                return /^animation(-|$)/.test(key);
              })
            )
              animations.push({ selector: selector, condition: condition, scope: scope });
            if (entry.cssRules)
              collectMotion(
                entry.cssRules,
                entry.type === 4 ? entry.conditionText : condition,
                selector,
                scope,
              );
          }
        }
        for (var sheet of document.styleSheets) scanMotionSheet(sheet);
        motion = [];
        // Utilities target the selected JSX instance even without a plain CSS rule.
        var utilitySafe =
          !Array.from(inspected.style || []).some((key) => /^animation(-|$)/.test(key)) &&
          !inspected.getAnimations().some((animation) => !(animation instanceof CSSTransition)) &&
          !animations.some((entry) => {
            try {
              return scopedMatch(inspected, entry.selector, entry.scope);
            } catch {
              return true;
            }
          });
        for (var rule of rules) {
          if (
            rule.media !== null ||
            rule.generated ||
            !/^\.[a-zA-Z_][\w-]*$/.test(rule.selector) ||
            !/\.css$/i.test(rule.file) ||
            /\.module\.css$/i.test(rule.file)
          )
            continue;
          var matches = Array.from(document.querySelectorAll(rule.selector));
          var scripted = matches.some(function (node) {
            return node.getAnimations().some(function (animation) {
              return !(animation instanceof CSSAnimation) && !(animation instanceof CSSTransition);
            });
          });
          var inline = matches.some(function (node) {
            return Array.from(node.style || []).some(function (key) {
              return /^animation(-|$)/.test(key);
            });
          });
          var affected = animations.filter(function (entry) {
            try {
              return matches.some(function (node) {
                return scopedMatch(node, entry.selector, entry.scope);
              });
            } catch (_e) {
              return false;
            }
          });
          var authored =
            affected.length > 1 ||
            affected.some(function (entry) {
              return (
                entry.scope ||
                entry.selector !== rule.selector ||
                entry.condition !== '(prefers-reduced-motion: no-preference)'
              );
            });
          motion.push({
            selector: rule.selector,
            file: rule.file,
            count: matches.length,
            scripted: scripted,
            inline: inline,
            authored: authored,
            hasMotion: affected.length > 0,
          });
        }
      }
      postToEditor(
        {
          type: 'tenaoshi:inspector-rules-result',
          requestId: e.data.requestId,
          rules: rules.slice(0, 60),
          cascadeIncomplete: rules.length > 60,
          motion: motion,
          utilitySafe,
          keyframes: keyframes,
          stylesheets,
        },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:workbench-landings') {
      var moving = e.data.instanceId && elementInstances.find(e.data.instanceId);
      var candidates =
        moving && !interactionMode
          ? canvasLandings(
              window,
              moving,
              e.data.x,
              e.data.y,
              '__TENAOSHI_SOURCE_ATTR__',
              elementInstances.identify,
            )
          : [];
      var absolute =
        moving && !interactionMode && e.data.measureAbsolute
          ? canvasAbsoluteBasis(window, moving)
          : undefined;
      postToEditor(
        {
          type: 'tenaoshi:workbench-landings-result',
          requestId: e.data.requestId,
          candidates,
          absolute,
        },
        e.origin,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:workbench-drag-target') {
      workbenchDrag.setTarget(
        e.data.instanceId ? elementInstances.find(e.data.instanceId) : null,
        e.data.instanceId,
        e.data.scale,
      );
      return;
    }
    if (e.data.type === 'tenaoshi:workbench-drag-cancel') {
      workbenchDrag.cancel(e.data.pointerId);
      return;
    }
    if (e.data.type === 'tenaoshi:export-mask') {
      document.documentElement.toggleAttribute('data-tenaoshi-export', e.data.active === true);
      return;
    }
    if (e.data.type === 'tenaoshi:workbench-overlay') {
      document.documentElement.setAttribute(
        'data-tenaoshi-workbench-overlay',
        e.data.multiple ? 'multiple' : 'single',
      );
    }
    if (e.data.type === 'tenaoshi:query') {
      var answer = null;
      try {
        answer = runFrameQuery(e.data.query, e.data.payload);
      } catch (_) {}
      postToEditor({ type: 'tenaoshi:query-result', id: e.data.id, result: answer }, '*');
      return;
    }
    if (e.data.type === 'tenaoshi:checked-inline-text') {
      if (e.data.requestId === inlineRequest && e.data.documentId === previewDocumentId)
        pendingInline?.(e.data.allowed === true);
      return;
    }
    if (e.data.type === 'tenaoshi:set-inline-edit-epoch') {
      inlineEditEpoch = e.data.epoch;
      return;
    }
    if (e.data.type === 'tenaoshi:set-interaction-mode') {
      interactionMode = !!e.data.enabled;
      if (interactionMode) workbenchDrag.setTarget(null, '', 0);
      if (document.documentElement) {
        if (interactionMode) document.documentElement.removeAttribute('data-tenaoshi-design-mode');
        else document.documentElement.setAttribute('data-tenaoshi-design-mode', '');
      }
      if (interactionMode) {
        if (hovered) hovered.removeAttribute('__TENAOSHI_HOVER_ATTR__');
        hovered = null;
        var marked = document.querySelectorAll('[__TENAOSHI_SELECTED_ATTR__]');
        for (var m = 0; m < marked.length; m++)
          marked[m].removeAttribute('__TENAOSHI_SELECTED_ATTR__');
      } else if (selected && selected.isConnected !== false) {
        selected.setAttribute('__TENAOSHI_SELECTED_ATTR__', '');
        sendMsg('tenaoshi:element-selected', selected, false, true);
      }
      return;
    }
    if (e.data.type === 'tenaoshi:optimistic-text') {
      var textTarget = e.data.instanceId
        ? elementInstances.find(e.data.instanceId)
        : resolveElementById(e.data.source || e.data.id);
      if (textTarget && typeof e.data.value === 'string') {
        if (e.data.channel === 'staged')
          previewOverrides.previewText(textTarget, e.data.value, e.data.previousValue);
        else previewOverrides.writeText(textTarget, e.data.value);
      }
    }
    if (e.data.type === 'tenaoshi:clear-text-preview') previewOverrides.clearText(e.data.keep);
    if (e.data.type === 'tenaoshi:preview-style' || e.data.type === 'tenaoshi:clear-preview') {
      var previewSource = e.data.sourceId || e.data.id;
      var previewTarget = e.data.instanceId
        ? elementInstances.find(e.data.instanceId)
        : resolveElementById(previewSource);
      if (e.data.type === 'tenaoshi:preview-style') {
        if (previewTarget && e.data.styles)
          previewOverrides.applyStyle(previewTarget, e.data.styles, e.data.channel);
      } else if (previewTarget) {
        previewOverrides.clearStyle(previewTarget, e.data.channel, e.data.keep);
      } else if (!previewSource && !e.data.instanceId) {
        document.querySelectorAll('[style]').forEach(function (el) {
          previewOverrides.clearStyle(el, e.data.channel, e.data.keep);
        });
      }
      return;
    }

    function resolveElementById(targetId) {
      if (!targetId) return null;
      // A repeated JSX template has several DOM instances. Keep the clicked one.
      if (
        selected &&
        selected.isConnected &&
        selected.getAttribute('__TENAOSHI_SOURCE_ATTR__') === targetId
      )
        return selected;
      var pcst = '__tenaoshi_cst_';
      if (targetId.indexOf(pcst) === 0) {
        try {
          return document.querySelector(targetId.slice(pcst.length));
        } catch (_err) {}
      }
      // 1. Exact data-source match
      try {
        var exact = document.querySelector(
          '[__TENAOSHI_SOURCE_ATTR__="' + targetId.replace(/"/g, '\\"') + '"]',
        );
        if (exact) return exact;
      } catch (_err) {}
      // 2. Normalized path match (casing, backslashes vs forward slashes)
      var normTarget = targetId.replace(/\\/g, '/').toLowerCase();
      var allStamped = document.querySelectorAll('[__TENAOSHI_SOURCE_ATTR__]');
      for (var i = 0; i < allStamped.length; i++) {
        var s = (allStamped[i].getAttribute('__TENAOSHI_SOURCE_ATTR__') || '')
          .replace(/\\/g, '/')
          .toLowerCase();
        if (s === normTarget) return allStamped[i];
      }
      // Never resolve by line/column alone: unrelated files share coordinates.
      return null;
    }

    if (e.data.type === 'tenaoshi:select-compared') {
      const node = comparisonElement(e.data.instanceId);
      if (
        node &&
        node.hasAttribute('__TENAOSHI_SELECTED_ATTR__') &&
        !blockedLayers.has(e.data.instanceId)
      ) {
        node.scrollIntoView({ behavior: 'instant', block: 'nearest' });
        selectPointerElement(node, false);
      }
      return;
    }
    if (e.data.type === 'tenaoshi:select-element-by-id') {
      var el = e.data.instanceId
        ? elementInstances.find(e.data.instanceId)
        : resolveElementById(e.data.id);
      var isShift = e.data.isShift;
      if (el && !pendingIsland(el)) {
        if (!isShift) {
          var old = document.querySelectorAll('[__TENAOSHI_SELECTED_ATTR__]');
          for (var i = 0; i < old.length; i++) {
            old[i].removeAttribute('__TENAOSHI_SELECTED_ATTR__');
          }
        }
        if (isShift && el.hasAttribute('__TENAOSHI_SELECTED_ATTR__')) {
          deselectElement(el);
        } else {
          selected = el;
          el.setAttribute('__TENAOSHI_SELECTED_ATTR__', '');
          if (e.data.scrollIntoView) el.scrollIntoView({ behavior: 'instant', block: 'nearest' });
          sendMsg('tenaoshi:element-selected', el, isShift);
        }
      }
    }
    if (e.data.type === 'tenaoshi:hover-element-by-id') {
      var el = e.data.instanceId
        ? elementInstances.find(e.data.instanceId)
        : resolveElementById(e.data.id);
      if (el) {
        if (hovered && hovered !== el) {
          hovered.removeAttribute('__TENAOSHI_HOVER_ATTR__');
        }
        hovered = el;
        hoveredFromLayer = true;
        el.setAttribute('__TENAOSHI_HOVER_ATTR__', '');
        sendMsg('tenaoshi:element-hovered', el, false);
      }
    }
    if (e.data.type === 'tenaoshi:hover-element-exit') {
      // Leaving a layer row can be delivered after the canvas has reported a new hover.
      if (!hoveredFromLayer) return;
      hoveredFromLayer = false;
      if (hovered) {
        hovered.removeAttribute('__TENAOSHI_HOVER_ATTR__');
        hovered = null;
      }
      postToEditor({ type: 'tenaoshi:element-hover-exit' }, '*');
    }
    if (e.data.type === 'tenaoshi:clear-selection') {
      var old = document.querySelectorAll('[__TENAOSHI_SELECTED_ATTR__]');
      for (var i = 0; i < old.length; i++) {
        old[i].removeAttribute('__TENAOSHI_SELECTED_ATTR__');
      }
      selected = null;
    }
  });
  document.addEventListener(
    'dragstart',
    function (e) {
      if (interactionMode) return;
      // Prevent native dragging of buttons, links, images, etc. inside the iframe
      e.preventDefault();
    },
    true,
  );

  document.addEventListener(
    'pointerleave',
    function () {
      if (interactionMode) return;
      if (hovered) {
        hovered.removeAttribute('__TENAOSHI_HOVER_ATTR__');
        hovered = null;
        postToEditor({ type: 'tenaoshi:element-hover-exit' }, '*');
      }
    },
    true,
  );

  // The page scrolls on the compositor, ahead of any message to the editor, so chrome drawn by the
  // editor trails the content. While the page scrolls it outlines the selection itself and the editor
  // hides its chrome; the chrome returns at the settled position.
  var scrollIdle = null;
  window.addEventListener(
    'scroll',
    function () {
      if (interactionMode) return;
      if (scrollIdle === null) {
        document.documentElement.setAttribute('data-tenaoshi-scrolling', '');
        postToEditor({ type: 'tenaoshi:preview-scrolling', active: true }, '*');
      } else {
        clearTimeout(scrollIdle);
      }
      scrollIdle = setTimeout(function () {
        scrollIdle = null;
        document.documentElement.removeAttribute('data-tenaoshi-scrolling');
        if (selected) sendMsg('tenaoshi:element-selected', selected, false, true);
        postToEditor({ type: 'tenaoshi:preview-scrolling', active: false }, '*');
      }, 120);
      if (hovered) sendMsg('tenaoshi:element-hovered', hovered);
    },
    true,
  );

  // Sync selection/hover outline on window resize events
  window.addEventListener('resize', function () {
    if (selected) {
      // Refresh responsive layout eligibility without changing the primary selection.
      var marked = document.querySelectorAll('[__TENAOSHI_SELECTED_ATTR__]');
      var displays;
      if (marked.length > 1) {
        displays = {};
        for (var i = 0; i < marked.length; i++) {
          displays[elementInstances.identify(marked[i])] = window.getComputedStyle(
            marked[i],
          ).display;
        }
      }
      sendMsg('tenaoshi:element-selected', selected, false, true, displays);
    }
    if (hovered) {
      sendMsg('tenaoshi:element-hovered', hovered);
    }
  });

  // Real-time selection outline alignment loop
  var lastSentRect = null;
  var lastSentStates = null;
  // A pseudo-class change can publish the starting value of a transition.
  // Invalidate once for the next frame, even when several properties finish.
  function invalidateTransitionStyles(event) {
    if (
      watchingStates &&
      selected &&
      event.target instanceof Element &&
      event.target.contains(selected)
    )
      lastSentStates = null;
  }
  document.addEventListener('transitionend', invalidateTransitionStyles, true);
  document.addEventListener('transitioncancel', invalidateTransitionStyles, true);
  function updateSelectionLoop() {
    if (selected && selected.isConnected !== false && scrollIdle === null) {
      // Preview mode hides the outline, but open details still follow live states.
      var r = interactionMode ? null : selected.getBoundingClientRect();
      var states = liveStates(selected);
      if (
        (watchingStates && lastSentStates !== states) ||
        (r &&
          (!lastSentRect ||
            lastSentRect.left !== r.left ||
            lastSentRect.top !== r.top ||
            lastSentRect.width !== r.width ||
            lastSentRect.height !== r.height))
      ) {
        sendMsg('tenaoshi:element-selected', selected, false, true);
      }
      lastSentRect = r;
      lastSentStates = states;
    } else {
      lastSentRect = null;
      lastSentStates = null;
    }
    requestAnimationFrame(updateSelectionLoop);
  }
  requestAnimationFrame(updateSelectionLoop);

  // Ignore our highlight bookkeeping and coalesce application updates once per
  // animation frame. Telemetry must never feed back into another DOM refresh.
  if (typeof MutationObserver !== 'undefined') {
    var mutationFrame = null;
    var treeDirty = false;
    var stylesDirty = false;
    function isStyleNode(node) {
      return node.nodeType === 1 && node.localName === 'style';
    }
    // Stamped elements were added or removed, or stamps moved: the source was re-rendered. A class change may be the
    // editor's preview, and a <style> swap is Tailwind's CSS update; neither means the stamps are current.
    var stampsDirty = false;
    function stamped(node) {
      return (
        node.nodeType === 1 &&
        (node.hasAttribute('__TENAOSHI_SOURCE_ATTR__') ||
          !!node.querySelector('[__TENAOSHI_SOURCE_ATTR__]'))
      );
    }
    function rendersSource(record) {
      if (record.type === 'attributes') return record.attributeName === '__TENAOSHI_SOURCE_ATTR__';
      return (
        record.type === 'childList' &&
        (Array.prototype.some.call(record.addedNodes || [], stamped) ||
          Array.prototype.some.call(record.removedNodes || [], stamped))
      );
    }
    var observer = new MutationObserver(function (records) {
      var relevant = false;
      records.forEach(function (record) {
        if (
          record.type === 'attributes' &&
          (record.attributeName === '__TENAOSHI_HOVER_ATTR__' ||
            record.attributeName === '__TENAOSHI_SELECTED_ATTR__' ||
            record.attributeName === 'data-tenaoshi-design-mode' ||
            record.attributeName === 'data-tenaoshi-scrolling')
        )
          return;
        var target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        if (
          target &&
          ((target.id || '').indexOf('__tenaoshi_') === 0 ||
            (target.closest && target.closest('[data-tenaoshi-bridge]')))
        )
          return;
        relevant = true;
        if (
          record.type !== 'attributes' ||
          record.attributeName === '__TENAOSHI_SOURCE_ATTR__' ||
          record.attributeName === 'class' ||
          record.attributeName === 'ssr' ||
          record.attributeName === 'data-gl-name'
        )
          treeDirty = true;
        // Vite can replace CSS after the write acknowledgement, without remounting JSX.
        if (
          (target && isStyleNode(target)) ||
          Array.prototype.some.call(record.addedNodes || [], isStyleNode) ||
          Array.prototype.some.call(record.removedNodes || [], isStyleNode)
        ) {
          stylesDirty = true;
          treeDirty = true;
        }
        if (rendersSource(record)) stampsDirty = true;
      });
      if (!relevant || mutationFrame !== null) return;
      mutationFrame = requestAnimationFrame(function () {
        mutationFrame = null;
        if (window.__tenaoshi_inline_editing__) return;
        sendReadyState();
        // The tree goes first: it tells the editor the page re-rendered, so the stamps that follow are current.
        if (treeDirty) {
          treeDirty = false;
          if (stampsDirty && pendingComparison) {
            const { request, expires } = pendingComparison;
            pendingComparison = null;
            if (Date.now() < expires) scrollComparison(request, expires);
          }
          sendDOMTree(stampsDirty, stylesDirty);
          stylesDirty = false;
          stampsDirty = false;
        }
        window.__tenaoshi_update_selection_node__();
        if (selected && !interactionMode)
          sendMsg('tenaoshi:element-selected', selected, false, true);
        if (hovered && !interactionMode) sendMsg('tenaoshi:element-hovered', hovered);
      });
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
  }

  // Start polling to send ready state as soon as elements exist
  readyInterval = setInterval(sendReadyState, 200);
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    sendReadyState();
  } else {
    window.addEventListener('DOMContentLoaded', sendReadyState);
  }
}
