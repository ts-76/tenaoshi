import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { repo } from './fixtures.mjs';

// Use the dashboard's installed framework types and the checkout's TypeScript.
// Keep the generated files isolated from the subsequent browser and build checks.
export function checkSetupTypes({ app, name }) {
  const kit = name === 'sveltekit';
  const variants = kit ? ['new', 'js', 'ts'] : ['ts'];
  for (const variant of variants) {
    const cwd = mkdtempSync(join(app, '.setup-types-'));
    const write = (path, code) => {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), code);
    };
    try {
      write(
        'package.json',
        JSON.stringify({
          private: true,
          type: 'module',
          dependencies: { [kit ? '@sveltejs/kit' : 'next']: '*', tenaoshi: '*' },
        }),
      );
      const file = kit ? 'src/hooks.server.' + (variant === 'ts' ? 'ts' : 'js') : 'next.config.ts';
      if (kit) {
        write(
          'vite.config.ts',
          "import {sveltekit} from '@sveltejs/kit/vite';export default {plugins:[sveltekit()]}",
        );
        write('svelte.config.js', 'export default {}');
        write(
          'src/app.html',
          '<html><head>%sveltekit.head%</head><body>%sveltekit.body%</body></html>',
        );
        write(
          'src/routes/+layout.svelte',
          '<script lang="ts">let { children } = $props();</script>{@render children()}',
        );
        if (variant !== 'new') {
          const declaration =
            variant === 'ts'
              ? "export const handle: import('@sveltejs/kit').Handle"
              : "/** @type {import('@sveltejs/kit').Handle} */\nexport const handle";
          write(file, declaration + ' = ({event,resolve}) => resolve(event);\n');
        }
      } else {
        write(
          'app/layout.jsx',
          'export default function Layout({children}){return <html><body>{children}</body></html>}',
        );
        write(file, 'export default { reactStrictMode: true };');
      }
      const setup = (...args) =>
        execFileSync(process.execPath, [join(repo, 'dist/cli.js'), 'setup', ...args], {
          cwd,
          encoding: 'utf8',
        });
      const hash = setup().match(/--apply ([a-f0-9]{64})/)?.[1];
      assert.ok(hash);
      setup('--apply', hash);
      execFileSync(
        process.execPath,
        [
          join(repo, 'node_modules/typescript/bin/tsc'),
          '--ignoreConfig',
          '--strict',
          '--checkJs',
          '--allowJs',
          '--noEmit',
          '--skipLibCheck',
          '--module',
          'preserve',
          '--typeRoots',
          join(repo, 'node_modules/@types'),
          '--types',
          'node',
          ...(kit ? [join(app, 'node_modules/@sveltejs/kit/types/index.d.ts')] : []),
          file,
        ],
        { cwd, stdio: 'inherit', timeout: 30000 },
      );
      console.log(name, 'PASS: strict generated types', variant);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
}
