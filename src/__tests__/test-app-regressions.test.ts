// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
// Regressions found by driving the editor in the five tenaoshi-test-apps.
import vm from 'node:vm';
import * as os from 'node:os';
import { describe, expect, test } from 'vite-plus/test';
import { buildBridgeScript } from '../../packages/vite-plugin/src/index.js';
import { buildTenaoshiBridgeInlineScript } from '../../packages/server/src/ws-server.js';
import { transformTemplateBatch } from '../../packages/server/src/template-mutations.js';
import { transformJSXBatch } from '../../packages/ast-writer/src/index.js';
import { DEFAULT_CONFIG, loadTailwindTheme } from '../../packages/core/src/index.js';

describe('served scripts', () => {
  const bridges: [string, () => string][] = [
    [
      'vite bridge',
      () => buildBridgeScript('data-source', 'data-tenaoshi-hover', 'data-tenaoshi-selected', 5),
    ],
    [
      'server bridge',
      () =>
        buildTenaoshiBridgeInlineScript(DEFAULT_CONFIG)
          .replace(/^<script[^>]*>/, '')
          .replace(/<\/script>$/, ''),
    ],
  ];

  /** Runs a bridge against one stamped element; returns the posted messages and registered listeners. */
  function runBridge(code: string, text: string) {
    const messages: any[] = [],
      listeners: Record<string, Function[]> = {},
      observers: Function[] = [],
      frames: Function[] = [];
    const on = (type: string, fn: Function) => {
      (listeners[type] ||= []).push(fn);
    };
    const attributes = new Map([['data-source', 'src/App.tsx:10:5']]);
    class HTMLElement {}
    const el: any = Object.assign(new HTMLElement(), {
      nodeType: 1,
      tagName: 'DIV',
      className: 'box',
      childNodes: [{ nodeType: 3, textContent: text }],
      children: [],
      parentNode: null,
      getAttribute: (name: string) => attributes.get(name) ?? null,
      hasAttribute: (name: string) => attributes.has(name),
      setAttribute: (name: string, value: string) => attributes.set(name, value),
      removeAttribute: (name: string) => attributes.delete(name),
      closest: (selector: string) =>
        selector === 'astro-island[ssr]' || /contenteditable|data-tenaoshi-bridge/.test(selector)
          ? null
          : el,
      getBoundingClientRect: () => ({
        left: 10,
        top: 10,
        right: 110,
        bottom: 50,
        width: 100,
        height: 40,
      }),
    });
    const window: any = {
      __tenaoshi_initialized__: false,
      get top() {
        return {};
      },
      parent: { postMessage: (data: any) => messages.push(data) },
      addEventListener: on,
      removeEventListener: () => {},
      getComputedStyle: () => ({}),
      getSelection: () => null,
    };
    const stamped = [el];
    const document: any = {
      head: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '', appendChild: () => {} }),
      addEventListener: on,
      removeEventListener: () => {},
      readyState: 'complete',
      documentElement: {
        setAttribute: () => {},
        removeAttribute: () => {},
        hasAttribute: () => false,
      },
      body: { children: [el], firstElementChild: el },
      querySelector: () => null,
      querySelectorAll: (selector: string) => (selector === '[data-source]' ? stamped : []),
      elementFromPoint: () => el,
      createRange: () => ({ selectNodeContents() {} }),
    };
    const requestAnimationFrame = (fn: Function) => frames.push(fn);
    const MutationObserver = class {
      constructor(fn: Function) {
        observers.push(fn);
      }
      observe() {}
      disconnect() {}
    };
    // Runs at once and returns null, so a throttle that clears its timer inside the callback sees it cleared.
    const context = vm.createContext({
      window,
      document,
      HTMLElement,
      setTimeout: (fn: any) => {
        fn();
        return null;
      },
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      requestAnimationFrame,
      cancelAnimationFrame: () => {},
      MutationObserver,
      Math,
      String,
      console,
    });
    Object.assign(window, {
      window,
      document,
      requestAnimationFrame,
      cancelAnimationFrame: () => {},
      MutationObserver,
    });
    vm.runInContext(code, context);
    const flush = () => frames.splice(0).forEach((fn) => fn(0));
    const click = () =>
      (listeners.pointerdown || listeners.mousedown || []).forEach((listener) =>
        listener({
          target: el,
          isPrimary: true,
          shiftKey: false,
          ctrlKey: false,
          metaKey: false,
          button: 0,
          clientX: 20,
          clientY: 20,
          pointerId: 1,
          preventDefault() {},
          stopPropagation() {},
        }),
      );
    return { messages, listeners, el, observers, flush, click, stamped, document };
  }

  test.each(bridges)('the %s waits for Island hydration before selection', (_name, script) => {
    const { messages, el, flush, click } = runBridge(script(), 'Box');
    const closest = el.closest;
    const selected = () => messages.some((m) => m.type === 'tenaoshi:overlay' && !m.isHover);
    el.closest = (selector: string) =>
      selector === 'astro-island[ssr]' ? { tagName: 'ASTRO-ISLAND' } : closest(selector);
    click();
    flush();
    expect(selected()).toBe(false);
    el.closest = closest;
    click();
    flush();
    expect(selected()).toBe(true);
  });

  test.each(bridges)(
    'the %s does not select a div when a sibling button stamp becomes shared',
    (_name, script) => {
      for (const keepSibling of [true, false]) {
        const { messages, observers, el, flush, click, stamped } = runBridge(script(), 'Box');
        const node = (tagName: string, line: number) => ({
          ...el,
          tagName,
          isConnected: true,
          getAttribute: (key: string) =>
            key === 'data-source' ? 'src/App.tsx:' + line + ':5' : null,
        });
        el.tagName = 'BUTTON';
        stamped.push(node('BUTTON', 11), node('DIV', 12));
        click();
        flush();
        const id = messages.find((m) => m.type === 'tenaoshi:overlay' && !m.isHover).instanceId;
        messages.length = 0;
        el.isConnected = false;
        // Preserve the total count while two rows now share the sibling's JSX.
        stamped[0] = node('DIV', 10);
        if (!keepSibling) stamped[1] = node('BUTTON', 11);
        stamped[2] = node('BUTTON', 11);
        observers.forEach((fn) => fn([{ type: 'childList', target: stamped[0] }]));
        flush();
        expect(messages.some((m) => m.type === 'tenaoshi:overlay' && !m.isHover)).toBe(false);
        expect(messages).toContainEqual(
          expect.objectContaining({ type: 'tenaoshi:clear-selection', ambiguousInstanceId: id }),
        );
      }
    },
  );

  test.each(bridges)(
    'the %s rejects a different tag at the old stamp when the selected tag remounts elsewhere',
    (_name, script) => {
      for (const scenario of [
        'swap',
        'swap with unrelated mount',
        'retag',
        'retag with sibling remount',
      ]) {
        const { messages, observers, el, flush, click, stamped } = runBridge(script(), 'Box');
        const node = (tagName: string, stamp: string) => ({
          ...el,
          tagName,
          isConnected: true,
          getAttribute: (key: string) => (key === 'data-source' ? stamp : null),
        });
        el.tagName = 'BUTTON';
        const sibling = node(
          scenario === 'retag with sibling remount' ? 'BUTTON' : 'DIV',
          'src/App.tsx:11:5',
        );
        stamped.push(sibling);
        click();
        flush();
        const id = messages.find((m) => m.type === 'tenaoshi:overlay' && !m.isHover).instanceId;
        messages.length = 0;
        el.isConnected = false;
        stamped[0] = node('DIV', 'src/App.tsx:10:5');
        if (scenario !== 'retag') stamped[1] = node('BUTTON', 'src/App.tsx:11:5');
        if (scenario === 'swap with unrelated mount' || scenario === 'retag')
          stamped.push(node('BUTTON', 'src/Other.tsx:12:5'));
        observers.forEach((fn) => fn([{ type: 'childList', target: stamped[0] }]));
        flush();
        const refresh = messages.find((m) => m.type === 'tenaoshi:overlay' && !m.isHover);
        if (scenario.startsWith('retag')) {
          expect(messages.some((m) => m.type === 'tenaoshi:clear-selection')).toBe(false);
          expect(refresh?.source).toBe('src/App.tsx:10:5');
        } else {
          expect(refresh).toBeUndefined();
          expect(messages).toContainEqual(
            expect.objectContaining({ type: 'tenaoshi:clear-selection', ambiguousInstanceId: id }),
          );
        }
      }
    },
  );

  test.each(bridges)(
    'the %s keeps a unique remount when another file gains or loses a layer',
    (_name, script) => {
      for (const added of [true, false]) {
        const { messages, observers, el, flush, click, stamped } = runBridge(script(), 'Box');
        const other = {
          ...el,
          isConnected: true,
          getAttribute: (key: string) => (key === 'data-source' ? 'src/Other.tsx:10:5' : null),
        };
        if (!added) stamped.unshift(other);
        click();
        flush();
        messages.length = 0;
        el.isConnected = false;
        stamped.splice(0, stamped.length, { ...el, isConnected: true });
        if (added) stamped.unshift(other);
        observers.forEach((fn) => fn([{ type: 'childList', target: stamped[0] }]));
        flush();
        expect(messages.find((m) => m.type === 'tenaoshi:overlay' && !m.isHover)?.source).toBe(
          el.getAttribute('data-source'),
        );
        expect(messages.some((m) => m.type === 'tenaoshi:clear-selection')).toBe(false);
      }
    },
  );

  test.each(bridges)(
    'the %s clears an ambiguous selection when a new row takes the selected stamp',
    (_name, script) => {
      const { messages, observers, el, flush, click, stamped } = runBridge(script(), 'Box');
      const node = (line: number) => ({
        ...el,
        isConnected: true,
        getAttribute: (key: string) =>
          key === 'data-source' ? 'src/App.tsx:' + line + ':5' : null,
      });
      click();
      flush();
      const id = messages.find((m) => m.type === 'tenaoshi:overlay' && !m.isHover).instanceId;
      messages.length = 0;
      el.isConnected = false;
      stamped.splice(0, 1, node(10), node(11));
      observers.forEach((fn) => fn([{ type: 'childList', target: stamped[0] }]));
      flush();
      expect(messages).toContainEqual(
        expect.objectContaining({ type: 'tenaoshi:clear-selection', ambiguousInstanceId: id }),
      );
      expect(messages.some((m) => m.type === 'tenaoshi:overlay' && !m.isHover)).toBe(false);
    },
  );

  test.each(bridges)(
    'the %s clears an ambiguous selection when adjacent rows shift on save',
    (_name, script) => {
      const { messages, observers, el, flush, click, stamped } = runBridge(script(), 'Box');
      const node = (line: number) => ({
        ...el,
        isConnected: true,
        getAttribute: (key: string) =>
          key === 'data-source' ? 'src/App.tsx:' + line + ':5' : null,
      });
      stamped.unshift(node(9));
      click();
      flush();
      const id = messages.find((m) => m.type === 'tenaoshi:overlay' && !m.isHover).instanceId;
      messages.length = 0;
      el.isConnected = false;
      stamped.splice(0, 2, node(10), node(11));
      observers.forEach((fn) => fn([{ type: 'childList', target: stamped[0] }]));
      flush();
      expect(messages).toContainEqual(
        expect.objectContaining({ type: 'tenaoshi:clear-selection', ambiguousInstanceId: id }),
      );
      expect(messages.some((m) => m.type === 'tenaoshi:overlay' && !m.isHover)).toBe(false);
    },
  );

  test.each(bridges)(
    'the %s distinguishes a pure reorder from a conflicting change to the old slot',
    (_name, script) => {
      for (const changed of [false, true]) {
        const { messages, observers, el, flush, click, stamped } = runBridge(script(), 'Box');
        const source = el.getAttribute('data-source');
        const node = (stamp: string) => ({
          ...el,
          isConnected: true,
          getAttribute: (key: string) => (key === 'data-source' ? stamp : null),
        });
        stamped.push(node('src/App.tsx:11:5'));
        click();
        flush();
        messages.length = 0;
        el.isConnected = false;
        stamped.splice(0, 2, node(changed ? 'src/App.tsx:12:5' : 'src/App.tsx:11:5'), node(source));
        observers.forEach((fn) => fn([{ type: 'childList', target: stamped[0] }]));
        flush();
        const overlays = messages.filter((m) => m.type === 'tenaoshi:overlay' && !m.isHover);
        if (changed) {
          expect(overlays).toHaveLength(0);
          expect(messages.some((m) => m.type === 'tenaoshi:clear-selection')).toBe(true);
        } else expect(overlays.at(-1)?.source).toBe(source);
      }
    },
  );

  test.each(bridges)(
    'the %s never adopts a surviving sibling that inherited the selected stamp',
    (_name, script) => {
      const { messages, observers, el, flush, click, stamped } = runBridge(script(), 'Box');
      const source = el.getAttribute('data-source');
      const node = (stamp: string) => ({
        ...el,
        isConnected: true,
        getAttribute: (name: string) => (name === 'data-source' ? stamp : null),
      });
      const first = node('src/App.tsx:11:5');
      const second = node('src/App.tsx:12:5');
      stamped.push(first, second);
      click();
      flush();
      messages.length = 0;
      el.isConnected = false;
      second.getAttribute = node(source).getAttribute;
      stamped.splice(0, 3, first, second, node('src/App.tsx:13:5'));
      observers.forEach((fn) => fn([{ type: 'childList', target: first }]));
      flush();
      expect(messages.some((m) => m.type === 'tenaoshi:clear-selection')).toBe(true);
      expect(messages.some((m) => m.type === 'tenaoshi:overlay' && !m.isHover)).toBe(false);
    },
  );

  test.each(bridges)(
    'the %s keeps a mounted selection when a repeated row remounts',
    (_name, script) => {
      const { messages, observers, el, flush, click, stamped, document } = runBridge(
        script(),
        'Box',
      );
      const stable = {
        ...el,
        isConnected: true,
        getAttribute: (name: string) => (name === 'data-source' ? 'src/App.tsx:12:5' : null),
      };
      stamped.push({ ...el, isConnected: true }, stable);
      click();
      flush();
      const removedId = messages.find(
        (m) => m.type === 'tenaoshi:overlay' && !m.isHover,
      ).instanceId;
      messages.length = 0;
      document.querySelector = (selector: string) =>
        selector === '[data-tenaoshi-selected]' ? stable : null;
      el.isConnected = false;
      stamped[0] = { ...el, isConnected: true };
      observers.forEach((fn) => fn([{ type: 'childList', target: stable }]));
      flush();
      expect(messages).toContainEqual(
        expect.objectContaining({ type: 'tenaoshi:element-deselected', instanceId: removedId }),
      );
      expect(messages.some((m) => m.type === 'tenaoshi:clear-selection')).toBe(false);
      expect(
        messages.filter((m) => m.type === 'tenaoshi:overlay' && !m.isHover).at(-1)?.source,
      ).toBe('src/App.tsx:12:5');
    },
  );

  test.each(bridges)(
    'the %s ignores a surviving sibling in the old slot even if its stamp changed',
    (_name, script) => {
      const { messages, observers, el, flush, click, stamped } = runBridge(script(), 'Box');
      const source = el.getAttribute('data-source');
      let stamp = 'src/App.tsx:12:5';
      const sibling = {
        ...el,
        isConnected: true,
        getAttribute: (name: string) => (name === 'data-source' ? stamp : null),
      };
      stamped.push(sibling);
      click();
      flush();
      messages.length = 0;
      el.isConnected = false;
      stamp = 'src/App.tsx:13:5';
      stamped.splice(0, 2, sibling, { ...el, isConnected: true });
      observers.forEach((fn) => fn([{ type: 'childList', target: sibling }]));
      flush();
      expect(
        messages.filter((m) => m.type === 'tenaoshi:overlay' && !m.isHover).at(-1)?.source,
      ).toBe(source);
    },
  );

  test.each(bridges)(
    'the %s follows a unique stamp across a slot change and clears a removed repeated row',
    (_name, script) => {
      for (const repeated of [false, true]) {
        const { messages, observers, el, flush, click, stamped } = runBridge(script(), 'Box');
        const source = el.getAttribute('data-source');
        const other = {
          ...el,
          isConnected: true,
          getAttribute: (name: string) =>
            name === 'data-source' && !repeated ? 'src/App.tsx:12:5' : el.getAttribute(name),
        };
        stamped.push(other);
        click();
        flush();
        messages.length = 0;
        el.isConnected = false;
        stamped.shift();
        if (!repeated) stamped.push({ ...el, isConnected: true });
        observers.forEach((fn) => fn([{ type: 'childList', target: other }]));
        flush();
        const selected = messages.filter((m) => m.type === 'tenaoshi:overlay' && !m.isHover);
        if (repeated) {
          expect(messages.some((m) => m.type === 'tenaoshi:clear-selection')).toBe(true);
          expect(selected).toHaveLength(0);
        } else {
          expect(selected.at(-1)?.source).toBe(source);
        }
      }
    },
  );

  test.each(bridges)(
    'the %s keeps the selection when a remount after a save moves its stamp',
    (_name, script) => {
      const { messages, observers, el, flush, click, stamped } = runBridge(script(), 'Box');
      click();
      flush();
      messages.length = 0;
      // Svelte remounts the component: the node is replaced, and the save moved its stamp two columns on.
      const attributes = new Map([['data-source', 'src/App.tsx:10:7']]);
      const remounted = {
        ...el,
        isConnected: true,
        getAttribute: (name: string) => attributes.get(name) ?? null,
        hasAttribute: (name: string) => attributes.has(name),
        setAttribute: (name: string, value: string) => attributes.set(name, value),
        removeAttribute: (name: string) => attributes.delete(name),
      };
      el.isConnected = false;
      stamped.splice(0, 1, remounted);
      observers.forEach((fn) => fn([{ type: 'childList', target: remounted }]));
      flush();
      expect(messages.some((m) => m.type === 'tenaoshi:clear-selection')).toBe(false);
      expect(
        messages.filter((m) => m.type === 'tenaoshi:overlay' && !m.isHover).map((m) => m.source),
      ).toContain('src/App.tsx:10:7');
    },
  );

  test.each(bridges)(
    'the %s reports a re-render before it re-reports the selection',
    (_name, script) => {
      const { messages, observers, el, flush, click } = runBridge(script(), 'Box');
      click();
      flush();
      messages.length = 0;
      observers.forEach((fn) =>
        fn([{ type: 'attributes', attributeName: 'data-source', target: el }]),
      );
      flush();
      const kinds = messages.map((m) =>
        m.type === 'tenaoshi:overlay' && !m.isHover ? 'selection' : m.type,
      );
      expect(kinds).toContain('tenaoshi:dom-tree');
      expect(kinds).toContain('selection');
      expect(kinds.indexOf('tenaoshi:dom-tree')).toBeLessThan(kinds.indexOf('selection'));
      expect(messages.find((m) => m.type === 'tenaoshi:dom-tree').rendered).toBe(true);
    },
  );

  test.each(bridges)(
    'the %s does not report a class-only change as a re-render of the source',
    (_name, script) => {
      const { messages, observers, el, flush, click } = runBridge(script(), 'Box');
      click();
      flush();
      messages.length = 0;
      // The editor's optimistic preview changes classes, and Tailwind's CSS update swaps a <style>, before the save reaches the page.
      const style = { nodeType: 1, hasAttribute: () => false, querySelector: () => null };
      observers.forEach((fn) =>
        fn([
          { type: 'attributes', attributeName: 'class', target: el },
          { type: 'childList', target: el, addedNodes: [style], removedNodes: [] },
        ]),
      );
      flush();
      expect(messages.filter((m) => m.type === 'tenaoshi:dom-tree').every((m) => !m.rendered)).toBe(
        true,
      );
      messages.length = 0;
      // A remount adds stamped elements: that is a re-render.
      const section = {
        nodeType: 1,
        hasAttribute: () => false,
        querySelector: (selector: string) => (selector === '[data-source]' ? el : null),
      };
      observers.forEach((fn) =>
        fn([{ type: 'childList', target: el, addedNodes: [section], removedNodes: [] }]),
      );
      flush();
      expect(messages.filter((m) => m.type === 'tenaoshi:dom-tree').some((m) => m.rendered)).toBe(
        true,
      );
      messages.length = 0;
      // React deletes the first of several boxes by reusing the nodes in place and removing the last one:
      // no stamp changes and nothing is added, but a stamped element is removed.
      observers.forEach((fn) =>
        fn([{ type: 'childList', target: el, addedNodes: [], removedNodes: [section] }]),
      );
      flush();
      expect(messages.filter((m) => m.type === 'tenaoshi:dom-tree').some((m) => m.rendered)).toBe(
        true,
      );
    },
  );

  test.each(bridges)(
    'the %s keeps the space between edited text and the page text next to it',
    (_name, script) => {
      const edit = (text: string, typed: string, next: string) => {
        const { messages, listeners, el } = runBridge(script(), text);
        const handlers: Record<string, Function> = {};
        Object.assign(el, {
          textContent: text,
          style: {},
          focus() {},
          blur() {
            handlers.blur?.();
          },
          addEventListener: (type: string, fn: Function) => {
            handlers[type] = fn;
          },
          removeEventListener() {},
          nextSibling: { nodeType: 3, nodeValue: next },
        });
        for (const listener of listeners.dblclick || [])
          listener({
            target: el,
            clientX: 20,
            clientY: 20,
            preventDefault() {},
            stopPropagation() {},
          });
        el.textContent = typed;
        handlers.blur?.();
        const edit = messages.find((m) => m.type === 'tenaoshi:inline-text-edit');
        expect(edit).toMatchObject({ previousValue: text, instanceId: expect.any(String) });
        return edit.value;
      };
      expect(edit('Hello ', 'Welcome', 'world')).toBe('Welcome ');
      expect(edit('Hello ', 'Welcome', ' world')).toBe('Welcome');
      expect(edit('Hello', 'Welcome', 'world')).toBe('Welcome');
    },
  );

  test.each(bridges)('the %s keeps the letter s in layer text', (_name, script) => {
    const { messages } = runBridge(script(), 'Responsive  box');
    expect(messages.find((m) => m.type === 'tenaoshi:dom-tree').tree[0].text).toBe(
      'Responsive box',
    );
  });

  test.each(bridges)(
    'the %s marks its repeated selection reports as refreshes',
    (_name, script) => {
      const { messages, listeners, el } = runBridge(script(), 'Box');
      const pointerdown = {
        target: el,
        isPrimary: true,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        button: 0,
        clientX: 20,
        clientY: 20,
        pointerId: 1,
        preventDefault() {},
        stopPropagation() {},
      };
      for (const listener of listeners.pointerdown || listeners.mousedown || [])
        listener(pointerdown);
      const clicked = messages.filter((m) => m.type === 'tenaoshi:overlay' && !m.isHover);
      expect(clicked.length).toBeGreaterThan(0);
      expect(clicked.every((m) => !m.refresh)).toBe(true);
      messages.length = 0;
      for (const listener of listeners.scroll || []) listener({});
      const refreshed = messages.filter((m) => m.type === 'tenaoshi:overlay' && !m.isHover);
      expect(refreshed.length).toBeGreaterThan(0);
      expect(refreshed.every((m) => m.refresh === true)).toBe(true);
    },
  );
});

describe('text edits', () => {
  const theme = loadTailwindTheme(os.tmpdir());
  const jsx = (code: string, value: string) =>
    transformJSXBatch(
      code,
      [{ line: 1, column: code.indexOf('<p') + 1, change: { type: 'text', value } }],
      { theme },
    ).code;
  const template = (file: string, code: string, line: number, column: number, value: string) =>
    transformTemplateBatch(file, code, [{ line, column, change: { type: 'text', value } }], theme)
      .code;

  test('a space typed at the end of the text does not stick to the next value', () => {
    expect(jsx('const A = () => <p>Typed </p>;', 'Typed h')).toBe(
      'const A = () => <p>Typed h</p>;',
    );
    expect(template('A.vue', '<template>\n  <p>Typed </p>\n</template>\n', 2, 3, 'Typed h')).toBe(
      '<template>\n  <p>Typed h</p>\n</template>\n',
    );
    expect(template('A.svelte', '<p>Typed </p>\n', 1, 1, 'Typed h')).toBe('<p>Typed h</p>\n');
    expect(template('A.astro', '<p>Typed </p>\n', 1, 1, 'Typed h')).toBe('<p>Typed h</p>\n');
    expect(template('index.html', '<p> Typed</p>\n', 1, 1, 'Typed')).toBe('<p>Typed</p>\n');
  });

  test('a space between the text and a sibling element is kept', () => {
    expect(jsx('const A = () => <p>Hello <b>x</b></p>;', 'Welcome')).toBe(
      'const A = () => <p>Welcome <b>x</b></p>;',
    );
    expect(
      template('A.vue', '<template>\n  <p>Hello <b>x</b></p>\n</template>\n', 2, 3, 'Welcome'),
    ).toBe('<template>\n  <p>Welcome <b>x</b></p>\n</template>\n');
    expect(template('A.svelte', '<p><b>x</b> Hello</p>\n', 1, 1, 'Welcome')).toBe(
      '<p><b>x</b> Welcome</p>\n',
    );
  });

  test('line breaks around the text are kept as formatting', () => {
    expect(jsx('const A = () => <p>\n  Hello\n</p>;', 'Bye')).toBe(
      'const A = () => <p>\n  Bye\n</p>;',
    );
    expect(
      template('A.vue', '<template>\n  <p>\n    Hello\n  </p>\n</template>\n', 2, 3, 'Bye'),
    ).toBe('<template>\n  <p>\n    Bye\n  </p>\n</template>\n');
    expect(template('A.svelte', '<p>\n  Hello\n</p>\n', 1, 1, 'Bye')).toBe('<p>\n  Bye\n</p>\n');
    expect(template('index.html', '<p>\n  Hello\n</p>\n', 1, 1, 'Bye')).toBe('<p>\n  Bye\n</p>\n');
  });
});
