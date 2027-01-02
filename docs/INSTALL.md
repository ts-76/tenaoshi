# Install Tenaoshi

[日本語](INSTALL.ja.md)

Use Node.js 24.11 or later and pnpm 12. For an existing app, install [Tenaoshi from npm](https://www.npmjs.com/package/tenaoshi) in the app directory.

```sh
pnpm add -D tenaoshi
```

If pnpm blocks the esbuild script, see [first install and recovery](#err_pnpm_ignored_builds).

Continue with [Vite or Astro](#add-to-an-existing-app) or [Next.js App Router](#nextjs-app-router). To try the sample instead, start with the steps below.

## Try a first edit

Run the playground from any directory. It installs the [React sample](../examples/first-edit) in a temporary directory and prints its path.

```sh
pnpm dlx tenaoshi playground
```

1. Open the URL after `[Tenaoshi] Editor:`. Choose **Desktop** and **Instant**.
2. Click **First edit** in the preview, set **Width** to `240` and press Enter.
3. Check that `card.css` changes from `180px` to `240px` and `App.jsx` stays unchanged.
4. Choose **Open Live Preview**, then **Open in new tab**. Reload only the new tab and verify the button is still 240px wide.
5. Return to the original editor tab and click **Undo**. Verify that the button in both tabs and the width in `card.css` return to `180px`.
6. Switch to **Mobile** to see the smaller button margin. Open **Tools → Design tokens** and try changing `--button-accent`. Select the button, open **Annotations**, and use **Annotate layer** to create a local draft.

Type `reset` and press Enter in the terminal to discard this sample's edits and drafts. Reopen the editor URL printed after reset. Ctrl+C stops the playground and removes its temporary files.

See [framework support](../README.md#edit-the-canvas) and [contributing](../CONTRIBUTING.md#verify-a-change).

## Your first design system

1. Open **Tools → Design system → Setup wizard → Generate suggestions**.
2. The default threshold is two uses. If there are no suggestions, try **Include values used once** when available, **Start from a brand color**, or **Import existing tokens**.
3. Review the suggestions, choose **Add to draft**, then **Save draft**. For CSS, use **Export → Download file**. Saving and downloading leave your source unchanged.
4. The dashboard shows both the saved token count and registered references. Choose **Review replacements** to select targets, then **Review changes** to inspect the diff. **Apply changes** edits the source. Use **Undo** to revert that edit. If no replacements are available, choose **Check migration eligibility**.

For the CLI, see the [standalone quick start](../packages/token-discovery/README.md#quick-start). Create a draft with `pnpm exec tenaoshi-design init src --out design-system.json`. Use a new file name each time.

## Interactive setup

Run `pnpm dlx tenaoshi init` in the app or workspace. In a workspace with several supported apps, select the app to edit. The command shows the dependency addition and, for supported static configs, the configuration diff before asking you to apply them.

Automatic dependency installation supports pnpm and npm. For Yarn, Bun and dynamic configuration, follow the manual steps the command prints. Init leaves skill installation and MCP setup optional. On failure it restores its own unchanged manifest, lockfile and configuration edits. If another process changed a file during installation, init reports the file and preserves its current contents.

## Check the app before starting

Run `pnpm exec tenaoshi doctor` in the installed app. Before installation, run
`node dist/cli.js doctor ../my-app` from the built Tenaoshi checkout.
The check reads the manifest and standard config files without evaluating
project code, installing skills, starting a server or writing files.

- `configured` (exit 0) means Tenaoshi and the dev server resolve and a static Vite or Astro plugin list starts with one direct `tenaoshiSourceStamping()` call. Run the first edit to verify the live app.
- `missing` means you should check the app directory, installed dependencies or plugin setup as indicated.
- `unsupported` means no supported project was detected here. Check the app directory inside a workspace. Next.js needs the App Router.
- `review` means the CLI needs a manual check. Inspect aliased or wrapped plugins, options, custom configs and Next.js settings before changing them.

The last three results exit with code 1. A custom setup can work even when
the check cannot confirm it. Avoid registering the plugin twice.

For a running editor, open **Tools → Project Health → Diagnostic report** to preview the
JSON for an issue report. Clear any sections you want to leave out, then copy
the JSON or save it locally. The report includes selected environment and
connection details, diagnostic states, error codes and the duration of the most
recent check. Copying and saving happen in the browser.

## Update an installed app

Run these commands with a Tenaoshi CLI that includes `update`. In an npm project, use
`npm exec --no -- tenaoshi` in place of `pnpm exec tenaoshi`.

```sh
pnpm exec tenaoshi update --check
pnpm exec tenaoshi update --dry-run
pnpm exec tenaoshi update --to 1.2.3
```

`--check` shows the installed version and npm latest. `--dry-run` shows the target app,
dependency change, lockfile and commands. Both leave project files and dependencies untouched.
Run from the target app or pass its directory as the first argument when several workspace apps
declare Tenaoshi. Omit `--to` to choose npm latest. An exact published version also lets you opt
into a prerelease or select an older release.

Apply and rollback support npm projects with `package-lock.json` and pnpm projects with a shared
`pnpm-lock.yaml`. Commit the workspace manifests, workspace definition, and shared lockfile
before applying. After you approve, Tenaoshi resolves the new lockfile in a temporary directory,
checks the selected release against public npm integrity metadata, rechecks the project files,
and installs from the approved manifest and lockfile with lifecycle scripts disabled. The install
refreshes workspace dependencies. Local dependencies, shrinkwrap, and package-manager hooks
require manual updates.

After applying, run the printed `doctor` command and restart the app and any separate editor
process. To restore the prior manifest and lockfile, use the printed `update . --rollback <id>`
command from the same app with a CLI that includes `update`. If the target release has an older
CLI, invoke a CLI that supports rollback using its absolute path. Rollback asks for confirmation
and checks both files against the update receipt before reinstalling and verifying the restored version.

On install failure, Tenaoshi restores the project files it can still identify as its own changes.
If a file changed externally, compare it with the printed recovery copies before merging changes.
Use the printed frozen install command to repair the dependency directory after the manifest and
lockfile agree. Recovery copies live in the current Git worktree's metadata directory.

## Preview a Vite or Astro setup

After installing Tenaoshi, check that `pnpm exec tenaoshi --help` lists `setup`. If your version lacks this command, use the manual steps below. From the app directory, run:

```sh
pnpm exec tenaoshi setup
```

Review the import and plugin list in the diff. To accept it, copy the entire printed command (`pnpm exec tenaoshi setup --apply <hash>`). Then run `pnpm exec tenaoshi doctor`, start `pnpm run dev`, open the Editor URL and select an element in the preview.

Only the apply command writes the config. It checks the reviewed file again and leaves dependencies alone. If the file changed, preview again. An existing registration needs no edit. Use one static ESM config with a literal default export or a direct `defineConfig` call.

- React + Vite accepts a literal plugin list with direct React plugin calls or no list.
- Vue, Svelte and Solid + Vite require the matching plugin dependency and exactly one direct call without arguments, such as `vue()`, `svelte()` or `solid()`.
- Astro uses `vite.plugins` in astro.config and can create the list or the nested object. Keep configurations with integrations manual.

For the latter four frameworks, use literal settings and no custom root. Only direct calls without arguments to the default imports from `@tailwindcss/vite` and `vite-tsconfig-paths` are recognized as extra plugins. For dynamic options, duplicates, mixed frameworks or multiple files, check the active config manually and rerun `doctor`. Maintainers can reproduce cancellation, review, application, a second run, build and editing with `vp run test:dashboard --setup`.

## Framework setup preview

In a development build with framework setup support, run `pnpm exec tenaoshi setup` in the app directory. Inspect every proposed file, then run the printed `setup --apply <hash>` command. You can also use `init` to review the dependency and setup together. The CLI reads the sources without executing the config. If an input changes, review again. Run the development server and `pnpm exec tenaoshi <app-port>` separately. The doctor result can still be `review` after setup. Check the actual preview before adding anything else.

| Framework          | Layout checked by the generator                                                                                                                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js App Router | One server layout in `app` or `src/app` with explicit HTML and body. Use a direct object export in next.config.js, .mjs or .ts. Custom webpack callbacks or overlapping Turbopack rules need manual setup. |
| Nuxt 4             | Default app directory or literal `srcDir` of `app`, `src` or `.` with app.vue or pages/index.vue. The dev config registers a client plugin under the selected root.                                        |
| SvelteKit          | Standard src tree, direct `sveltekit()`, plain app.html and one root layout script with `{@render children()}`. A single supported arrow handle can be composed with the development hook.                 |
| SolidStart 2       | Default src or a literal appRoot with a Router using a Layout function, and a StartServer document in entry-server.                                                                                        |

For wrappers, conflicting integrations or custom file layouts follow the manual instructions below. The [dashboard checks](DASHBOARD.md#framework-setup) describe the tested variants.

## Next.js App Router

Run these commands from the Tenaoshi repository root. Tested locally with Next.js 16.5.1, React 19.3.1 and Node.js 24.

```sh
cp -R examples/next-app ../tenaoshi-next
cd ../tenaoshi-next
pnpm add -D tenaoshi
pnpm run dev
```

In another terminal in the same app directory run `pnpm run editor`. If Next started on a different port, pass it explicitly, for example `pnpm exec tenaoshi 3001`. Open http://127.0.0.1:7777 and select **First Next edit**. Change **Properties → Text content**, click **Apply text** and check both the preview and `app/page.jsx`. Click **Undo** to restore both. Stop both servers with Ctrl+C.

### Existing Next.js apps

If needed, run `pnpm add -D tenaoshi` in the app directory. Merge the corresponding development rule for [Turbopack or webpack](../examples/next-app/next.config.js) into your config. Add the development attribute from the [root layout](../examples/next-app/app/layout.jsx) together with [PreviewReady](../examples/next-app/app/preview-ready.jsx). The editor waits for the client effect before touching the hydrated page. Adding only the attribute leaves it waiting.

Start `pnpm exec next dev --turbopack` (`pnpm run dev:turbo` in the example) and confirm that the Next.js banner says `Turbopack`. For webpack use `pnpm exec next dev --webpack` (`pnpm run dev`). Run `pnpm exec tenaoshi 3000` in another terminal, using the actual app port. No Vite plugin is needed. Keep the rule development-only. If another loader changes JSX first or your Turbopack version lacks the required rule conditions, use the webpack setup. The loader stamps host elements with coordinates and a hash when JSX matches the original file. Component calls are skipped. If the source location or content cannot be verified, reload and reselect before editing.

For layer insertion, import one stylesheet directly in the component. A static App Router page can also import the only global CSS file if Tenaoshi can trace relative imports and re-exports from that page to the selected component. Ambiguous page imports block insertion. Files under `_next/static` are generated output and cannot receive edits.

## Nuxt and SvelteKit

Install `tenaoshi` as a development dependency in the app. Preserve your existing options and register the plugin once. Use `pnpm exec tenaoshi doctor` for the manual checks. Run `pnpm run dev` and, from the same app root in a second terminal, `pnpm exec tenaoshi <app-port>`. Substitute the port printed by the app. Open the editor URL printed by the CLI. These examples use the isolated local preview at the app's real route.

- **Nuxt** — In [nuxt.config.mjs](../scripts/dashboard/apps/nuxt/nuxt.config.mjs), add `tenaoshiSourceStamping({ editor: false, projectRoot: fileURLToPath(new URL('.', import.meta.url)) })` first in `vite.plugins`. Import `fileURLToPath` from `node:url` and `tenaoshiSourceStamping` from `tenaoshi/vite-plugin`. The absolute project root must contain the Vite root and match the CLI directory. Keep `srcDir` unchanged. Merge the development-only `data-tenaoshi-defer` attribute into `app.head.htmlAttrs` and put the [mounted hook](../scripts/dashboard/apps/nuxt/app/plugins/tenaoshi.client.js) in `<srcDir>/plugins/`. Nitro serves the app without an additional plugin.
- **SvelteKit** — Add `tenaoshiSourceStamping({ editor: false })` before `sveltekit()` in [Vite](../scripts/dashboard/apps/sveltekit/vite.config.mjs). Pair the development-only `data-tenaoshi-defer` attribute from [hooks.server.js](../scripts/dashboard/apps/sveltekit/src/hooks.server.js) with the development hooks from the [root layout](../scripts/dashboard/apps/sveltekit/src/routes/+layout.svelte). Merge only the imports and hooks into an existing layout. The first navigation enables editing after hydration. Later navigations drop the previous selection and refresh Layers. Keep the deployment adapter unchanged. Generated files, `+server` routes, `*.server.*` and `lib/server/` are outside editing scope.

Select a static heading, edit it and undo. Follow a link in Preview, switch back to Select and check the source file before editing again. See the [versioned Chromium coverage](DASHBOARD.md#current-coverage). The same [static template limits](TEMPLATE-EDITING.md) apply as in Vue and Svelte.

## SolidStart 2.2.6

For a local Vite 8.4.6 SSR app with Solid 1.9.21 and `@solidjs/router` 1.0.3, put
`tenaoshiSourceStamping({ editor: false })` before `solidStart()` in the
[Vite config](../scripts/dashboard/apps/solidstart/vite.config.mjs). SolidStart
already loads the Solid plugin. Merge the development-only HTML attribute
from [entry-server.jsx](../scripts/dashboard/apps/solidstart/src/entry-server.jsx)
and the matching [router hooks](../scripts/dashboard/apps/solidstart/src/app.jsx)
into your existing layout.

Check `pnpm exec tenaoshi doctor`, then run `pnpm exec vite` and
`pnpm exec tenaoshi <app-port>` in separate terminals at the app root.
Open the CLI's editor URL. [Verified operations and limits](DASHBOARD.md#solidstart-226)
cover static JSX and TSX headings on the initial page and a client-side route.

## Add to an existing app

If needed, run `pnpm add -D tenaoshi` in the app directory. Add `tenaoshiSourceStamping()` before the existing framework plugins.

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  plugins: [tenaoshiSourceStamping() /* existing plugins */],
});
```

Keep your existing imports and options. Use these manual steps for static HTML or when the setup preview is unavailable.

| App      | Example framework import                                | `plugins`                              |
| -------- | ------------------------------------------------------- | -------------------------------------- |
| React    | `import react from '@vitejs/plugin-react'`              | `[tenaoshiSourceStamping(), react()]`  |
| Vue      | `import vue from '@vitejs/plugin-vue'`                  | `[tenaoshiSourceStamping(), vue()]`    |
| Svelte 5 | `import { svelte } from '@sveltejs/vite-plugin-svelte'` | `[tenaoshiSourceStamping(), svelte()]` |
| Solid    | `import solid from 'vite-plugin-solid'`                 | `[tenaoshiSourceStamping(), solid()]`  |
| HTML     | —                                                       | `[tenaoshiSourceStamping()]`           |

The React sample uses Vite’s built-in JSX transform and needs no `react()` call. For mixed React and Solid, put `/** @jsxImportSource solid-js */` or `/** @jsxImportSource react */` at the top of each JSX or TSX file. Set a default in `tenaoshi.config.json` with `{"jsxFramework":"solid"}` or `{"jsxFramework":"react"}`. A file directive takes priority. A root tsconfig alone cannot authorize Solid edits in a mixed project.

In Astro, add it to `vite.plugins` in `astro.config.mjs`.

```js
import { defineConfig } from 'astro/config';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  vite: { plugins: [tenaoshiSourceStamping()] },
});
```

Run `pnpm exec tenaoshi doctor`. For `review`, check the active config for a single registration at the start of the array and verify the JSX settings in mixed projects. After startup, edit a static heading, check its source and preview, then undo. See [dashboard coverage](DASHBOARD.md#current-coverage).

Start the development server and open the URL printed after `[Tenaoshi] Editor:`. The usual Vite address is `http://127.0.0.1:5173/__tenaoshi/`. In the default local setup, the editor uses a loopback IP and the preview uses `localhost` so they have separate browser origins. The plugin runs during development. Add the generated `tenaoshi-components.json` index to `.gitignore` if you want to keep it local.

In Vue, Nuxt, Svelte, Astro and static HTML, select a static heading and choose **New class in style.css** if the project loads that stylesheet. In Staged mode, review the class and CSS rule together. To resize the heading later, choose that rule and verify that only the CSS changes. The dashboard covers ordinary external CSS, including separate stylesheets on the Nuxt board and details page. For [scoped component CSS](DASHBOARD.md#component-styles) in Vue, Svelte or Astro, choose the existing rule in the component file. For [Astro Islands](DASHBOARD.md#islands), wait for hydration and review the child file and external CSS together.

In Solid and SolidStart, add frames and text in normal flow. Reorder siblings, move a child to a different parent or delete it within the same static JSX subtree. Positioned insertion and moves across components or dynamic expressions are outside this scope.

In the [Next.js, Nuxt and SvelteKit dashboards](DASHBOARD.md#separate-editor-and-ssr),
Chromium also checks reordering, moving a heading to another parent, deletion
and Undo on both pages. Keep the edits within one static subtree in one file.

### Additional checks on the development branch

The [page navigation checks](PROJECT-CHECKS.md#route-regressions) use Chromium 159.
On each page, review one change at a time in Staged mode and check the original file after Undo.

| Tested app                                                               | Verified across two pages                                                                                        | Limits                                                                                                                 |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Vue 3.5.48, Vue Router 5.7.7, Vite 8.4.6                                 | Edit text in single-root and fragment pages                                                                      | Select the native element inside the page. Router components receive no injected source attributes.                    |
| Solid 1.9.21, TanStack Router 1.171.1, router plugin 1.170.3, Vite 8.4.6 | Edit text and CSS width with automatic splitting on or off                                                       | Tested with TSX in `src/routes`. Custom directories and split groups are unverified.                                   |
| Astro 7.5.1                                                              | Edit literal text passed to a single static default slot and resize via an explicitly selected external CSS rule | Use a dedicated class with an existing width. Repeated or dynamic slots and structural edits across slots are blocked. |

- **Bindings and repeated rows**. Vue and Svelte support a literal beside an interpolation and a reviewed literal passed through a single static default outlet. Astro and Solid also support one literal beside a simple frontmatter constant or signal getter respectively. Keep dynamic class and style expressions in source. The [keyed Vue, Svelte, React, Astro and Solid examples](DASHBOARD.md#one-row) support a single data edit in Staged mode. Other shared rows stay protected.
- **Classes and styles**. The [dynamic examples](DASHBOARD.md#dynamic-bindings) cover Vue, Svelte, Astro and Solid. Add a fixed class when the dynamic names are known and distinct. Beside a conditional color, edit an independent external width or height. Dynamic dimensions and ambiguous rules stay protected. Use **New class** for a dedicated selector. Choose **Shared** deliberately to target a common class.
- **Existing apps**. The [public starter checks](DASHBOARD.md#public-starters) used packed Tenaoshi with Vue, Svelte, Solid and Astro. Text, class, CSS and Undo passed. Heading deletion was allowed only in the Solid example.
- **Astro**. Register the appropriate Astro integration and the Vite plugin once. Wait for the child to initialize before selecting it. [Island checks](DASHBOARD.md#islands) cover React, Vue, Svelte and Solid with load, visible, idle, media and only. Verify the source file before applying. Moving across an Island is refused.
- **Routing**. Append `?previewPath=/board` to the isolated CLI editor URL for Next.js and SvelteKit or `?previewPath=/board/` for Nuxt and SolidStart. Match the [app base and source layout](DASHBOARD.md#routes-and-production). For SolidStart with `appRoot: 'client'`, also set `solidStartAppRoot: 'client'` on the stamping plugin. The local production checks cover Nitro node-server and SvelteKit adapter-node only.
- **Environment**. On 2026-12-29 Firefox 159.0 and Playwright WebKit 27.2 each passed [nine baseline and twelve additional dashboard cases](DASHBOARD.md#browser-checks) including SSR routes and Astro Islands. Safari remains unverified. Chromium passed ten [smoke checks](DASHBOARD.md#version-checks) on each of Node.js 24.11.0 and 26.15.1, with different Vite versions.

## Separate editor process

With the dev server running, run `pnpm exec tenaoshi` from the app directory. This starts the editor on `http://127.0.0.1:7777` by default and proxies the app. It tries the configured app port and then common local ports. Use `pnpm exec tenaoshi 4321` to select an app port explicitly. Set `PORT` to change the editor port. Use `tenaoshiSourceStamping({ editor: false })` to keep source stamping and disable the editor on the Vite server.

Both entry points read project settings from `tenaoshi.config.json` or a default export in `tenaoshi.config.ts`, `tenaoshi.config.js` or `tenaoshi.config.mjs`. The CLI uses `port` and `targetPort`. The editor uses settings such as `defaultViewport`.

If the preview is blank, check that the app URL works directly. If you can select elements but the editor cannot locate their source, check that the dev server loaded the plugin and restart it after changing the config. If a source change makes a selection stale, select the element again.

## Coding agents

Run `pnpm exec tenaoshi install-skills` to install the bundled [editing](../skills/tenaoshi/SKILL.md), [setup](../skills/tenaoshi-setup/SKILL.md) and [component registry](../skills/tenaoshi-component-segregator/SKILL.md) skills. The installer uses `.agents/skills/` by default and also copies to `.claude/skills/` when it detects Claude Code. Use `--agent agents`, `--agent claude` or `--agent all` to choose.

In the editor, **AI** in the top bar shows the connection state, setup commands for your client and requests you can copy. It lists results that wait for your review.

To connect an MCP client, supply a value for `TENAOSHI_MCP_TOKEN` in the environment of the editor process. Configure the client for HTTP at the editor origin plus `/__tenaoshi/mcp`, with that value as its bearer token. Use **Copy agent prompt** in **Annotations** to queue the selected notes and copy their request.

### Read the active preview

Enable **Annotations → Share with MCP** in one editor tab. Sharing starts off and continues when you switch panels. All clients with the MCP token can read the shared preview. Turn sharing off or close the tab to stop. Reads fail if no editor or multiple editors are sharing.

- Ask “What's selected?” with `get_editor_context`. It returns pending batch summaries even when sharing is `off` or `multiple` (then `preview` is null). With one shared tab, `preview` includes the viewport, selection, revision and primary inspection. Drafts and screenshots are excluded.
- Select 2–20 layers and ask “How do these buttons differ?” Pass `preview.revision` to `compare_selected_styles`. It compares text and background colors, font size, row and column gaps, margins and padding. Only differing rows appear, with values in `selectedIds` order starting with the baseline. Refresh context if the selection changes.
- Call `get_selection` for the active viewport dimensions, selected IDs and primary `instanceId` (null if unselected). Pass its `revision` and primary `instanceId` to `inspect_element` for the file name, source coordinates, bounds and selected layout and typography properties. Refresh the selection on a stale revision.
- Pass the latest `revision`, primary `instanceId` and a supported CSS longhand such as `padding-left` to `inspect_css_property`. It returns the live computed value and matching author declarations with selectors, file names, conditions and priority reasons. `winnerIndex` is a zero-based index into `candidates` or null. When `uncertain` is true, do not infer a winner. See the tool schema for allowed properties.
- `get_tree` returns up to 300 layer tags and parent IDs. These metadata tools omit page text, input values, query strings and fragments.
- For an image, choose **Capture board** in Chromium with Region Capture support and select this editor tab. Review the visible board crop for sensitive content, including form fields and overlays. **Share image** allows `capture_screenshot` with the current `revision` to retrieve that JPEG for up to 60 seconds from capture. There is no automatic redaction. Clients may retain images already retrieved.

### Check MCP activity

Open **Annotations → MCP activity** to see how many tabs share the preview and when the server last received an authenticated tool call. This timestamp does not indicate an active connection. It resets on server restart. The activity tracker stores only that timestamp in memory, without credentials or arguments.

Find a submitted request by the first eight characters of its batch ID. Once all items have results, **Review pending proposal** opens the existing diff if any changes still await approval. Drafts stay out of this list.

### Confirm the scope of a CSS proposal

If the intended scope is unclear, call `confirm_edit_scope` for an open, submitted JSX annotation. Pass `batchId`, `annotationId` and the exact `file`, `selector` and `media` from one unique `read_annotation_styles` rule. Use `null` for base styles.

MCP 2026-07-28 clients advertising form elicitation can ask whether to isolate the selected element (`selected`) or target every match of the rule (`shared`). Resume with the same arguments and the single-use request state within ten minutes. Check the target label and annotation text before choosing. A decline or cancellation returned by the form automatically marks only that annotation as `needs_review` with the reason. For `manual`, ask in chat and wait. If the user declines or cancels in chat, call `report_annotation_results` with `needs_review`, a reason and no changes for that annotation. Continue processing other requests. A choice only guides the proposal. Review and approve the diff in the editor before applying it.

To check what happened with your client, run `confirm_edit_scope` there and ask the agent for the `elicitationCheck` value from its tool result. In the same project, rerun `tenaoshi mcp doctor` with the same client, scope and editor URL, adding `--elicitation-check <id>` within ten minutes. The running editor reports whether the tool asked the client to confirm the scope in chat or received a form response. Check the client window to see whether it displayed the chat question or the form. Without a matching result, doctor displays `unverified`. The check records only the outcome in memory and expires when the editor restarts.

The Tools, Resources and Prompts counts come from the diagnostic client. Reload the project in your own client, approve the workspace or server if prompted and check the client’s tool list. Check whether you can invoke `inspect_selection` from the client’s prompt picker. Claude Code documents MCP prompt commands. The VS Code Copilot harness reads native project settings from `.mcp.json` and omits the editor’s MCP prompt picker. [Claude Code prompts](https://code.claude.com/docs/en/mcp#use-mcp-prompts-as-commands) · [VS Code Copilot MCP integration](https://code.visualstudio.com/api/extension-guides/ai/mcp#prompts)

### Check horizontal overflow at several widths

Call `diagnose_responsive` with the current `revision` from `get_selection` and `widths` such as `[320, 768, 1280]`. Choose 2–4 distinct integers from 240 to 4096 CSS px. While sharing, the editor loads temporary copies of the current page at the board height, including its query and fragment. The app runs again in each frame. Unsaved interactions may differ from the active board.

Each result reports page-level horizontal overflow in CSS pixels. To allow time for initial data to render, each frame samples once about 2.5 seconds after navigation, after load and font readiness. `measuredAtMs` gives the actual elapsed milliseconds at measurement. Content rendered later can change the result. Zero does not rule out clipped content inside individual containers. A null value indicates an unavailable measurement with a reason such as timeout or navigation. Stop sharing to cancel.

### Search for reusable styles and components

Call `search_design_tokens` with `{"query":"#abcdef"}` to find tokens by name or value and inspect their definition scope. Call `search_components` with `{"query":"Card","limit":10}` to find component names and export aliases. Locations are project-relative and one-based. Check props and imports before reuse. A `local` definition is not exported.

Three read-only tools support design system reviews.

- `review_token_candidates` lists repeated values with the recommended next step, its reason and example uses. Filter with `action`, for example `decide`. `propose_token_choices` sends an action, an optional name and a reason per `key` with the same `revision`. Accept or dismiss them in **Design system → Discover**. Source files and the saved draft stay unchanged.
- After saving a draft, page through ambiguous sites with `review_migration_targets` (25 per page). With the same `revision` and `snapshot`, submit up to 200 `choices` with `index`, listed `name` and `reason` to `propose_migration_targets`. Skip uncertain matches. Use **Migrate → Refresh AI suggestions**, select each target and review the diff before applying. Restarting the server or submitting another proposal clears previous suggestions.
- `suggest_design_tokens` accepts `minUses` (default 2) or a `brand` such as `#365acf` for theme generation. Send the returned `revision` and `tokens` to `propose_design_tokens` for review.
- `audit_design_system` returns coverage, health and accessibility findings.
- `list_design_versions` lists saved versions newest first and the current brand names. Use `compare_design_versions` with two saved versions or `compare_design_brands` with two current brand names as `from` and `to`. The read-only comparisons return 25 differences per page with `offset`, count breaking changes across all pages and omit policy details. Restart brand comparisons if the revision changes.
- `list_design_components` returns locations, variants and usage counts. Use `offset` for pages of 25 components or accessibility findings.

Both tools use case-insensitive substring matching. The default limit is 20 (maximum 50). Check `truncated` and `skipped` for partial results. An authenticated client can search project metadata without preview sharing.

### Verify a change after approval

1. Pass the primary `instanceId` and `revision` from `get_selection` to `measure_selection` before editing. Request CSS longhands with `properties`, for example `["color"]`. Rendered bounding box dimensions (`rect-width` and `rect-height`, in px) are always included.
2. After the user applies the change and the preview settles, call `get_selection` again. Pass the fresh IDs, the original `baselineId` and `expected` (for example `{"color":"rgb(171, 205, 239)"}`) to `verify_selection`. Values must match the browser's exact strings. Unspecified measurements must stay unchanged.
3. After Undo, reselect the same element if the selection cleared, refresh the IDs and omit `expected` to check full restoration. A different page, viewport, remounted element or missing value prevents a pass. Only the latest eight baselines are held in the sharing tab. Turning sharing off clears them. Neither tool edits files.

Visual changes are advisory. Contrast uses an sRGB approximation. Colors outside sRGB are clipped to that gamut, so distinct wide-gamut colors can report the same contrast.

### Choose an agent prompt

Use `prompts/list` and `prompts/get` in a compatible MCP client. Fetching a prompt only returns instructions. Running it may start work.

- `inspect_selection` and `compare_styles` guide the agent through inspecting a shared selection. Enable **Share with MCP** in one tab before running either prompt.
- `fix_annotations` starts work on a submitted batch when the agent follows the instructions. `review_changes` checks status and points you to **Review changes** only after all notes finish and an unapplied proposal remains. Before/After is available for supported diffs. Pass the submitted UUID as `batchId` for both. You approve changes in the editor.

### Read project resources

Use `resources/list` to discover the JSON resources. For example, call `resources/read` with `{"uri":"tenaoshi://project"}` to get the project ID, recognized dependencies in the root manifest and supported proposal file types. A missing or unreadable manifest returns `detectedPackages: null`.

- `tenaoshi://annotations` lists the latest 100 submitted batches, newest first, with each note ID and status. Review results remain visible. Drafts and note text are excluded.
- `tenaoshi://selection` and `tenaoshi://layers` appear only when exactly one tab is sharing. Each read checks sharing again. They return the selection with primary inspection and the layer tree respectively. Neither includes screenshots.

### Allow one direct token edit

By default agents submit proposals for review. For one direct change, open **Tools → Design tokens**, select an editable definition and expand **MCP permission**. Grant access for 60 seconds and give the agent the exact displayed label. An authenticated MCP client can call `apply_permitted_token` with that `label` and a compatible `value`. All uses of the definition may change. Choose **Revoke MCP** to cancel or **History** to review and undo a write. The grant expires on disconnect and cannot survive a restart. Permission is independent of preview sharing and does not control the agent’s own filesystem access.

### Propose edits for review

1. Pass the copied batch ID to `begin_annotation_batch` to read the selected notes and viewport dimensions and mark them in progress. Use `list_annotation_batches` only if the ID is missing. For a read-only inspection, use `get_annotation_batch`.
2. Call `read_annotation_styles` with `batchId` and `annotationId` for a selected target. It returns exact class matches from relative CSS and SCSS imports (`./` or `../`), including CSS Modules, cascade layers and one enclosing media condition. The optional `layers` array lists layers from outermost to innermost, with an empty string for an anonymous layer. Before deciding which rule wins, check stylesheet load order and explicit declarations such as `@layer base, overrides;` in the project. The lookup omits these statements. Inspect root-relative imports such as `/card.css` against the configured Vite root and resolve aliases directly in the project. Check `truncated` for the 16 KiB limit. Directly imported Tailwind entries include matching authored CSS. Inspect HTML, Vue, Svelte and Astro templates directly in the project. Dynamic classes, nested selectors and global styles from other files may require separate inspection. If the source moved, refresh and place a new pin. A follow-up retains the original revision. If a fresh pin still reports `STALE_DIGEST`, put `tenaoshiSourceStamping()` before other JSX transforms, restart Vite and repin. If preprocessing must run first, inspect the original source directly and report `needs_review` when you cannot verify the target.
3. Use `read_annotation_source` only for files needed for the edit. This returns the full file and digest for JS, JSX, TS, TSX, CSS and HTML. **SCSS is inspection-only.** Only matching rules are available via `read_annotation_styles`. The MCP tools cannot read a full SCSS file or submit SCSS replacements for approval. If a change requires SCSS, report `needs_review` and omit dependent edits, such as removing an inline style whose replacement belongs in SCSS. Selection scopes the request and style lookup. It does not restrict the agent's project file access.
4. Return results with `report_annotation_results`. For independent edits, include the corresponding `annotationId` on every changed file. All files for one ID apply together. For two independent edits in one file, send two replacements against the same original digest. Each contains only the edit for its own ID. The server treats the span from the first through the last difference as one edit. For overlapping, interleaved or dependent edits, omit IDs throughout the batch and return one combined replacement per file.
5. In **Review changes**, uncheck any independent groups to leave for later. A conflict blocks the affected group. Create a follow-up for a fresh proposal if the source changed.

**Find inline styles…** in **Annotations** scans JSX source files and can queue selected findings for a coding agent. **Move inline styles…** in the properties panel handles eligible declarations on the selected layer in the editor itself.

### Propose a static JSX edit

Select a JSX layer, use **Annotate layer**, then **Copy agent prompt**. The agent can call `propose_jsx_edit` once per submitted annotation. This example moves the pinned element at line 4, column 5 before the first child of the container at line 6, column 3 in the same file. Replace the example coordinates with the opening tags in your source. Here `tool` calls the named MCP tool and returns its structured content.

```js
const { annotations } = await tool('get_annotation_batch', { batchId });
const note = annotations.find((item) => item.id === annotationId);
if (note?.anchor.source?.split(':').slice(0, 3).join(':') !== 'src/App.tsx:4:5')
  throw Error('Check the pin');
const file = 'src/App.tsx';
const { expectedDigest } = await tool('read_annotation_source', { batchId, file });
const target = { batchId, annotationId, file, expectedDigest, line: 4, column: 5 };
const { files } = await tool('propose_jsx_edit', {
  ...target,
  operation: 'move',
  parent: { line: 6, column: 3 },
  index: 0,
});
```

Line and column start at 1. The digest must match both the pin and the current file. Use one operation per request.

- **Move or duplicate** — use `move` or `duplicate` with a destination `parent` and `index`. The index counts direct elements before the edit, starting at 0. Use the child count to append.
- **Insert** — pin the container itself and pass `{ ...target, operation: 'insert', index: 0, jsx: '<span>New</span>' }`.
- **Extract** — pin the static element and pass `{ ...target, operation: 'extract', name: 'Badge' }`.

Only static HTML elements in JSX or TSX are supported. Expressions or mixed text at the insertion boundary, invalid nesting and moves across JSX scopes are rejected. On success, `files` contains the diff and the annotation already has a result. Do not report it again. Finish other annotations in the batch, then use **Review changes** in the editor to reject or apply. Only approval writes source. **Undo** restores the original. If the source changed, refresh and pin again.

## ERR_PNPM_IGNORED_BUILDS

If pnpm 12 reports `Ignored build scripts: esbuild@0.25.12`, run `pnpm why esbuild` to check the dependency chain. Tenaoshi 0.3.0 uses this version through Vite 6.4.6.

If your project skips this version’s install script, choose **one** of the following commands. The `!` denies execution. Check your workspace policy first, since pnpm records `esbuild@0.25.12: false` under `allowBuilds` in the workspace-wide `pnpm-workspace.yaml`.

- For a fresh install using this version, run `pnpm add -D tenaoshi --allow-build='!esbuild@0.25.12'`.
- If the failed install already updated the manifest and lockfile, run `pnpm install --frozen-lockfile --allow-build='!esbuild@0.25.12'`.

Start your usual dev server to verify the install. Our [test setup](validation/pnpm.ja.md) included the platform binary as an optional dependency. Review other versions and environments that omit optional dependencies separately.

## Test a local build

To try unreleased changes, install [Vite+](https://viteplus.dev/guide/global-cli#install) and build an archive in the Tenaoshi repository root.

```sh
vp install
vp run build
vp pm pack -- --ignore-scripts
```

In the app, replace `pnpm add -D tenaoshi` with `pnpm add -D /absolute/path/to/tenaoshi-0.2.0.tgz`, substituting the actual archive path printed by the pack command. Keep the archive for reinstalls.
