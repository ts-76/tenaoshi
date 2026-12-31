# Comparing the dashboard across frameworks

From the repository root, use Node.js 24 and the project's Vite+ setup.

```sh
vp install --frozen-lockfile
vp run build
vp exec playwright install chromium
vp run test:dashboard
```

Pass one or more names from the table to limit the run, e.g. `vp run test:dashboard vue nuxt`.
CI runs one job per name, including `astro-react`, `next`, `nuxt`, `sveltekit` and `solidstart`.
Use the job name with `vp run test:dashboard` to reproduce a failure.
The browser shards and packed consumer checks run independently.

Each run creates a temporary pnpm workspace with its own [frozen lockfile](../scripts/dashboard/pnpm-lock.yaml).
Only selected apps are installed. The runner copies the [shared sources](../scripts/dashboard/shared)
into each app and resolves Tenaoshi's public plugin and loader exports from the checkout's build.
Rebuild after changing Tenaoshi. The runner starts one app at a time on loopback, uses a fresh
browser context for each (Chromium by default), stops its servers, and removes the workspace on exit. A failing
configuration reports its name and makes the command fail even if later configurations pass.

## Current coverage

These checks use the built checkout through `tenaoshi/vite-plugin` or `tenaoshi/next-loader`. The standalone Vite CI fixtures use
6.4.6. Chromium runs in English at 1560 × 960. Each standalone Vite or Astro configuration checks `doctor` and
scans production HTML, CSS and JS for editor markers before starting the development server.
`vp run test:consumer` separately installs a packed tarball and exercises the public plugin
on all six source formats. Its transform checks do not run the six framework dev servers.

| Setup                                                 | Stamp and select         | Text       | Class and style                | Structure            | Preview update                        | Undo       |
| ----------------------------------------------------- | ------------------------ | ---------- | ------------------------------ | -------------------- | ------------------------------------- | ---------- |
| `react` 19.3.1                                        | Heading                  | Save       | Generated `className` + CSS    | Insert span          | Yes                                   | Both edits |
| `vue` 3.5.48, plugin 5.2.4                            | Heading and shared row   | Static     | New class + CSS width          | Static subtree edits | Selection restored in mixed SFC       | All edits  |
| `svelte` 5.57.2, plugin 5.1.1                         | Heading and shared row   | Static     | New class + CSS width          | Static subtree edits | Selection restored in mixed component | All edits  |
| `astro` 7.5.1                                         | Heading                  | Static     | New class + CSS width          | Static subtree edits | Yes                                   | All edits  |
| `astro-react` 7.5.1, integration 7.1.11, React 19.3.1 | Host and hydrated button | Both files | Host class + CSS width         | Static host subtree  | Host and Island                       | All edits  |
| `solid` 1.9.21, plugin 2.11.17                        | Heading and shared row   | Static     | Generated `class` + width edit | Static in-flow edits | JSX and TSX                           | All edits  |
| `solidstart` 2.2.6, Solid 1.9.21, Vite 8.4.6          | Board and details route  | Static     | Generated `class` + width edit | Static in-flow edits | SSR and client navigation             | All edits  |
| `html`                                                | Heading                  | Static     | New class + CSS width          | Static header        | Yes                                   | All edits  |
| `next` 16.5.1 App Router, React 19.3.1                | Client and Server        | Both       | Generated `className` + width  | Static subtree edits | webpack and Turbopack                 | All edits  |
| `nuxt` 4.7.1, Vue 3.5.48, Vite 8.4.6, Nitro 2.14.0    | Three roots              | Static     | New class + CSS on both routes | Static subtree edits | SSR, hydration and routing            | All edits  |
| `sveltekit` 2.70.4, Svelte 5.57.2, Vite 7.3.8         | Layout and two pages     | Static     | Plain CSS width                | Static subtree edits | SSR, hydration and routing            | All edits  |

Run `vp run test:dashboard vue svelte astro astro-react html` to check static heading styles.
In Staged mode, choose **New class in style.css** and set Width to 240px. Review both
the template and stylesheet before applying. Select the new rule, change Width to
315px and check that only the stylesheet changes. The [test](../scripts/dashboard/template-styles.mjs)
checks selection, computed width, the authored class and the exact files after both
saves and both Undo steps. Generated scoping classes stay out of the source.
These checks cover external CSS. See [component styles](#component-styles) for scoped rules and [template limits](TEMPLATE-EDITING.md) for editing constraints. See [Islands](#islands) for separate child style checks.
Preview checks wait for the live DOM to reflect saved source, including hosts that reload the page.
A `configured` diagnosis alone says nothing about editability.

- Run `vp run test:dashboard solid react`. Both Solid variants insert `class="overview-span"`,
  apply the class in the DOM, resize the layer from 120px to 157px through the stylesheet and
  undo the resize and insertion separately. React must emit `className`.
  In Solid and SolidStart the [structure check](../scripts/dashboard/solid-structure.mjs)
  adds a frame and child, reorders siblings, drags the heading into the frame,
  deletes it and undoes each step. Moves stay inside one static JSX subtree.
  Positioned insertion and moving across dynamic or component boundaries are refused. Run
  `vp test src/__tests__/source-adapters.test.ts` for mixed runtimes and refused writes to
  signal-driven classes, `classList`, spreads and descendants of `For` or `Show`.
- Run `vp run test:dashboard astro astro-react`. The mixed fixture inserts a `client:load`
  button alongside a static header and a mapped list. The test clicks the hydrated button,
  checks a single bridge and compares changes to `src/pages/index.astro` and `src/Favorite.jsx`
  separately. For the other integrations see [Islands](#islands).
- Run `vp run test:dashboard vue svelte astro astro-react html` for the
  [Layers checks](../scripts/dashboard/template-structure.mjs). Move the heading up
  with Alt+ArrowUp, insert a frame, drag the heading inside it and delete the heading.
  The test compares DOM order, the selected layer and exact files, then undoes all four
  steps. Deleting the header root is blocked. In mixed components, the Astro page
  with a React Island and the HTML document, dragging into the stats section is
  also refused. The HTML page allows editing the header while refusing insertion
  into the main element containing the table. Refusals leave Undo disabled.

## Separate editor and SSR

Run `vp run test:dashboard next nuxt sveltekit solidstart`. The CLI runs at the app root and proxies a local preview on a separate origin. See the [setup guide](INSTALL.md#nuxt-and-sveltekit) for the hooks.

- **Next.js** runs the same dashboard with `--webpack` and `--turbopack`. The runner checks both bundler banners, the Client Component and the Server Component reached through `Link`, original coordinates and digests, CSS, Undo and an external change during review. It builds both routes with Turbopack and checks their production HTML. A separate webpack pass checks a stylesheet imported only by the page.
- **Nuxt** uses the Vite builder and Nitro. The [route checks](#nuxt-471) cover three source directories.
- **SvelteKit** uses `@sveltejs/vite-plugin-svelte` 6.2.4. A layout and two pages render identical headings. The runner checks which file changes, verifies one bridge, edits each page's text, CSS width and static children, and checks selection clearing on navigation. Server-only paths and generated directories are also covered in `src/__tests__/host-roots.test.ts`.

On both the initial page and the details route, the dashboard checks for Next.js,
Nuxt and SvelteKit reorder siblings, drag a heading into a different parent
and delete it. They compare DOM order, selected source and file contents,
then undo each edit separately. These checks use static siblings in one file.
They do not cover moving elements across routes or layout boundaries.
See the [route checks](../scripts/dashboard/route-structure.mjs) and
[Nuxt overview checks](../scripts/dashboard/template-structure.mjs).

### Nuxt 4.7.1

Run `vp run test:dashboard nuxt` to exercise the three configurations in order.
Use the paths below to check the two files in each initial review.

| Source directory | Board                               | Details                                    |
| ---------------- | ----------------------------------- | ------------------------------------------ |
| Default `app/`   | `app/Overview.vue`, `app/style.css` | `app/pages/details.vue`, `app/details.css` |
| `srcDir: 'src/'` | `src/Overview.vue`, `src/style.css` | `src/pages/details.vue`, `src/details.css` |
| `srcDir: '.'`    | `src/Overview.vue`, `src/style.css` | `pages/details.vue`, `details.css`         |

1. After `app:mounted`, select the board heading and use Staged mode. Add a class
   with Width set to 240px. Review both files and apply. Change Width to 315px
   on the new rule, check the CSS-only diff, apply and undo both changes.
2. Open **Details** in Preview without a document reload. Switch to Select and
   repeat the same edits and Undo steps on the details heading.
3. Stage a new width of 280px on Details. With the review open, navigate back.
   The selection clears and the diff still names the details files. Change
   `details.css` externally and verify that approval is blocked. Discard the draft.

The runner compares the original files, including same-name copies and the
other page’s styles, and checks hashes of generated JS, TS, CSS and Vue files
under `.nuxt` throughout the edits.

### SolidStart 2.2.6

After the build and Chromium setup above, run `vp run test:dashboard solidstart`.
The [fixture](../scripts/dashboard/apps/solidstart) uses Node.js 24, `solid-js` 1.9.21,
`@solidjs/router` 1.0.3, Vite 8.4.6 and `vite-plugin-solid` 2.11.17.
The runner copies the shared Solid components into `src/board/` so `App.jsx` and
SolidStart's `app.jsx` remain distinct on case-insensitive filesystems. It starts
`vite --host 127.0.0.1 --strictPort --port <port>` and the built Tenaoshi CLI
with `<port> --no-skills` in the same directory.

The built-in `solid-start-dev-server` runs the SSR entry in Vite's server
environment, using `srvx` 0.12.8 and an H3 2.1.2 handler. This configuration
needs no extra server integration. Two details matter for the editor.

1. The SSR response bypasses Vite's `transformIndexHtml`. The CLI injects one
   bridge. In the isolated iframe, `/__tenaoshi_proxy__/` caused the client to
   discard the SSR route because it differed from `data-start-url="/"`.
   Serving `/` on the preview origin preserves the route. The [layout](../scripts/dashboard/apps/solidstart/src/app.jsx)
   signals hydration and navigation in development.
2. The [Vite plugin](../scripts/dashboard/apps/solidstart/vite.config.mjs)
   runs before SolidStart's route export filtering and Solid compilation.
   Direct components arrive as JSX. File routes arrive with
   `?pick=default&pick=$css&lang.jsx` or its `lang.tsx` equivalent. The plugin verifies the file bytes
   before stamping the page. Only the client receives the HMR listener.
   Other export queries, changed inputs and ambiguous JSX are rejected.

On `/`, the runner changes `プロジェクト概要` to `更新したプロジェクト概要`
in `src/board/Overview.jsx`, inserts a span with `class="overview-span"` and
resizes it from 120px to 157px in `src/board/style.css`. On `/details`,
the text edit changes only `src/routes/details.jsx` from `Details` to `More details`.
Both routes import the board stylesheet and exercise the same in-flow structure edits.
On the details page the nested span is also resized from 120px to 157px.
Each Undo must restore all files. The text checks also require an unchanged
browser document and a matching source digest. Deleting a filtered repeated
row must leave files and history unchanged. The production check scans
both the client and SSR bundles for editing code.

The runner repeats the browser checks with `Overview.tsx` and `details.tsx`.
The app entry points remain JSX. TSX coverage is limited to the default
`src/routes/` tree and local SSR. SolidStart 1, other router versions,
deployment adapters and server functions are unverified.

## Original baseline

Tenaoshi built from `6be7157` on macOS, Node.js 24.24.0, pnpm 12.25.1 and Playwright 1.65.1 with Chromium.
These historical results describe the fixtures at that revision. The current [fixtures](../scripts/dashboard/apps) also cover the SSR variants above.
Each row exercises all three checks below.

| Name      | Development setup                             | Filter and search | Heading save and Undo | Insert in header and Undo |
| --------- | --------------------------------------------- | ----------------- | --------------------- | ------------------------- |
| react     | React 19.3.1 + Vite 6.4.6                     | Pass              | Pass                  | Pass                      |
| vue       | Vue 3.5.48 + Vite 6.4.6                       | Pass              | Pass                  | Pass                      |
| svelte    | Svelte 5.57.2 + Vite 6.4.6                    | Pass              | Pass                  | Pass                      |
| astro     | Astro 7.5.1                                   | Pass              | Pass                  | Pass                      |
| solid     | Solid 1.9.21 + Vite 6.4.6                     | Pass              | Pass                  | Pass with `className`     |
| html      | HTML + Vite 6.4.6                             | Pass              | Pass                  | Refused, no mutation      |
| next      | Next.js 16.5.1 App Router + webpack           | Pass              | Pass                  | Pass                      |
| nuxt      | Nuxt 4.7.1 + Vue 3.5.48                       | Pass              | Pass                  | Pass                      |
| sveltekit | SvelteKit 2.70.4 + Svelte 5.57.2 + Vite 7.3.8 | Pass              | Pass                  | Pass                      |

1. Check four projects and the counts. Filter to completed projects, search for a name with no matching completed row, then clear the status filter and verify the matching project.
2. Check the heading's stamped file, line and column. Select it in Layers, change its text, compare the preview and exact source diff, then undo and compare the original files.
3. Reopen the editor and insert text inside the static header. Check the source and preview, including generated CSS for JSX, then undo and verify restoration. The HTML fixture instead requires the static-template refusal, unchanged markup and files, and a disabled Undo button.

## Shared rows

The current runner also selects a nested project name in Layers in React,
Vue, Svelte, Solid and SolidStart. In Preview it filters the list to one project, then
switches back to Select and checks the shared-source warning and Delete
protection. It requires unchanged files and a disabled Undo button before
selecting the static heading.

## Same-component checks

`vp run test:dashboard vue svelte` runs the separate-header baseline and
then copies the header into the main component in each temporary app.
The same file contains the filters, repeated rows and a scoped style.
The runner requires the heading and the inserted child to be selected
after their respective hot updates. It also checks the scoped style and
compares all fixture files after each save and Undo. A stylesheet edit made outside
the editor during review must block approval and leave the draft out of history.
The runner repeats the list filters and search after discarding the draft. Tailwind styles,
reordering, moving and deletion in these mixed components are covered by
`src/__tests__/template-scope.test.ts` at the transaction level.

## Limits

- The baseline uses separate Vue, Svelte and Astro headers. HTML keeps its table and script in the same document, outside the [static structure subset](TEMPLATE-EDITING.md#static-structure-editing).
- The results below are for the development checkout on macOS 27.2.1, 2026-12-29. They cover the named configurations only. Other server engines, deployment targets, custom render helpers and arbitrary source roots remain unverified.

## Component styles

Run `vp run test:dashboard --scoped`. Select the heading in Staged mode, choose
`.sample` in the component file under **Edit styles in**, and change Width from
153px to 245px. The [fixture](../scripts/dashboard/component-styles.mjs) checks
the diff, computed width, Undo and a conflicting edit during review. An external
`.sample` rule must stay unchanged.

Vue requires `<style scoped>`. Svelte and Astro use their default scoped `<style>`.
The editor matches a Vite development stylesheet to the same component and
block index. It accepts existing plain CSS declarations on a simple class
or tag selector. It refuses ambiguous rules, media queries and preprocessors.
Generated scope identifiers never belong in the saved selector.

The scoped check counts the two matching elements in the selected component in both property details and Staged review. A third element with the same class in another component is excluded. These are current-preview matches. Other pages and selectors without a verified source remain unknown.

Run `vp run test:dashboard --component-batch` for Vue, Svelte and Astro. Review a literal text change and a width together, then try widths in two rules. Both cases use one component revision, one file diff and one Undo. Conflicts must leave the external change intact.

Run `vp run test:dashboard --shared-classes` for the two Solid pages. **New class** keeps the original class and generates a distinct selector, including when another page already uses the proposed name. Choose **Shared** explicitly to reuse the common class. The known JSX count cannot establish coverage of runtime classes or unvisited pages.

## Dynamic bindings

Run `vp run test:dashboard --dynamic`. In [these fixtures](../scripts/dashboard/dynamic.mjs) the editor changes Board to Plan, toggles state in Preview, then undoes the edit. The saved file must differ only at the literal. Astro toggles a DOM class in a client script. Its frontmatter expression is server-rendered.

| Selected element                        | Text                                    | Class and CSS                            |
| --------------------------------------- | --------------------------------------- | ---------------------------------------- |
| Vue `:class` and `:style`               | One fixed segment next to `{{ … }}`     | Keep the bound class and style in source |
| Svelte `class:active` and `style:width` | One fixed segment next to an expression | No style write with a bound width        |
| Astro `class:list` and style expression | See mixed text below                    | Bound attributes protected               |
| Solid `classList` and signal            | See mixed text below                    | Computed class and style edits protected |

Run `vp run test:dashboard --caller` with Vue or Svelte. Two instances of one child render identical labels. Select the second label and review its caller in Staged mode. Only the native element in that caller changes. Use a direct default import of a sibling component, a plain default slot (Vue) or a single render of the children prop (Svelte 5). Slot parameters, fallback content, repeated outlets and ambiguous imports remain protected.

For mixed text, run `vp run test:dashboard --mixed-text`. Select a single literal prefix or suffix beside an Astro frontmatter constant or a Solid signal getter. The fixture checks comments, re-rendering, updated signal values and Undo. Arbitrary expressions and multiple literal segments remain outside this check.

The following Chromium checks use separate fixtures for Vue, Svelte, Astro and Solid. In Preview, toggle the state before saving, after applying the staged diff and after Undo. Astro toggles the DOM with a client script. Its frontmatter runs on the server.

- Run [`vp run test:dashboard --dynamic-classes`](../scripts/dashboard/dynamic-classes.mjs). Choose **New class in style.css**. The editor adds a fixed class beside Vue `:class`, Svelte `class:active`, Astro `class:list` or Solid `classList`. Use literal object keys such as `{ active: on }` for class maps. In Solid, place `class` first. Dynamic names stay reserved even when inactive. Overlapping tokens, computed keys and spreads block the edit.
- Run [`vp run test:dashboard --dynamic-styles`](../scripts/dashboard/dynamic-styles.mjs). Choose the existing `.dynamic-title` rule in `style.css`. Change Width from 180px to 240px. In this fixture the element has one fixed class and a conditional color, with no other attributes. Use `{ color: on ? 'red' : 'blue' }` or Svelte `style:color={on ? 'red' : 'blue'}`. The color stays in source. Dynamic widths, computed keys, spreads, competing width declarations and changes to the destination block the edit.

- Run `vp run test:dashboard --dimensions` to check existing external base `width` and `height` separately beside a conditional color. Static attributes and known class candidates can coexist. Competing declarations, including logical dimensions and rules on inactive candidates, must be ruled out before writing.

The [class](../src/__tests__/dynamic-classes.test.ts) and [style](../src/__tests__/dynamic-color.test.ts) transaction tests cover rejected edits and revision conflicts.

### One row

In either the Vue or Svelte fixture, reverse the displayed order, hide Alpha and select Beta. Use **Staged** mode and review the change to Bravo. Only the string in the inline data changes. Restore the display order and filter, then undo. The accepted example is deliberately narrow.

```text
<ul><li v-for='row in [{"id":"a","text":"Alpha"},{"id":"b","text":"Beta"}]' :key="row.id" :data-row-key="row.id">{{ row.text }}</li></ul>
```

```text
<ul>{#each [{"id":"a","text":"Alpha"},{"id":"b","text":"Beta"}] as row (row.id)}
  <li data-row-key={row.id}>{row.text}</li>
{/each}</ul>
```

Use native static ancestors. In Vue, keep exactly the three directives shown above. In Svelte, use one `li`, `span` or `p` with only the key attribute and the text expression shown. Omit the index and fallback block.

Run `vp run test:dashboard --dynamic vue svelte` for these examples and `vp run test:dashboard --rows` for React, Astro and Solid, respectively, below. The fixtures reverse the visual order and hide Alpha with CSS. They never rewrite the source array to change the display. Keep the exact list and callback shape. For Solid, import `{ For }` directly from `solid-js`.

```text
<ul>{[{"id":"a","text":"Alpha"},{"id":"b","text":"Beta"}].map(row => <li key={row.id} data-row-key={row.id}>{row.text}</li>)}</ul>

<ul>{[{"id":"a","text":"Alpha"},{"id":"b","text":"Beta"}].map(row => <li data-row-key={row.id}>{row.text}</li>)}</ul>

<ul><For each={[{"id":"a","text":"Alpha"},{"id":"b","text":"Beta"}]}>{row => <li data-row-key={row.id}>{row.text}</li>}</For></ul>
```

All five examples require compact canonical JSON with fields `id`, then `text`. IDs must be unique and match `[A-Za-z0-9_-]{1,64}`. Use nonempty trimmed text without `<`, `>`, `&` or single quotes. The visible key and text must match the source. A single reviewed edit cannot be rebased onto changed data. Duplicate keys and computed values are refused. Filtering a shared row down to one result never authorizes deletion.

Run `vp run test:dashboard --const-rows` for the same five syntaxes using a local `const` instead of inline JSON. Use an unexported array with string `id` and `text` fields and one direct reference from the loop. The template fixtures use a single declaration in Vue script setup, Svelte instance script or Astro frontmatter. JSX resolves the local binding. Aliasing, mutation and external data are outside this subset. Staged changes only the reviewed string token, preserving comments and spacing.

## Public starters

Run `vp run test:dashboard --project-routes` for Vue Router, Solid with TanStack Router
(both values of `autoCodeSplitting`) and Astro layouts. Append `vue`, `solid` or `astro` to
run one app. These [focused checks](PROJECT-CHECKS.md#route-regressions) isolate cases
from the larger examples documented there.

`vp run test:dashboard --upstream` installs a packed checkout in a disposable consumer and runs [pinned sources](../scripts/dashboard/upstream.mjs) with the dashboard's locked framework dependencies and plugin order. Network access, curl and tar are required. Sources are fetched into a temporary directory. These are MIT-licensed public examples, with the following adaptations.

| Source                                                                                                           | Original target           | Text, new class, 240px CSS, refresh and Undo | Delete        |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------- | -------------------------------------------- | ------------- |
| create-vite 9.4.2 template-vue                                                                                   | components/HelloWorld.vue | Pass                                         | Refused       |
| create-vite 9.4.2 template-svelte                                                                                | App.svelte                | Pass                                         | Refused       |
| create-vite 9.4.2 template-solid                                                                                 | App.jsx                   | Pass                                         | Pass and Undo |
| [Astro basics](https://github.com/withastro/astro/tree/cba07cc288d7621a9d8f49050481e48208170f58/examples/basics) | components/Welcome.astro  | Pass                                         | Refused       |

The runner checks the SHA-512 of the create-vite archive, uses `solid-js/web` for Solid 1.9 and imports an external board.css for Astro. On protected template boundaries the heading and file must remain unchanged with Undo disabled. These checks do not cover third-party production deployments, all upstream dependencies or an arbitrary plugin order.

## Islands

Run `vp run test:dashboard astro-react astro-vue astro-svelte astro-solid`. Astro 7.5.1 and React 19.3.1 use @astrojs/react 7.1.11 with `client:load`. Vue 3.5.48, Svelte 5.57.2 and Solid 1.9.21 use @astrojs/vue 7.1.7, @astrojs/svelte 9.1.7 and @astrojs/solid-js 7.1.6 respectively.

For each of the latter three, the page and two children share a label. Only the page and `client:load` child appear initially. Scrolling to the `client:visible` child lets it hydrate. Each file, line and column, text save, re-selection and Undo is checked separately. Cross-boundary drag is refused. React delayed text is checked by the style suite below.

Run `vp run test:dashboard --island-styles` in Chromium for both `client:load` and `client:visible` with all four integrations above. All eight child cases passed. The parent and children share a class with ambiguous declarations. After hydration, select one child, review its new class and 240px rule in islands.css, then reselect and edit only that rule to 315px. The check covers the other elements' computed widths, both Undo steps, unavailable ambiguous destinations, pre-hydration exclusion from Layers and refused cross-boundary moves. The React visible case also edits text.

Run each of `vp run test:dashboard --island-idle`, `--island-media` and `--island-only`. With the versions above, all four integrations passed all three additional Chromium cases. The runner holds the child module for idle and only, or starts with a nonmatching color scheme for media. The pending child or fallback must be absent from selectable layers. After release, each child passes text, class, external width, re-selection and Undo. Moves across the Island are blocked. Timing on slow devices, other browsers for these checks and scoped Island CSS remain unverified.

## Framework setup

Run `vp run test:dashboard --framework-setup`, optionally followed by `next`, `nuxt`, `sveltekit` or `solidstart`. The runner starts from an unconfigured disposable app, cancels init, reviews setup, applies the approved files and runs setup again. It opens the CLI editor separately and checks source identity, text, Undo and navigation. See the [accepted layouts](INSTALL.md#framework-setup-preview).

## Routes and production

Run `vp run test:dashboard --base` and `vp run test:dashboard --layout` separately. Append one app name to isolate it. Start the CLI in the project directory. Append the query below to its local editor URL. This is a startup route on the isolated preview origin. Only simple paths with letters, numbers, hyphens and underscores are accepted. No filesystem root is inferred from that route.

| App             | URL case                                                      | Independent layout case                                                            |
| --------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Next.js webpack | `basePath: '/board'`, `?previewPath=/board`                   | src/app                                                                            |
| Nuxt            | `app.baseURL: '/board/'`, `?previewPath=/board/`              | srcDir src/ plus all three baseline layouts                                        |
| SvelteKit       | `kit.paths.base: '/board'`, `?previewPath=/board`             | kit.files.routes set to src/screens                                                |
| SolidStart      | Vite base /board/, Router base /board, `?previewPath=/board/` | Set both solidStart appRoot and tenaoshiSourceStamping solidStartAppRoot to client |

Keep app links consistent with the configured base. SolidStart needs the trailing slash on the initial request. Use the [fixture settings](../scripts/dashboard/roots.mjs) to reproduce. Chromium checked direct SSR, proxied assets, both headings, saved files, live updates, Undo and client navigation back to the original selection target. A same-name copy must stay unchanged. Combined custom bases and layouts, remote previews and Next Turbopack under a base path are unverified.

`vp run test:dashboard nuxt sveltekit` includes local production builds with the development integrations still configured. Nitro 2.14.0 uses node-server with the default Nuxt app directory. SvelteKit uses @sveltejs/adapter-node 5.5.8. The [scanner](../scripts/dashboard/production.mjs) requires nonempty JS in both client and server trees, checks HTML, CSS and JS outside node_modules, the server entry, both served pages and the navigated DOM for editor markers. Filtering and navigation run against the local production server. Run `vp exec node --test scripts/dashboard/production.test.mjs` for contaminated and empty outputs. Other adapters, presets, CDNs and hosted deployments are unverified.

## Browser checks

Use Playwright 1.65.1 and a fresh context at 1560 × 960. The [compatibility workflow](../.github/workflows/dashboard-compat.yml) runs weekly or on demand. The regular Chromium jobs remain separate.

```sh
vp exec playwright install firefox webkit
TENAOSHI_DASHBOARD_BROWSER=firefox vp run test:dashboard react vue svelte astro solid sveltekit
TENAOSHI_DASHBOARD_BROWSER=webkit vp run test:dashboard react vue svelte astro solid sveltekit
```

The separate SSR and Islands job uses the same runner. To isolate a failure, keep a single app name after `test:dashboard`. The runner identifies the variant and whether setup, server startup, browser checks or production verification failed.

```sh
TENAOSHI_DASHBOARD_BROWSER=firefox vp run test:dashboard next nuxt solidstart astro-react astro-vue astro-svelte astro-solid
TENAOSHI_DASHBOARD_BROWSER=webkit vp run test:dashboard next nuxt solidstart astro-react astro-vue astro-svelte astro-solid
```

On 2026-12-29 Firefox 159.0 and Playwright WebKit 27.2 each passed all nine configurations on macOS 27.2.1 with Node.js 24.24.0. The nine cases are React, two Vue and two Svelte layouts, Astro, Solid JSX and TSX, and SvelteKit. Both engines also passed the twelve additional configurations below, run in smaller groups on the same machine. The results combine per-app runs and reruns after fixes. They do not establish a GitHub Actions or Safari result.

The browser suite covers selection, typing, style changes, saves and Undo. Vue, Svelte, Astro and Solid additionally exercise layer dragging. SvelteKit checks the isolated CLI preview, layout and page navigation. React covers insertion and generated CSS.

| App           | Additional cases                                                | Checks                                                                                                                                                      |
| ------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js       | webpack and Turbopack, plus a page-only CSS import with webpack | Client and Server Components, Link navigation, edits and Undo. The separate CSS case precompiles the details route and checks insertion after a round trip. |
| Nuxt          | `app/`, `src/`, project root                                    | Overview and details, separate stylesheets, Undo, and conflicts on Back                                                                                     |
| SolidStart    | JSX and TSX                                                     | Hydration, client navigation, layer operations, CSS and Undo                                                                                                |
| Astro Islands | React, Vue, Svelte and Solid                                    | Child selection, text save and Undo after `client:load`. Vue, Svelte and Solid also check `client:visible`.                                                 |

The route checks [compare document identity](../scripts/dashboard/document.mjs) so a full reload fails the client navigation check. The additional job excludes custom bases, alternate route layouts, Island styling and other hydration directives.

### Manual Safari check

On macOS 27.2.1 (26B131), Safari 27.2 (22625.2.8.11.9) refused the WebDriver session because remote automation was disabled. No Safari editing result is available. A Playwright WebKit result does not establish one.

1. After building, run `vp run test:dashboard --manual vue`. Open the printed editor URL in Safari. The command also prints the temporary application directory. Keep the terminal open.
2. Select プロジェクト概要 in Layers. Check the source filename, change the text and apply. Check the file and preview, then undo. In Staged mode add a class in style.css, set Width to 240px and review both files. Apply, check the rendered width, then undo.
3. Insert a frame inside the header. Drag the heading into the frame using the layer grip. Check the parent and source after the move and both Undo steps. Press Enter in the terminal to stop the servers and discard the copy.
4. Repeat with `svelte`, `astro` and `solid`. For `react`, check the inserted span and CSS. For `sveltekit`, follow Details in Preview, edit the page heading separately from the layout, undo and go back. Record OS, Safari version, app, action, visible result and actual file changes.

## Version checks

The package declares Node.js >=24.11.0. The dashboard lockfile pins exact application dependencies. The checkout uses @babel/parser 8.1.9, @vue/compiler-sfc 3.5.46, Svelte 5.57.2 and @astrojs/compiler 4.0.0 for source operations. The example applications use their own compilers. The regular suite uses Node.js 24.24.0, pnpm 12.25.1 and Chromium 159.0.8154.6.

```sh
vp env exec --node 24.11.0 node scripts/dashboard-acceptance.mjs --compat
vp env exec --node 26.15.1 node scripts/dashboard-acceptance.mjs --compat-vite8
```

Append one name, such as `vue` or `next`, to repeat that application. The install step uses the frozen [workspace resolution](../scripts/dashboard/pnpm-lock.yaml). Checks report setup, server startup and browser errors separately. Each combination checks startup, source position, selection, heading save, live update, Undo and restored files. These smoke checks use the built editor and omit production builds. See the regular suite for style and structure coverage.

| Application                     | Baseline                                            | Newer runtime                        |
| ------------------------------- | --------------------------------------------------- | ------------------------------------ |
| React 19.3.1                    | Vite 6.4.6, built-in JSX                            | Vite 8.4.6, built-in JSX             |
| Vue 3.5.48, compiler-sfc 3.5.48 | Vite 6.4.6, plugin-vue 5.2.4                        | Vite 8.4.6, plugin-vue 6.1.2         |
| Svelte 5.57.2                   | Vite 6.4.6, vite-plugin-svelte 5.1.1                | Vite 8.4.6, vite-plugin-svelte 7.4.0 |
| Solid 1.9.21                    | Vite 6.4.6, vite-plugin-solid 2.11.17               | Vite 8.4.6, same plugin              |
| Astro 7.5.1                     | Vite 8.4.6, compiler-rs 0.6.0                       | Same                                 |
| Next.js 16.5.1, React 19.3.1    | Bundled SWC, webpack and Turbopack separately       | Same                                 |
| Nuxt 4.7.1, Vue 3.5.48          | Vite 8.4.6, plugin-vue 6.1.2, Nitro 2.14.0          | Same                                 |
| SvelteKit 2.70.4, Svelte 5.57.2 | Vite 7.3.8, vite-plugin-svelte 6.2.4                | Same                                 |
| SolidStart 2.2.6, Solid 1.9.21  | Vite 8.4.6, vite-plugin-solid 2.11.17, router 1.0.3 | Same                                 |

On 2026-12-29 both Node.js 24.11.0 with the baseline column and 26.15.1 with the newer column passed all ten checks locally in Chromium. Next.js counts twice. For the local 24.11.0 run the direct runtime download failed, so the runner used the same Node version from node-bin-darwin-arm64. No CI result is implied.

The runtime changes apply to the dashboard runner, CLI and development server. CI builds the editor with the repository's Node 24 setup. These checks do not establish support for every release in a major version or for all cross-products of plugins and runtimes.

## React with Rspack and Rsbuild

After `vp run build` and `vp exec playwright install chromium`, run `vp run test:bundlers` or append `rspack` or `rsbuild` to select one. The [locked fixtures](../scripts/dashboard/bundlers/compiler.mjs) use React 19.3.1, a separate CLI editor and loopback development servers. They are manual configurations. Automatic setup, SSR and other syntaxes remain unverified.

| Compiler       | Development integration                                                                        | Chromium result                                 |
| -------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Rspack 2.3.7   | dev-server 2.2.5, plugin-react-refresh 2.0.4, react-refresh 0.19.0, built-in SWC and CSS rules | Text, new class, CSS width, Undo and HMR passed |
| Rsbuild 2.3.10 | plugin-react 2.1.1 and tools.rspack                                                            | Text, new class, CSS width, Undo and HMR passed |

Both register the existing `tenaoshi/next-loader` as a development pre-loader restricted to the app's src before JSX compilation. It verifies the on-disk source. Generated output under dist is excluded. The check looks up the original heading by line and column, verifies the file digest and original source in the development source map, then reviews the two-file change and checks Undo without a new document. It does not validate every mapping segment. Rspack needs an explicit loopback WebSocket endpoint and allowed host for this proxy setup. Without that host the server rejected the HMR connection. Both production builds omit the loader and pass the editor marker scan.
