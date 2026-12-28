import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { TenaoshiServer } from '../dist/index.js';
import { tenaoshiSourceStamping } from '../dist/vite-plugin.js';
import { pollPreview } from './acceptance-poll.mjs';
import { chooseMenuItem } from './acceptance-menus.mjs';

const root = await mkdtemp(fileURLToPath(new URL('../.component-fixture-', import.meta.url)));
const source = `import React from 'react'
import {createRoot} from 'react-dom/client'
const LocalBadge = () => <span>Local badge</span>
function App(){return <main><section>Receiver</section></main>}
createRoot(document.querySelector('#app')).render(<App/>)
`;
const widget = `import React from 'react'
export const StatusCard = () => <article>Status card</article>
export const NeedsTitle = ({title}: {title:string}) => <h2>{title}</h2>
`;
const read = (file = 'App.tsx') => readFile(join(root, file), 'utf8');
const write = (file, text) => writeFile(join(root, file), text);
let vite, editor, browser;
try {
  await write(
    'index.html',
    '<!doctype html><div id="app"></div><script type="module" src="/App.tsx"></script>',
  );
  await write('App.tsx', source);
  await write('Widgets.tsx', widget);
  await write('package.json', '{"type":"module"}');
  vite = await createServer({
    root,
    configFile: false,
    plugins: [tenaoshiSourceStamping({ editor: false })],
    server: {
      host: '127.0.0.1',
      port: 0,
      // Keep the insertion review open while testing the saved definition's digest.
      watch: { ignored: '**/Widgets.tsx' },
    },
  });
  await vite.listen();
  editor = new TenaoshiServer(0, vite.httpServer.address().port, undefined, root);
  await editor.start();
  browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(9000);
  await page.goto('http://127.0.0.1:' + editor.server.address().port);
  const frame = page.frameLocator('iframe[title="App preview"]');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog', { name: 'JSX tools' });
  const apply = dialog.getByRole('button', { name: 'Apply changes' });
  const preview = async (name, file, query) => {
    await page.locator('.layer-select').filter({ hasText: 'Receiver' }).last().click();
    await chooseMenuItem(page, 'JSX tools');
    await button('Insert component').click();
    await dialog.getByRole('searchbox').fill(query);
    if (file === 'Widgets.tsx') {
      assert.equal(await button('Preview NeedsTitle from Widgets.tsx').isDisabled(), true);
      assert.equal(await button('Preview LocalBadge from App.tsx').count(), 0);
    }
    await button('Preview ' + name + ' from ' + file).click();
    await dialog.locator('pre').waitFor();
    assert.match(await dialog.innerText(), /App.tsx:4:\d+ · <section>/);
    assert.equal(await read(), source);
  };
  try {
    await preview('StatusCard', 'Widgets.tsx', 'widgets.tsx');
    assert.match(await dialog.innerText(), /import \{ StatusCard \}/);
    await dialog.getByRole('button', { name: 'Close' }).click();
    assert.equal(await read(), source);
    for (const [name, file, label, query] of [
      ['LocalBadge', 'App.tsx', 'Local badge', 'localbadge'],
      ['StatusCard', 'Widgets.tsx', 'Status card', 'Widgets.tsx'],
    ]) {
      await preview(name, file, query);
      await apply.click();
      await dialog.waitFor({ state: 'hidden' });
      const inserted = frame.locator('section').getByText(label, { exact: true });
      await inserted.waitFor();
      const prefix = file === 'App.tsx' ? '' : 'import { StatusCard } from "./Widgets";\n';
      assert.equal(
        await read(),
        prefix + source.replace('</section>', '<' + name + ' /></section>'),
      );
      assert.equal(await read('Widgets.tsx'), widget);
      await page.reload();
      await inserted.waitFor();
      await button('Undo').click();
      assert.equal(
        await pollPreview(
          () => read(),
          (v) => v === source,
        ),
        source,
      );
      await frame.locator('section').getByText('Receiver', { exact: true }).waitFor();
      assert.equal(await read('Widgets.tsx'), widget);
    }
    await preview('StatusCard', 'Widgets.tsx', 'widgets.tsx');
    await write('Widgets.tsx', widget + '// external edit\n');
    await apply.click();
    await dialog.getByRole('alert').waitFor();
    assert.equal(await read(), source);
    assert.equal(await read('Widgets.tsx'), widget + '// external edit\n');
    console.log(
      'PASS component search, preview, cancel, local and imported calls, reload, Undo and stale definition',
    );
  } catch (error) {
    console.error(await dialog.allInnerTexts(), await read());
    throw error;
  }
} finally {
  await browser?.close();
  await editor?.stop();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
}
