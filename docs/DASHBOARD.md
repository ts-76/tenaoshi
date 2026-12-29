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
Chromium context for each, stops its servers, and removes the workspace on exit. A failing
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
| `next` 16.5.1 App Router, React 19.3.1                | Client and Server        | Both       | Generated `className` + width  | Insert span          | webpack and Turbopack                 | All edits  |
| `nuxt` 4.7.1, Vue 3.5.48, Vite 8.4.6, Nitro 2.14.0    | Three roots              | Static     | New class + CSS on both routes | Static insertion     | SSR, hydration and routing            | All edits  |
| `sveltekit` 2.70.4, Svelte 5.57.2, Vite 7.3.8         | Layout and two pages     | Static     | Plain CSS width                | Static insertion     | SSR, hydration and routing            | All edits  |

Run `vp run test:dashboard vue svelte astro astro-react html` to check static heading styles.
In Staged mode, choose **New class in style.css** and set Width to 240px. Review both
the template and stylesheet before applying. Select the new rule, change Width to
315px and check that only the stylesheet changes. The [test](../scripts/dashboard/template-styles.mjs)
checks selection, computed width, the authored class and the exact files after both
saves and both Undo steps. Generated scoping classes stay out of the source.
These checks cover ordinary CSS. Edits inside scoped style blocks and Island styles
are unverified. See [template limits](TEMPLATE-EDITING.md).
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
  separately. Other Island runtimes and hydration directives are unverified.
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
The app entry points remain JSX. Coverage is limited to the default
`src/routes/` tree and local SSR. SolidStart 1, other
router versions, custom roots, deployment adapters and server functions
are unverified.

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
- The SSR fixtures use local development servers with the default URL base. Custom router bases, alternative server engines, custom private directories and deployment adapters are unverified. Nuxt and SvelteKit production builds are outside these checks.
- Individual repeated-row edits are refused for detected loops. Custom render helpers, other source roots and browsers other than Chromium are unverified by this comparison.
