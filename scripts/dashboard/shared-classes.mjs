import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { expect } from 'playwright/test';

export function classFixture({ src }) {
  const write = (name, text) => writeFileSync(join(src, name), text);
  write(
    'App.jsx',
    `import Home from './Home';
import Login from './Login';
import './review.css';
export default function App(){return location.pathname==='/login'?<Login/>:<Home/>}`,
  );
  write('Home.jsx', `export default function Home(){return <h1 class="text-xl">Home</h1>}`);
  write(
    'Login.jsx',
    `export default function Login(){return <h1 class="text-xl home-h1">Login</h1>}`,
  );
  write('review.css', 'body { width: 500px; }\n');
}

export async function checkClasses({ src }, page, url, editor) {
  const read = () =>
    ['Home.jsx', 'Login.jsx', 'review.css'].map((f) => readFileSync(join(src, f), 'utf8'));
  const before = read();
  const login = await page.context().browser().newPage();
  try {
    await login.goto(new URL('/login', url).href);
    const second = login.locator('h1');
    await expect(second).toHaveText('Login');
    await expect(second).toHaveCSS('width', '500px');
    const frame = page.frameLocator('iframe[title="App preview"]');
    const first = frame.locator('h1');
    const button = (name) => page.getByRole('button', { name, exact: true });
    await page.goto(editor);
    await frame.locator('html[data-tenaoshi-design-mode]').waitFor({ state: 'attached' });
    await page.getByLabel('Writeback mode').selectOption('staged');
    for (const shared of [false, true]) {
      await first.click();
      const destination = page.getByRole('combobox', { name: 'Edit styles in', exact: true });
      await destination.click();
      await page
        .getByRole('option', {
          name: (shared ? 'Shared .text-xl' : 'New class') + ' in review.css',
          exact: true,
        })
        .click();
      const width = page.getByRole('textbox', { name: 'Width', exact: true });
      await width.fill('215');
      await width.press('Enter');
      await button('Review changes').click();
      const dialog = page.getByRole('dialog', { name: 'Source changes' });
      await expect(dialog.locator('pre')).toHaveCount(shared ? 1 : 2);
      const name = shared ? 'text-xl' : 'home-h1-2';
      await expect(dialog.getByLabel('Diff for src/review.css', { exact: true })).toContainText(
        '.' + name + ' {',
      );
      if (!shared)
        await expect(dialog.getByLabel('Diff for src/Home.jsx', { exact: true })).toContainText(
          'text-xl ' + name,
        );
      const impact = dialog.locator('.shared-impact');
      await impact.locator('summary').click();
      await expect(impact).toContainText('Other routes');
      if (shared) await expect(impact).toContainText('2 literal JSX uses');
      assert.deepEqual(read(), before);
      await button('Apply changes').click();
      await expect(button('Review changes')).toHaveCount(0);
      await expect(first).toHaveCSS('width', '215px');
      await expect(second).toHaveCSS('width', shared ? '215px' : '500px');
      assert.equal(read()[1], before[1]);
      assert.equal(read()[0], shared ? before[0] : before[0].replace('text-xl', 'text-xl ' + name));
      await button('Undo').click();
      await expect(first).toHaveCSS('width', '500px');
      await expect(second).toHaveCSS('width', '500px');
      assert.deepEqual(read(), before);
    }
    console.log('solid PASS: dedicated and explicitly shared rules across Home and Login, Undo');
  } finally {
    await login.close();
  }
}
