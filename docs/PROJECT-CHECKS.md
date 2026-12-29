# Multi-page application checks

Local Chromium 159.0.8154.6, Node 24.24.0, pnpm 12.25.1, 2026-12-29. These are development checks against adapted MIT-licensed examples. The links pin the upstream code. File counts include two extra stylesheets in each copy.

| Application                                                                                                                                                  | Files in src | Initial selection              | After following a link                              | Text and CSS                              | Delete                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -----------: | ------------------------------ | --------------------------------------------------- | ----------------------------------------- | ------------------------------- |
| [Pinia playground](https://github.com/vuejs/pinia/tree/dd9292add52384c6700748d9421dd8a60969cfcb/packages/playground)                                         |           34 | `views/404.vue` paragraph at / | /about, `views/About.vue` h2                        | Both pass                                 | Both refused                    |
| [Svelte SPA Router example](https://github.com/KeenMate/svelte-spa-router/tree/fdcfae5177e9c105b64193d596b4fc9ea7f52c47/example)                             |           78 | `routes/Home.svelte` h1        | /filters-demo, `routes/FiltersDemo.svelte` h1       | Both pass                                 | Both refused                    |
| [Astro blog](https://github.com/withastro/astro/tree/cba07cc288d7621a9d8f49050481e48208170f58/examples/blog)                                                 |           29 | `pages/index.astro` h1         | /about, `pages/about.astro` first article paragraph | Home passes, slot protected               | Both refused                    |
| [TanStack Router authenticated routes](https://github.com/TanStack/router/tree/572cb8e9e21ce9300aa94124b5f2860899baa796/examples/solid/authenticated-routes) |           17 | `routes/index.tsx` h1          | /login, `routes/login.tsx` h3                       | Both pass with splitting off, shared rule | Both refused with splitting off |

## Reproduce in disposable directories

1. From the Tenaoshi checkout run `vp install --frozen-lockfile`, `vp run build`, then `vp pm pack --json --pack-destination "$scratch" -- --ignore-scripts` with an empty absolute scratch directory. The tested archive was a local 0.2.0 build at `d403286b`.
2. Copy each linked directory to its own child of the scratch directory. Keep the upstream license with the copy. Use a private ESM manifest with `packageManager` set to `pnpm@12.25.1`, the exact direct dependencies below and `tenaoshi` set to `file:../tenaoshi-0.2.0.tgz`. Write `packages: []` to each app's pnpm-workspace.yaml. Run `vp install --no-frozen-lockfile --ignore-scripts` there. Transitive versions were resolved in the temporary projects.
3. Import `{ tenaoshiSourceStamping }` from `tenaoshi/vite-plugin` and put `tenaoshiSourceStamping()` first in the app's Vite plugins. In Astro add `vite.plugins` and disable the dev toolbar. Add `src/review.css` containing `body { box-sizing: border-box; }` and `src/other.css` containing `body { font-kerning: auto; }`. Import both, in that order, before the existing imports in the entry listed below.
4. Run `vp exec vite build` and `vp exec vite --host 127.0.0.1` or `vp exec astro build` and `vp exec astro dev --host 127.0.0.1`. Open the editor URL. Block non-loopback browser requests. Use only public routes. No sign-in, credentials or remote data are required.
5. Confirm the selected source path. Apply **Reviewed** as text, check the file and preview, then Undo. In Staged mode choose **New class in review.css**, enter a width of 240px, check the diff and unchanged files before approval, apply and verify computed width. Undo and compare source contents with the starting snapshot. Check Delete separately with no pending changes. Switch to Preview, follow the link, return to Select and repeat.

All four production builds passed the [output marker checks](../scripts/dashboard/production.mjs) before editing. Every successful text edit changed only the listed file. Vue, Svelte and Astro added a class there and a rule in review.css. Solid changed only review.css. Undo restored the source contents. A refused Delete left files unchanged and Undo disabled. No successful structural mutation, upstream type check, authenticated page or deployment is covered here. For positive structure tests see the [dashboard](DASHBOARD.md).

## Direct dependencies and local adjustments

- **Vue** — `src/main.ts`. Vue 3.5.48, vite 8.4.6, @vitejs/plugin-vue 6.1.2, pinia 4.1.1, vue-router 5.7.1, @vueuse/core 15.1.0, mande 2.0.10, swrv 1.3.0, vue-promised 2.2.0, lodash.kebabcase 4.1.1. Remove external stylesheet links, the sibling alias, copy plugin and Vue devtools. Vite warned about the absent workspace tsconfig.
- **Svelte** — `src/main.js`. Svelte 5.57.2, vite 7.3.8, @sveltejs/vite-plugin-svelte 6.2.1, sass 1.93.2, @floating-ui/dom 1.7.6. Use `file:../router` for @keenmate/svelte-spa-router. Copy its src and root package.json from the same revision there, omitting scripts and devDependencies. Hover the menu trigger to reach Filters Demo.
- **Astro** — frontmatter in `src/components/BaseHead.astro`. Astro 7.5.1, @astrojs/mdx 8.2.0, @astrojs/rss 4.0.20, @astrojs/sitemap 3.7.8, sharp 0.35.0. Keep MDX and sitemap enabled.
- **Solid** — `src/main.tsx`. solid-js 1.9.21, vite 8.4.6, vite-plugin-solid 2.11.17, @tanstack/router-plugin 1.170.3, @tanstack/solid-router 1.171.1, @tanstack/solid-router-devtools 1.167.7, tailwindcss and @tailwindcss/vite 4.2.2, redaxios 0.5.1, zod 4.4.3. Keep the order Tailwind, TanStack Router, Solid after stamping. Compare both values of `autoCodeSplitting`.

## Original observations (2026-12-29)

- **Vue**. Render `<router-view />` with a route whose template has two roots, e.g. `<template><p>One</p><p>Two</p></template>`. Watch for Vue's extraneous non-props warning about `data-source` and `data-source-revision`. Direct native text remained editable in the playground.
- **Astro**. Render `<Layout><p>One</p></Layout>` with `<article><slot /></article>` in the layout. The paragraph in About was identified as shared, with no text field and a disabled width field. Do not assume one visible instance authorizes changing a slot.
- **Solid**. In a generated file route use `export const Route = createFileRoute('/')({ component: Home })` and `function Home() { return <h1 class="text-xl">One</h1> }`. With `tanstackRouter({ target: 'solid', autoCodeSplitting: true })` both headings lacked source stamps. Disable splitting in the copy to repeat the edit checks. With the same class on another route, the reviewed CSS diff adds `.text-xl { width: 240px; }`. This can affect both pages. Check the selector before approval.

## Route regressions

Run `vp run build` and `vp run test:dashboard --project-routes` from the checkout.
The [fixtures](../scripts/dashboard/project-routes.mjs) use small local apps with frozen
dependencies. They cover the cases below independently of the larger examples above.
They do not establish support for every route, layout or plugin in those examples.

The Chromium check compares each selected element with its source file, line, column
and revision on entry, after navigation and on Back. For both pages it reviews each
text change in Staged mode, verifies that files stay unchanged until approval, checks
the saved file and rendered text, then undoes the edit and selects the original again.
It repeats this for the selected external CSS width in Solid and Astro. Each production
build is scanned for editor markers.

- **Vue 3.5.48, Vue Router 5.7.7, Vite 8.4.6**. A stamp on `<router-view>` replaced
  the single page root's own location or fell through to a fragment and caused a Vue
  warning. Vue Router view and link components no longer receive injected attributes.
  The check preserves an authored link attribute and watches for the warning on both pages.
- **Solid 1.9.21, TanStack Router 1.171.1, router plugin 1.170.3, Vite 8.4.6**.
  Put the stamping plugin before [TanStack Router and Solid](../scripts/dashboard/solid-router.mjs).
  With splitting enabled the router replaces the component with an import, then reads
  the unstamped route again. In development the plugin accepts `?tsr-split=component`
  only for a verified Solid JSX or TSX source in `src/routes/` with the splitter present.
  Edits target the original route. The generated tree stays unchanged. Custom split groups
  and route directories are outside this check.
- **Astro 7.5.1**. Use one local layout import from `../layouts/*.astro` in a top-level
  `src/pages/*.astro` file, optionally followed by one relative CSS import. Pass plain
  paragraphs, headings or spans directly to the layout. The layout must contain one
  unconditional unnamed `<slot />` inside static native markup. For width, give the
  element a unique class and explicitly select its existing rule in the imported CSS.
  Review text and width separately. A changed layout invalidates the review. Named,
  repeated or dynamic slots and cross-slot structure edits remain protected.

## Larger public applications (2026-12-30)

On Node 24.24.0 with Chromium 159.0.8154.6, the following MIT-licensed applications ran with a local 0.2.0 tarball from `4e8e20d9`. Counts are regular files under src, including the probe components and CSS. The previous column uses the first table above. The test targets are small static panels added to these applications. The results establish a safe editing case inside a larger tree. They do not establish that an arbitrary existing dashboard widget is editable.

| Source                                                                                                                       | Previous | Tested | Shared content | Routes                    |
| ---------------------------------------------------------------------------------------------------------------------------- | -------: | -----: | -------------- | ------------------------- |
| [Salvia Vue v8](https://github.com/salvia-kit/vue-dashboards/tree/24b51c6ca03db241e835739a3e91c057e0291183/dashboard-v8)     |       34 |     45 | Content.vue    | Home and Call Stats       |
| [Salvia Svelte v8 and v1](https://github.com/salvia-kit/svelte-dashboards/tree/b6578c0dbdd69c64e7808104ec06f98dd94d1243)     |       78 |     87 | Content.svelte | Home and Call Stats in v8 |
| [Salvia Solid v8](https://github.com/salvia-kit/solid-dashboards/tree/74e09716ef4dffcc06614337ec73fa172952c339/dashboard-v8) |       17 |     41 | Content.tsx    | Home and Call Stats       |
| [AstroWind](https://github.com/onwidget/astrowind/tree/14e1a691f80548dcc36370847b1a02c0d0b12821)                             |       29 |    125 | Layout.astro   | Home and About            |

### Reproduce the adapted projects

1. Follow the packing and isolated installation steps above. Keep each license. Copy src and available public assets. For Salvia use the Vite 6.4.6 configurations and exact dependencies from [the dashboard apps](../scripts/dashboard/apps). Omit the Tailwind stylesheet import. Mount at #root. For Vue 3.5.48 (plugin 5.2.4) and Solid 1.9.21 (plugin 2.11.17), use vue-router 4.6.5 and @solidjs/router 0.8.4 respectively. Replace virtual page imports with Vite glob imports under src/pages and alias /about to statistics/call-stats. Keep the dashboard layout.
2. For Svelte 5.57.2 (plugin 5.1.1), copy v1/src into v8/src/v1. Mount a Svelte component with eager glob imports of both route trees. Use v8's Layout and +page.svelte at /, its statistics/call-stats page at /about and v1 at /legacy. Replace Kit's page store with a readable containing the current URL and set browser to true. This is a standalone Vite check. The legacy route was included in the build but not edited.
3. For AstroWind, keep vendor, astro.config.ts and tsconfig.json. Use the direct dependency versions in its package-lock.json, excluding linting, formatting, TypeScript and @types packages. Keep Astro 7.3.1, Tailwind and ClientRouter. Disable web font fetching and remove the Font tag. Add the stamping plugin before Tailwind and disable the dev toolbar.
4. Render First on / and Second on /about before the dashboard layout or directly inside AstroWind's Layout. Give each its own file, import probe.css and sizes.css, and use the markup below. In Second change home to away, Home to Away and link back to /. Position .experiment above the application in probe.css. Set .probe-home and .probe-away in sizes.css to 195px and 200px respectively.
5. Use the build and dev commands above and block non-loopback browser requests. Change the heading to Revised, set its existing width to 243px, insert a Frame inside route-group, move that group down with Alt+ArrowDown, drag the heading into the group, and delete the heading using Delete on the selected layer. Undo **after each** operation. Wait for the preview to settle after an Astro reload. In Preview follow the link to /about, return to Select and repeat.

```html
<section class="experiment">
  <div class="route-group"><p>Studio</p></div>
  <h2 class="probe-home">Home title</h2>
  <a href="/about">Other page</a>
</section>
```

### Observations

All six operations passed on each route. AstroWind passed the full sequence on both pages after waiting for reloads. Salvia used separate runs for Delete. We checked the source path, modified files, rendered text, width or structure, then compared the tracked source and style contents with the starting snapshot after Undo. The other panel's source stayed unchanged. Salvia's shared Active projects label had the same source location on both pages. We did not change it or check another open tab. A Delete sent immediately after a canvas click could do nothing. Focusing the selected layer made the shortcut work. AstroWind sometimes reloaded between selection and input. The second route was checked at /about, without a trailing slash. These results exclude upstream visual parity, authentication, remote content and production deployment.

Cross-file drops were refused on **both pages of all four applications**. In Salvia we dragged Active projects from Content into route-group. In AstroWind we dragged the panel heading into the shared main element of PageLayout.astro. In each case the target refused the drop, source files stayed unchanged and Undo remained disabled.

All four production builds passed the [marker scan](../scripts/dashboard/production.mjs). For a smaller reproduction without remote application data, run `vp run test:dashboard --project-structure`. This [regression](../scripts/dashboard/project-structure.mjs) exercises the four structure operations with per-operation Undo in each framework and refuses dragging the heading into the stats section in a different source file.
