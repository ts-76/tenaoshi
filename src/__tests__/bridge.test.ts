// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { describe, expect, test } from 'vite-plus/test';
import vm from 'vm';
import { buildBridgeScript } from '../../packages/vite-plugin/src/index.js';
import { buildTenaoshiBridgeInlineScript } from '../../packages/server/src/ws-server.js';
import { DEFAULT_CONFIG } from '../../packages/core/src/index.js';
import { isPreviewAutoLayoutWrapper } from '../../packages/core/src/window-messages.js';

describe('Bridge Script Syntax & Integrity', () => {
  test('buildBridgeScript should compile without syntax error in V8', () => {
    const scriptCode = buildBridgeScript(
      'data-source',
      'data-tenaoshi-hover',
      'data-tenaoshi-selected',
      5,
    );
    expect(() => new vm.Script(scriptCode)).not.toThrow();
  });

  test('the serialized bridge cannot be mistaken for document insertion points', () => {
    const script = buildTenaoshiBridgeInlineScript(DEFAULT_CONFIG);
    expect(script).not.toMatch(/<\/?(?:html|head|body)\b/i);
  });

  test('buildTenaoshiBridgeInlineScript should compile without syntax error in V8', () => {
    const raw = buildTenaoshiBridgeInlineScript(DEFAULT_CONFIG);
    const cleaned = raw.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    expect(() => new vm.Script(cleaned)).not.toThrow();
  });

  test('the proxy injects the same bridge the Vite plugin puts in the page', () => {
    const { sourceAttribute, hoverAttribute, selectedAttribute, snapThresholdPx } = DEFAULT_CONFIG;
    expect(buildTenaoshiBridgeInlineScript(DEFAULT_CONFIG)).toBe(
      `<script data-tenaoshi-bridge="1">${buildBridgeScript(
        sourceAttribute,
        hoverAttribute,
        selectedAttribute,
        snapThresholdPx,
      )}</script>`,
    );
  });

  test('buildBridgeScript should execute serializeDOMNode and sendDOMTree without runtime ReferenceError', async () => {
    const scriptCode = buildBridgeScript(
      'data-source',
      'data-tenaoshi-hover',
      'data-tenaoshi-selected',
      5,
    );
    const messages: any[] = [];
    const listeners = new Map<string, (event: unknown) => unknown>();
    const editorUrl = 'https://editor.example/';
    const boardUrl = 'https://preview.example/pricing';
    const source = 'src/App.tsx:1:1';
    const declarations = new Map([['width', '30px']]);
    const target = {
      style: {
        getPropertyValue: (key: string) => declarations.get(key) ?? '',
        getPropertyPriority: () => '',
        setProperty: (key: string, value: string) => declarations.set(key, value),
      },
      tagName: 'SPAN',
      children: [],
      childNodes: [],
      textContent: 'Original',
      isConnected: true,
      getAttribute: (name: string) => (name === 'data-source' ? source : null),
    };
    const targets = [target];
    let mediaMatches = false;
    const sandbox = {
      window: {
        __tenaoshi_initialized__: false,
        get top() {
          return {};
        },
        parent: {
          postMessage: (data: any) => messages.push(data),
        },
        location: { href: boardUrl, ancestorOrigins: [editorUrl] },
        matchMedia: () => ({ matches: mediaMatches }),
        addEventListener: (name: string, listener: (event: unknown) => unknown) => {
          listeners.set(name, listener);
        },
        removeEventListener: () => {},
        getComputedStyle: () => ({}),
      },
      document: {
        head: { appendChild: () => {} },
        createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
        addEventListener: () => {},
        readyState: 'complete',
        body: {
          firstElementChild: {
            getAttribute: () => 'src/App.tsx:1:1',
          },
          children: [
            {
              nodeType: 1,
              tagName: 'SPAN',
              className: 'badge text-sm',
              childNodes: [{ nodeType: 3, textContent: 'New' }],
              children: [],
              getAttribute: (attr: string) => (attr === 'data-source' ? 'src/App.tsx:1:1' : null),
              hasAttribute: (attr: string) => attr === 'data-source',
              getBoundingClientRect: () => ({
                left: 20,
                top: 20,
                right: 80,
                bottom: 40,
                width: 60,
                height: 20,
              }),
            },
          ],
        },
        querySelectorAll: (selector: string) =>
          selector === '[data-source]' || selector === '[style]' ? targets : [],
        querySelector: () => null,
      },
      setTimeout: (fn: any) => fn(),
      clearTimeout: () => {},
      setInterval: (fn: any) => {
        fn();
        return 123;
      },
      clearInterval: () => {},
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      Math,
      String,
      URL,
      console,
    };
    (sandbox.window as any).window = sandbox.window;
    (sandbox.window as any).document = sandbox.document;
    (sandbox.window as any).requestAnimationFrame = sandbox.requestAnimationFrame;
    (sandbox.window as any).cancelAnimationFrame = sandbox.cancelAnimationFrame;

    const script = new vm.Script(scriptCode);
    const context = vm.createContext(sandbox);
    expect(() => script.runInContext(context)).not.toThrow();
    expect(messages.some((m) => m.type === 'tenaoshi:dom-tree')).toBe(true);
    const domTreeMsg = messages.find((m) => m.type === 'tenaoshi:dom-tree');
    expect(domTreeMsg.tree[0].className).toBe('badge text-sm');

    const deliver = (url: string, operation: object, origin = new URL(editorUrl).origin) =>
      listeners.get('message')?.({
        source: sandbox.window.parent,
        origin,
        data: { type: 'tenaoshi:comparison-preview', url, operation },
      });
    const text = { type: 'tenaoshi:optimistic-text', source, value: 'Preview' };
    await deliver('https://preview.example/other', text);
    await deliver(boardUrl, text, 'https://untrusted.example');
    targets.push({ ...target });
    await deliver(boardUrl, text);
    expect(target.textContent).toBe('Original');
    targets.pop();
    await deliver(boardUrl, { ...text, instanceId: 'editing-frame', previousValue: 'Wrong' });
    expect(target.textContent).toBe('Preview');
    await deliver(boardUrl, { type: 'tenaoshi:clear-text-preview' });
    expect(target.textContent).toBe('Original');
    const style = {
      type: 'tenaoshi:preview-style',
      sourceId: source,
      channel: 'canvas',
      media: '(min-width: 768px)',
      styles: { width: '50px' },
    };
    await deliver(boardUrl, style);
    expect(declarations.get('width')).toBe('30px');
    mediaMatches = true;
    await deliver(boardUrl, style);
    expect(declarations.get('width')).toBe('50px');
    await deliver(boardUrl, { type: 'tenaoshi:clear-preview', channel: 'canvas' });
    expect(declarations.get('width')).toBe('30px');
  });
});

test('recognizes a marked stylesheet-backed auto layout wrapper and legacy inline wrappers', () => {
  const isWrapper = (
    attributes: Record<string, string>,
    style: Partial<CSSStyleDeclaration> = {},
  ) =>
    isPreviewAutoLayoutWrapper(
      {
        localName: 'div',
        style,
        getAttributeNames: () => Object.keys(attributes),
        getAttribute: (name: string) => attributes[name] ?? null,
      } as unknown as HTMLElement,
      'data-source',
      'data-tenaoshi-hover',
      'data-tenaoshi-selected',
    );
  const stamped = { 'data-source': 'App.tsx:1:1', 'data-source-revision': 'a'.repeat(64) };
  expect(isWrapper({ 'data-gl-auto-layout': '', class: 'layout' })).toBe(true);
  expect(isWrapper({ ...stamped, 'data-gl-auto-layout': '', class: 'layout' })).toBe(true);
  expect(isWrapper({ ...stamped, 'data-gl-auto-layout': '', id: 'authored' })).toBe(false);
  expect(isWrapper(stamped, { display: 'flex', flexDirection: 'row' })).toBe(true);
  expect(
    isWrapper(
      { style: 'display:flex;flex-direction:column' },
      { display: 'flex', flexDirection: 'column' },
    ),
  ).toBe(true);
  expect(
    isWrapper(
      { class: 'regular', style: 'display:flex' },
      { display: 'flex', flexDirection: 'column' },
    ),
  ).toBe(false);
});
