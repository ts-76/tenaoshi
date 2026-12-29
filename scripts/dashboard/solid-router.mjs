import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function solidRouterFixture(app, split) {
  mkdirSync(join(app, 'src/routes'), { recursive: true });
  const write = (file, code) => writeFileSync(join(app, file), code);
  write(
    'index.html',
    '<!doctype html><html><head></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>\n',
  );
  write(
    'vite.config.mjs',
    `import { tanstackRouter } from '@tanstack/router-plugin/vite';
import solid from 'vite-plugin-solid';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default {
  plugins: [
    tenaoshiSourceStamping(),
    tanstackRouter({ target: 'solid', autoCodeSplitting: ${split} }),
    solid(),
  ],
};
`,
  );
  write(
    'src/main.tsx',
    `import { createRouter, RouterProvider } from '@tanstack/solid-router';
import { render } from 'solid-js/web';
import { routeTree } from './routeTree.gen';

const router = createRouter({ routeTree });
render(() => <RouterProvider router={router} />, document.getElementById('root')!);
`,
  );
  write(
    'src/routes/__root.tsx',
    `import { createRootRoute, Outlet } from '@tanstack/solid-router';

export const Route = createRootRoute({ component: () => <Outlet /> });
`,
  );
  for (const [file, path, title, to, link] of [
    ['index', '/', 'Home', '/login', 'Login'],
    ['login', '/login', 'Login', '/', 'Home'],
  ]) {
    const name = title.toLowerCase();
    write('src/' + name + '.css', `.${name}-title { width: 180px; }\n`);
    write(
      'src/routes/' + file + '.tsx',
      `import { createFileRoute, Link } from '@tanstack/solid-router';
import '../${name}.css';

export const Route = createFileRoute('${path}')({ component: ${title} });

function ${title}() {
  return (
    <main>
      <h1 class="${name}-title">${title}</h1>
      <Link to="${to}">${link}</Link>
    </main>
  );
}
`,
    );
  }
}
