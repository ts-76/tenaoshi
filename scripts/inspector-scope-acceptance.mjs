import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles } = await build({
  absWorkingDir: root,
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'inspectorScopeTest',
  jsx: 'automatic',
  loader: { '.css': 'empty' },
  alias: { '@tenaoshi/core': './packages/core/src/browser.ts' },
  stdin: {
    resolveDir: root,
    contents: `
      import { createElement, startTransition, Suspense } from 'react';
      import { flushSync } from 'react-dom';
      import { createRoot } from 'react-dom/client';
      import { useInspectorSource } from './packages/overlay/src/react-editor/inspector-source.tsx';

      export async function run() {
        const selection = { instanceId: 'item', source: 'App.tsx:1:1', sharedInstances: 1 };
        const editor = {
          inlineValues: () => ({}),
          async writeDestinationStyles(_selection, _context, _styles, isCurrent) {
            await new Promise((resolve) => { resumeSave = resolve; });
            outcomes.push(isCurrent());
          },
        };
        const outcomes = [];
        const suspended = new Promise(() => {});
        let attemptedRender;
        let resumeSave;
        function Inspector({ width, pending }) {
          const { styleAccess } = useInspectorSource(editor, selection, false, false, true, {
            ready: true, preferred: 'auto', width, destinations: [],
          });
          if (pending) {
            attemptedRender();
            throw suspended;
          }
          return createElement('button', {
            onClick: () => { saving = styleAccess.writeMany({ width: '20px' }); },
          }, String(width));
        }
        const container = document.createElement('div');
        document.body.append(container);
        const root = createRoot(container);
        const render = (width, pending = false) => root.render(
          createElement(Suspense, { fallback: 'Loading' }, createElement(Inspector, { width, pending })),
        );
        let saving;
        const startSave = () => container.querySelector('button').click();
        const finishSave = async () => { resumeSave(); await saving; };
        flushSync(() => render(100));

        startSave();
        const attempted = new Promise((resolve) => { attemptedRender = resolve; });
        startTransition(() => render(200, true));
        await attempted;
        const visibleWidth = container.textContent;
        await finishSave();

        startSave();
        flushSync(() => render(200));
        await finishSave();

        startSave();
        await finishSave();

        startSave();
        root.unmount();
        await finishSave();
        return { visibleWidth, outcomes };
      }
    `,
  },
});

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: outputFiles[0].text });
  const { visibleWidth, outcomes } = await page.evaluate(() =>
    Promise.race([
      globalThis.inspectorScopeTest.run(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Inspector scope test timed out')), 10000),
      ),
    ]),
  );
  assert.equal(visibleWidth, '100');
  assert.deepEqual(
    outcomes,
    [true, false, true, false],
    'Only the committed editing scope may authorize an in-flight write',
  );
  console.log(
    'Inspector write guard passed suspended render, scope change, save, and unmount checks.',
  );
} finally {
  await browser.close();
}
