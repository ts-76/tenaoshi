import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtures = fileURLToPath(new URL('.', import.meta.url));
export const repo = fileURLToPath(new URL('../../', import.meta.url));

// Copy each shared component into the app so that stamps and all writes stay local.
export const setups = {
  react: { ui: 'react', extension: 'jsx' },
  vue: { ui: 'vue', extension: 'vue' },
  svelte: { ui: 'svelte', extension: 'svelte' },
  astro: { extension: 'astro' },
  'astro-vue': { island: 'vue' },
  'astro-svelte': { island: 'svelte' },
  'astro-solid': { island: 'jsx' },
  'astro-react': { extension: 'astro' },
  solid: { ui: 'solid', extension: 'jsx' },
  solidstart: { ui: 'solid', extension: 'jsx', cli: true },
  html: {},
  next: { ui: 'react', extension: 'jsx', cli: true },
  nuxt: { ui: 'vue', extension: 'vue', cli: true },
  sveltekit: { ui: 'svelte', extension: 'svelte', cli: true },
};

export function prepare(root, names, profile) {
  for (const file of ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml']) {
    cpSync(join(fixtures, file), join(root, file));
  }
  return names.map((name) => {
    const { ui, extension, cli } = setups[name];
    const folder =
      profile === '--project-routes' && ['solid', 'vue'].includes(name)
        ? name + '-router'
        : profile === '--compat-vite8' && ['react', 'vue', 'svelte', 'solid'].includes(name)
          ? name + '-vite8'
          : name;
    const app = join(root, 'apps', folder);
    const src = join(app, name === 'next' ? 'app' : 'src');
    const shared = join(fixtures, 'shared');
    cpSync(join(fixtures, 'apps', name), app, {
      recursive: true,
      filter: (file) =>
        !/(?:^|[\\/])(?:node_modules|\.[^\\/]+|tenaoshi-components\.json)$/.test(file),
    });
    if (folder !== name)
      cpSync(join(fixtures, 'apps', folder, 'package.json'), join(app, 'package.json'));
    if (profile === '--project-routes') {
      rmSync(src, { recursive: true, force: true });
      return { name, app, src };
    }
    if (setups[name].island) return { name, app, src, island: setups[name].island };
    if (name === 'nuxt') return { name, app, cli };
    // Keep the shared App.jsx distinct from SolidStart's app.jsx on macOS.
    const board = name === 'solidstart' ? join(src, 'board') : src;
    if (ui) cpSync(join(shared, ui), board, { recursive: true });
    cpSync(join(shared, 'style.css'), join(board, 'style.css'));
    if (name !== 'html') cpSync(join(shared, 'projects.js'), join(board, 'projects.js'));
    if (!ui) cpSync(join(shared, 'filter.js'), join(src, 'filter.js'));
    if (ui && !cli) {
      const html = readFileSync(join(shared, 'index.html'), 'utf8');
      writeFileSync(
        join(app, 'index.html'),
        extension === 'jsx' ? html : html.replace('main.jsx', 'main.js'),
      );
    }
    if (name === 'next') {
      for (const file of ['next.config.js', 'app/layout.jsx', 'app/preview-ready.jsx']) {
        cpSync(join(repo, 'examples/next-app', file), join(app, file));
      }
    }
    if (name === 'astro-react') {
      const base = join(fixtures, 'apps/astro/src');
      const target = join(src, 'pages/index.astro');
      const content = readFileSync(join(base, 'pages/index.astro'), 'utf8');
      const header = readFileSync(join(base, 'Overview.astro'), 'utf8').trim();
      mkdirSync(join(src, 'pages'));
      writeFileSync(
        target,
        content
          .replace(
            "import Overview from '../Overview.astro';",
            "import Favorite from '../Favorite.jsx';",
          )
          .replace('<Overview />', header + '\n        <Favorite client:load />'),
      );
      return { name, app, src, target, cli };
    }
    const target = extension ? join(board, 'Overview.' + extension) : join(app, 'index.html');
    if (name === 'solidstart')
      return { name, app, src, target, cli, details: join(src, 'routes/details.jsx') };
    return { name, app, src, target, cli };
  });
}

// Run after the direct-import fixture has stopped. Only mutate the temporary copy.
export function usePageStylesheet({ src }) {
  const css = "import './style.css';\n";
  for (const file of ['App.jsx', 'Overview.jsx']) {
    const path = join(src, file);
    const code = readFileSync(path, 'utf8');
    if (!code.includes(css)) throw new Error('Missing component stylesheet import in ' + file);
    writeFileSync(path, code.replace(css, ''));
  }
  const page = join(src, 'page.jsx');
  const code = readFileSync(page, 'utf8');
  if (!code.startsWith("'use client';\n")) throw new Error('Missing Next client boundary');
  writeFileSync(page, code.replace("'use client';\n", "'use client';\n" + css));
}

// Inline the real header in the temporary app after the baseline server stops.
export function useMixedComponent({ src, target, name }) {
  const path = join(src, 'App.' + name);
  const source = readFileSync(path, 'utf8');
  const header = readFileSync(target, 'utf8').match(/<header[\s\S]*?<\/header>/)?.[0];
  if (!header || !source.includes('<Overview />')) throw new Error('Missing dashboard header');
  const style = name === 'vue' ? '<style scoped>' : '<style>';
  writeFileSync(
    path,
    source
      .replace(/^ *import Overview from .*\n/m, '')
      .replace('<Overview />', header.replace('<header ', '<header class="overview" ')) +
      '\n' +
      style +
      'header { isolation: isolate; }</style>\n',
  );
  return path;
}

// Each variant starts from fresh authored files, even if a previous check failed.
export function useNuxtRoot(project) {
  const { app, srcDir } = project;
  const src = join(app, srcDir);
  for (const dir of ['.nuxt', 'src', 'app'])
    rmSync(join(app, dir), { recursive: true, force: true });
  const config = readFileSync(join(fixtures, 'apps/nuxt/nuxt.config.mjs'), 'utf8');
  writeFileSync(
    join(app, 'nuxt.config.mjs'),
    srcDir === 'app' ? config : config.replace('devtools:', `srcDir: '${srcDir}', devtools:`),
  );
  cpSync(join(fixtures, 'apps/nuxt/app'), src, { recursive: true });
  const components = srcDir === '.' ? join(app, 'src') : src;
  cpSync(join(fixtures, 'shared/vue/App.vue'), join(components, 'StudioBoard.vue'));
  cpSync(join(fixtures, 'shared/vue/Overview.vue'), join(components, 'Overview.vue'));
  for (const file of ['projects.js', 'style.css'])
    cpSync(join(fixtures, 'shared', file), join(components, file));
  if (srcDir === '.') {
    const index = join(src, 'pages/index.vue');
    writeFileSync(
      index,
      readFileSync(index, 'utf8').replace('../StudioBoard.vue', '../src/StudioBoard.vue'),
    );
  }
  project.src = components;
  project.target = join(components, 'Overview.vue');
  project.details = join(src, 'pages/details.vue');
  cpSync(project.target, join(app, 'Overview.vue'));
  cpSync(project.details, join(app, 'details.vue'));
  cpSync(join(components, 'style.css'), join(app, 'style.css'));
}
