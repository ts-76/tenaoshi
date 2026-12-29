# Comparing the dashboard across frameworks

From the repository root, use Node.js 24 and the project's Vite+ setup.

```sh
vp install --frozen-lockfile
vp run build
vp exec playwright install chromium
vp run test:dashboard
```

Pass one or more names from the table to limit the run, e.g. `vp run test:dashboard vue nuxt`.
CI runs one job per Vite or Astro setup, including `astro-react`. Use the job name with
`vp run test:dashboard` to reproduce a failure. The other hosts remain opt-in.
The browser shards and packed consumer checks run independently.

Each run creates a temporary pnpm workspace with its own [frozen lockfile](../scripts/dashboard/pnpm-lock.yaml).
Only selected apps are installed. The runner copies the [shared sources](../scripts/dashboard/shared)
into each app and resolves Tenaoshi's public plugin and loader exports from the checkout's build.
Rebuild after changing Tenaoshi. The runner starts one app at a time on loopback, uses a fresh
Chromium context for each, stops its servers, and removes the workspace on exit. A failing
configuration reports its name and makes the command fail even if later configurations pass.

## Current coverage

These checks use the built checkout through `tenaoshi/vite-plugin`. The standalone Vite CI fixtures use
6.4.6. Chromium runs in English at 1560 × 960. Each CI configuration checks `doctor` and
scans production HTML, CSS and JS for editor markers before starting the development server.
`vp run test:consumer` separately installs a packed tarball and exercises the public plugin
on all six source formats. Its transform checks do not run the six framework dev servers.

| Setup                                                 | Stamp and select         | Text       | Class and style                | Structure            | Preview update                        | Undo            |
| ----------------------------------------------------- | ------------------------ | ---------- | ------------------------------ | -------------------- | ------------------------------------- | --------------- |
| `react` 19.3.1                                        | Heading                  | Save       | Generated `className` + CSS    | Insert span          | Yes                                   | Both edits      |
| `vue` 3.5.48, plugin 5.2.4                            | Heading and shared row   | Static     | Transaction tests              | Static insertion     | Selection restored in mixed SFC       | Both edits      |
| `svelte` 5.57.2, plugin 5.1.1                         | Heading and shared row   | Static     | Transaction tests              | Static insertion     | Selection restored in mixed component | Both edits      |
| `astro` 7.5.1                                         | Heading                  | Static     | Transaction tests              | Static insertion     | Yes                                   | Both edits      |
| `astro-react` 7.5.1, integration 7.1.11, React 19.3.1 | Host and hydrated button | Both files | Host transaction tests         | Host only            | Host and Island                       | All three edits |
| `solid` 1.9.21, plugin 2.11.17                        | Heading and shared row   | Static     | Generated `class` + width edit | In-flow text only    | JSX and TSX                           | All three edits |
| `html`                                                | Heading                  | Static     | Transaction tests              | Refused on this page | Text                                  | Text            |

“Transaction tests” exercise source writes and restoration separately from the browser.
The dashboard has no browser style-save assertion for those cells. See [template tests](TEMPLATE-EDITING.md).
Preview checks wait for the live DOM to reflect saved source, including hosts that reload the page.
A `configured` diagnosis alone says nothing about editability.

- Run `vp run test:dashboard solid react`. Both Solid variants insert `class="overview-span"`,
  apply the class in the DOM, resize the layer from 120px to 157px through the stylesheet and
  undo the resize and insertion separately. React must emit `className`. Run
  `vp test src/__tests__/source-adapters.test.ts` for mixed runtimes and refused writes to
  signal-driven classes, `classList`, spreads and descendants of `For` or `Show`.
- Run `vp run test:dashboard astro astro-react`. The mixed fixture inserts a `client:load`
  button alongside a static header and a mapped list. The test clicks the hydrated button,
  checks a single bridge and compares changes to `src/pages/index.astro` and `src/Favorite.jsx`
  separately. Other Island runtimes and hydration directives are unverified.
- Run `vp run test:dashboard html`. The table and script allow a heading edit but rule out
  structural changes on this page. The runner checks the refusal, files and disabled Undo.

## Original baseline

Tenaoshi built from `6be7157` on macOS, Node.js 24.24.0, pnpm 12.25.1 and Playwright 1.65.1 with Chromium.
The results describe the checked-in [fixture configurations](../scripts/dashboard/apps).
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
Vue, Svelte and Solid. In Preview it filters the list to one project, then
switches back to Select and checks the shared-source warning and Delete
protection. It requires unchanged files and a disabled Undo button before
selecting the static heading.

## Same-component checks

`vp run test:dashboard vue svelte` runs the separate-header baseline and
then copies the header into the main component in each temporary app.
The same file contains the filters, repeated rows and a scoped style.
The runner requires the heading and the inserted child to be selected
after their respective hot updates. It also checks the scoped style and
compares all fixture files after each save and Undo. Class, Tailwind style,
reordering, moving and deletion in these mixed components are covered by
`src/__tests__/template-scope.test.ts` at the transaction level.

## Limits

- The baseline uses separate Vue, Svelte and Astro headers. HTML keeps its table and script in the same document, outside the [static structure subset](TEMPLATE-EDITING.md#static-structure-editing).
- Next.js uses the [webpack example](../examples/next-app) and directly imports the stylesheet from the header component in the baseline. The runner now repeats the checks with only the page importing CSS, navigating to a second route and back before each edit. Nuxt aligns the Vite and CLI roots with `srcDir: '.'`. Next.js, Nuxt and SvelteKit use the separate editor CLI.
- Individual repeated-row edits are refused for detected loops. Custom render helpers, other source roots, Turbopack, production output of the separate CLI hosts and browsers other than Chromium are unverified by this comparison.
