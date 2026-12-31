# Tenaoshi

[日本語](README.ja.md)

Tenaoshi is a visual editor for an app running on a Vite or Next.js development server. Select an element in the live preview, change it on the canvas or in the properties panel, and save the edit to the app's source files.

Tenaoshi started as a fork of [Glide](https://github.com/SrivarsanK/Glide) by Srivarsan Kannan, based on version 2.0.4. See [Credits](#credits).

The editor starts in Japanese if your browser prefers Japanese, and in English otherwise. Use **Editor language** in the header to switch without losing a draft. The browser remembers your choice for the same editor origin when local storage is available. Some advanced controls and technical messages remain in English.

![Tenaoshi showing a selected page heading, the Layers panel, and the heading's properties](.github/assets/screenshots/editor-overview.png)

## Get started

With Node.js 24.11 or later, install [Tenaoshi from npm](https://www.npmjs.com/package/tenaoshi) in your app directory.

```sh
pnpm add -D tenaoshi
```

If pnpm stops with `ERR_PNPM_IGNORED_BUILDS`, [check the esbuild version and resume installation](docs/INSTALL.md#err_pnpm_ignored_builds).

- **Vite or Astro** — [Add the plugin](docs/INSTALL.md#add-to-an-existing-app), start the dev server and open the URL printed after `[Tenaoshi] Editor:`.
- **Next.js App Router** — [Configure Turbopack or webpack and preview readiness](docs/INSTALL.md#nextjs-app-router), then run the dev server and editor separately.
- **Nuxt or SvelteKit** — [Configure Vite and hydration hooks](docs/INSTALL.md#nuxt-and-sveltekit), then start the editor separately.

[Try the React sample](docs/INSTALL.md#try-a-first-edit) to change a button’s width from 180px to 240px and verify that only the CSS changes.

## Edit the canvas

Select elements on the canvas or in Layers. Drag or resize a layer and use viewport presets or custom sizes to check responsive layouts. Rulers and guides help with alignment.

Choose **Open Live Preview** beside **Compare viewports** to split beside or below the canvas, or open a separate window. **Dock preview** and closing the window return it to the editor. Use the pane to change its width or color scheme, reload the app, or pause CSS animations. It runs saved code. Moving the preview reloads the live app at its current path. **Follow URL** and **Follow scroll** are off by default and work from the canvas to the live pane. URL follow copies the path. Query strings, fragments, form values, and credentials are excluded from synchronization. The app may share cookies or storage through its normal browser behavior.

**Open in new tab** in the **Open Live Preview** menu opens the current route, including its query and fragment, in a new tab. Try navigation, scrolling and animations there while keeping your canvas selection. The tab runs the app at its own window size. It loads saved code and does not copy staged edits or in-memory state. The app can still share cookies, storage and backend data across tabs. With the local CLI, Live Preview connects directly to the app’s development port.

For a remote CLI session, Live Preview defaults to the forwarded editor proxy. A link to `/` outside the proxy prefix opens the editor. For full app navigation, set `remoteAccess.livePreviewOrigin` in your existing `tenaoshi.config.json` to a trusted app origin reachable from the browser, such as `https://app.example`. Use HTTP or HTTPS without credentials, path, query or fragment. The current route, including its query and fragment, opens at that origin. Invalid settings fall back to the proxy.

**Compare viewports** shows the same page at Desktop, Tablet (768 px), and Mobile (390 px) widths. A custom width appears alongside them while active. Click another board or focus it and press Enter to edit at that width. Only the board outlined in blue is editable. Choose **Compare viewports** again to return to one board.

**Board settings → Page boards** lets you arrange two to six app paths such as `/` and `/pricing`. Choose a width (240–4096 px) for each, use the arrows to reorder them, select the board to edit and click **Apply boards**. The active label follows in-app navigation. Switching boards or clicking **Apply boards** reloads the configured path and clears the selection. This browser remembers the paths, widths, order and active board for the project. Omit queries and fragments. Choose **Page boards** → **Exit page boards** to clear the layout.

Each comparison loads the app separately and may repeat startup requests. Saved changes appear through the app’s normal hot reload. Scroll position, temporary app state, and unsaved edits are not synchronized.

In **Layers**, hover a row or press Tab to reach its lock and eye buttons. Click or press Space or Enter to toggle them.

- **Lock** blocks direct edits to the layer, its descendants, ancestors and instances sharing their source. A selection containing a protected layer blocks the entire batch. Apply or discard staged edits before changing locks. Shared CSS and external edits can still affect appearance.
- **Hide** keeps the layout space and lets you select what is behind the layer. Use **Show** in the same row to restore it. This changes only the preview.

If a layer moves deeper than the Layers panel can display, **Hide** clears so you can see it again. **Lock** stays with the same DOM element. Use **Unlock nested layer** above the tree to release it. Reloading or replacing the element clears both settings, even when a new row has the same source.

| Source                                  | Authored classes and literal text | Insert frames, reorder and reparent   |
| --------------------------------------- | --------------------------------- | ------------------------------------- |
| React JSX/TSX                           | Yes                               | Yes                                   |
| Solid JSX/TSX                           | Static `class` and literal text   | Normal flow within one static subtree |
| Vue, Svelte, Astro                      | Static parts                      | Static subtrees only                  |
| Plain HTML without a detected framework | Static parts                      | Static subtrees only                  |

Vue, Svelte and Astro allow static subtrees alongside scripts and loops. Select an explicitly closed container in Layers and use Frame or Text → **Insert inside**. Move or delete children within the same static tree. In HTML, a static header can be edited alongside a table or script when its source nesting matches the parsed document. See [supported markup](docs/TEMPLATE-EDITING.md#static-structure-editing) and [dashboard checks](docs/DASHBOARD.md#current-coverage).

Templates also support drag and resize with eligible Tailwind classes. Use `Shift+A` to add flex auto layout to eligible layers. **Hug** sizes a layer to its contents and **Fill** uses available space where the layout supports it.

**Instant** saves edits as you work. **Staged** lets you preview supported edits, review the source diff, then apply or discard the changes. Use undo and redo for saved edits. The editor also provides keyboard shortcuts for canvas actions.

![A selected Auto layout wrapper around the heading, with Flex and vertical direction shown in Properties](.github/assets/screenshots/auto-layout.png)

### History and workspace

Use **Find selected layer** to return to a filtered or collapsed row. **Layer options** can keep lock and visibility controls visible. Check the property name, source and save destination in the Properties summary. Expand it for shared CSS impact. The header groups **Undo**, **Redo**, **History** and draft review.

**History** shows saved operations from the running server. Compare the last saved diff with unapplied **Staged** edits and use **Copy diff** per file. Select a checkpoint, review the changes and choose **Restore selected point**. If the source changed externally, reconcile the named file in your code editor first.

Open **Tools → Watch AST** or press `D` on the canvas to inspect the selected JSX in **Changes**, **Source**, or **AST**. For a CSS declaration, use **Watch CSS declaration** in Property details. Choose **Saved**, **Staged**, or **AI proposal**, pin the target to follow it while changing the canvas selection, and copy the position or open the saved source in VS Code.

Zoom, pan, panel visibility and layer expansion are stored per project in this browser. **History → Reset workspace and reload** restores the defaults. Choose **Light**, **Dark** or **System** for the editor. Select a named **Viewport** and click its dimensions to rotate it. This changes the CSS pixel dimensions only. Device input and browser behavior are unchanged.

Open **Board settings → Viewport sizes** to choose a device by category and CSS pixel dimensions. Under **Project sizes**, choose **New size**, enter a name, width and height, then click **Save and use**. Select it again from **Viewport**. To rename, resize or delete it, open **Viewport sizes** and select the saved entry. Sizes stay in this browser for the current project. Resetting the workspace removes them.

### Local image and PDF export

Fit the board in Chromium, open **Export**, choose **Export board** or **Export selection** and select this editor tab. Review the crop, dimensions and any visible private data before saving. PNG captures the displayed resolution. JPEG uses lossy compression. SVG embeds a PNG and PDF places a JPEG on one page. Text and shapes remain raster images. Export does not start MCP sharing.

### Park or extract JSX

In **Instant**, select a single static element and open **Tools → JSX tools**. **Park static element** stores it as a JSX comment at its original location. After reload, select an element in the same file. Choose **Restore** for the original position or **Move into selection** to append it to a compatible parent within the same render scope.

To extract a React component, enter an unused name, choose **Preview extraction** and check the diff before **Apply changes**. The definition is appended to the same file. Dynamic attributes and expressions that depend on external variables are rejected.

### CSS animation

Select a layer and open **Properties → Animation** in instant mode. Choose a class and check the match count. A saved rule also affects other pages using that class. Pick **Fade in**, **Rise in**, **Pulse** or a unique top-level `@keyframes` name in the same file. Set duration (100–60,000 ms), easing and **Loop**, then choose **Save animation**.

Choose **Preview** to play and **Select** to stop. Saved motion only runs under `prefers-reduced-motion: no-preference`. **Cancel** discards the draft. **Undo** restores the stylesheet. Reopen **Animation** to adjust a saved rule.

For plain CSS, choose a single top-level class rule. Existing keyframes are reused without changing their definitions. Authored animation declarations, CSS Modules and Sass stay outside this editor. Active Web Animations on matching elements are flagged as script-controlled. JavaScript that directly updates styles cannot always be detected.

For a single static JSX element, choose **Tailwind v3** or **Tailwind v4** under **Apply to**. Pick a preset and choose **Review changes** to inspect the new animation, keyframes and `motion-safe:animate-…` class. **Save animation** writes both files together. **Undo** restores both. Existing animations are protected. To adjust a saved Tailwind definition, edit it in source.

- v3 uses `@tailwind utilities` and a directly exported object in the root `tailwind.config.js` or `tailwind.config.ts`. The editor adds entries under `theme.extend.animation` and `theme.extend.keyframes`.
- v4 uses `@import "tailwindcss"` and a single plain `@theme` block, creating the block if needed. Use an unprefixed setup that scans the selected JSX file. Restart the dev server if configuration changes do not reload.

For plain CSS, enable **Scroll into view** and set the entry start and end percentages. Save and scroll in both directions in **Preview**. Browsers without the required scroll timeline and range support show the content without this animation.

### SVG shapes

Select an inline JSX `<svg>` in Layers and choose **Properties → Draw SVG**. Drag a rectangle, ellipse, circle or line, or choose **Pen** and click successive points. Choose **Polygon** and click at least three vertices, or **Star** to start with a five-point star. Both save as `<polygon>` and reopen as individual vertices. Zoom and drag handles or enter coordinates in SVG units. **Save shape** writes one change. **Cancel** leaves the source untouched. Use **Undo** to revert a save.

Select a direct child and choose **Edit SVG shape** to adjust its geometry in isolation. Use static numeric attributes and open paths with explicit absolute `M` and `L` commands (up to 256 points). Groups, transformed children, curves, dynamic geometry and spread props are outside this workflow.

### Image assets

Select one JSX container and open **Properties → Image assets**. Choose a thumbnail, enter alternative text or check **Decorative image**, then choose **Insert image**. Select an existing image and use **Replace image** to keep its alt text and other props. Each change has its own Undo.

Choose a local PNG, JPEG, WebP, GIF or AVIF up to 5 MiB, or drop one onto the editable preview or the dialog. The current selection determines placement. Check the target and preview before confirming. Closing the dialog cancels the import. Confirming creates a public file in `public/assets/`. Rename your local file if the name is taken. Undo restores the JSX and keeps the file for reuse or Redo.

The picker also lists up to 300 existing images in `public/` and assumes the app serves them at the site root. Replacement requires a literal root-relative `src` on an `img` without spreads, `srcSet` or a surrounding `picture`. Edit imported or dynamic references in source.

### Check shared styles before saving

In **Property details**, select the property and expand **Check impact**. Grid and the Staged review also offer this check. For a simple global class such as `.card`, the preview snapshot counts mounted elements at the displayed path and width, including hidden elements. Other rules can override the edit. Reopen the check to refresh it.

In **Staged → Review changes** or **Design tokens → Review change**, use **Compare page impact** for a single literal value edit in a simple global class or shared CSS variable. Choose a registered board, a local link or a path and width. **Compare page** loads only that path twice, once per view. Startup requests may repeat. Keep up to three comparisons open without writing source files.

Each snapshot checks up to 500 elements and lists the first changed computed style for up to 50 of them. For example, a local override can keep a card at 99 px on one page while it grows on another. Token checks sample common properties such as color, padding and width. Zero changes applies only to the checked properties and elements. Hidden elements, dynamic states, failed loads and unvisited routes remain unverified.

Source candidates list literal `className` uses in JSX and TSX, including files outside the current route. Dynamic classes, CSS Modules, other templates and unvisited states remain unverified. The token source scan lists name matches, since inheritance and overrides can change which definition applies. Check for skipped files and scan limits before applying a shared change.

### Design system workspace

This section covers the development build. The published `tenaoshi@0.3.0` includes **Tools → Design tokens**. The **Design system** workspace requires a newer build.

Start with **Tools → Design system → Setup wizard → Generate suggestions**. See [your first design system](docs/INSTALL.md#your-first-design-system) for empty results, saving and migration.

Open **Tools → Design system** to navigate between the dashboard, discovery, analysis, organization, components, history, audit, migration and export. On narrow screens, scroll the top navigation horizontally.

- Under **Components → Migration plan**, choose **Save workspace** to keep the saved token draft, brands, policy, component inventory, rules and review marks in this project's local editor state. **Update workspace** retains up to nine previous checkpoints within an 8 MiB history budget. Select **Workspace history** to compare usage, rules and review counts. **Restore as latest workspace** creates a new checkpoint and leaves your token draft unchanged. Reopen the catalog to compare current usage and recover rules and matching review marks. To restore tokens, open **Organize → Project and import → Review workspace tokens**, compare changes, replace the draft and save. Component sources remain in your project.
- From **Dashboard**, download the design system HTML report. It uses the current scan, saved draft, last saved workspace rules and recorded history. It contains aggregate metrics and recommended actions without source snippets, file paths or names of individual components.
- Choose **Export board → Keep as baseline**. After a change, export the same board at the same path and zoom again. The export dialog compares matching captures automatically. If the browser supplies different capture resolutions, only the comparison is scaled to match the baseline. Interpolation may affect the pixel count. Each capture still requires browser permission. Keep up to 12 baselines (64 MiB combined) per tab across boards, paths, viewport sizes and zoom levels. Expand **Board baselines** to see the latest changed pixel counts. Remove baselines individually or clear them together. Reloading the editor clears them.

- Under **Consolidation candidates**, review identical standalone exports across JSX/TSX modules. The first module stays in place. The second forwards its old export. Simple relative imports switch to the first module while preserving local names. Check the complete diff before applying and use Undo to restore all affected files.
- For eligible local components that differ only in static styles, enter a **Variant component name**. Edit the suggested prop and values before reviewing the diff. Color changes suggest `tone` and size changes suggest `size`. Check state and style behavior before applying.
- **Two-axis variant** lists four local JSX components with a complete color and size grid. Verify each mapping before merging. Interacting styles require manual review.
- Use **Visual regression review** in Components or Migrate to select same-size PNG captures from before and after a change. Compare at the same zoom and viewport. The panel computes the pixel difference locally and highlights changes in pink.
- Under **Migration plan**, download the JSON with component rules and review marks. Reopen the catalog after editing the project, then restore the plan to compare new, changed, resolved and unverified tasks. Use plans from the same project.

- In **Components → Component dependencies**, follow the selected component to its children, direct consumers or indirect consumers. The view flags cycles in resolved references.
- In **Components → Migration plan**, review deprecated references, uncovered token values and consolidation candidates in priority order. Download JSON to keep the current panel's review marks.
- To merge two identical local components in one JSX/TSX module, expand their consolidation candidate, enter a new name and review the diff. Check state and effects before applying. Undo restores both declarations. Exported components and indirect references require manual review.
- In **Components → Consolidation candidates**, compare definitions, explicit uses, shared styles and prop differences before combining similar components. Suggestions leave your files unchanged.
- In **Components → Component rules**, edit JSON to check naming, deprecated component references and forbidden props. Download the rules and run `tenaoshi-token-audit src --component-rules component-rules.json` in CI.
- In the Dashboard token graph, select a token and theme and open **Component impact** for JSX consumers, dependency paths and usage files. Unattributed references are counted separately. Source files do not imply runtime page URLs. Select a consumer to inspect its dependencies and usage locations. **Download dependency graph** exports the current token and theme as JSON, including relative paths.
- In **Dashboard → Quality improvements**, select a file and issue to open the filtered audit. The ranking estimates recoverable health points for a fixed scan size.
- In **Organize → Versions**, compare snapshots to check for breaking changes, including properties lost when the active brand changes. Under **Compatibility CSS**, select replacements for removed CSS variables and load the downloaded file after the new `tokens.css`. Remove the temporary aliases after updating consumers.
- In **Organize → Project and import → Design system registry**, register a draft or a project JSON file under a unique name. Compare two entries or review an entry against your draft before replacing it. Up to 20 systems including brands and policies are stored per workspace in this browser on the same origin. Download a copy before clearing browser data.
- Under **Share registry**, download all registrations as a single JSON file. Review the file in another workspace to see new, unchanged and updated systems. Select additions or review the token and policy diff before replacing a registration. Changes in another tab invalidate a stale replacement. Local-only systems and the current draft stay unchanged. Check brand data and policy exception paths and reasons before sharing.
- **Organize → Versions** automatically stores the public component API alongside each token release and checks the latest API for breaking changes when opened. Select two releases to compare contracts, or import a baseline for older releases. Incomplete scans and API snapshots over 256 KiB leave token history available without an API. Release ZIPs may include relative source paths in `component-api.json` and `component-changes.json`. Restoring a draft leaves source files unchanged.
- Under **Organize → Versions**, choose **Plan component upgrades** after detecting an API break. Review confirmed diagnostic locations separately from possible callers. The downloaded plan includes all tasks and relative source paths. It does not change source.
- **Components** reads Vue script setup props and Svelte instance props, including typed string choices and static template attributes. Imported types and dynamic bindings can limit results. Template editing is outside this workflow.
- **Export → Vue component package** and **Svelte component package** convert selected static JSX/TSX wrappers into Vue 3.3+ render functions or Svelte 5.16+ components. Both include TypeScript declarations and tokens. Supply class styles separately. Use a Svelte-aware bundler for the Svelte package.
- In **Migrate → Migration type**, choose CSS literals, variable references or component props and variants. Pick a saved replacement variable and optionally include JSX/TSX inline styles. For public components, rename a prop, map a literal variant or do both. Review the source diff before applying. Undo restores the batch in one step.
- In **Organize → Versions**, compare the saved draft with the latest snapshot and use or override the suggested version. The selected release ZIP contains the project, notes, changelog and, when available, a migration guide. Review all brands and policy exception paths and reasons before sharing.
- Public documentation includes interactive light and dark samples when declared variants match static style choices. Samples render supported color, spacing, radius and typography values without executing project code.
- **Export → Public documentation site** produces a ZIP with `index.html` and `tokens.css`. Review the brand, token values, export names and public props before hosting the two files together. Source paths, private components and usage examples stay in the internal design system website.
- **Export → React component package** generates React components, declarations and token files for exported native element wrappers that forward props and use static style values or variant maps. Select the exports to include. Check omission reasons, component dependencies and external CSS requirements before download. Supply React 18+ and any class styles in your app. See the [package example](packages/token-discovery/README.md#react-component-package).
- In **Export → npm token package**, choose a package name and version, download the ZIP and run `npm pack` in the extracted directory. Install the resulting private package to use CSS, ES modules and type declarations from the saved draft. See the [usage example](packages/token-discovery/README.md#installable-token-package).
- In **Components → Playground**, edit text, numeric, boolean and choice props to see a JSX example. Select a variant combination to find matching static uses and highlight visible matches on the current page. Dynamic choices and spreads are excluded.
- **Add to composition** keeps up to 12 static samples in the open catalog. Change each instance independently, reorder, stack vertically or switch the background. Use **Save composition** for editable JSON (512 KiB maximum) and **Restore composition** with a matching catalog. JSON includes relative component paths and sample text. **Export composition HTML** produces standalone static HTML and CSS without project imports or scripts.
- **Export → Design system website** includes searchable prop types, required and optional fields, API diagnostics and links to dependencies. Incomplete contracts show unconfirmed fields.
- Choose **Export → React library starter** to download a private TypeScript source package with the saved theme and re-exports. Review `components.json` and copy approved source modules and their dependencies as described in the generated README.
- In **Organize → React starter kit**, pick a color, preview each file and download a ZIP for a React + TypeScript app. The starter has its own light and dark tokens. It leaves the draft and source files untouched.
- In **Components → Component API**, check required props, explicit usage counts and variant spelling. Findings include source locations in the panel and Markdown export. Imported types and dynamic values can limit the scan.
- In **Organize → Visual explorer**, switch between scales and the light or dark draft. Select two values to compare them. Opaque six-digit hex pairs also show a contrast ratio.
- In **Dashboard → Accessibility audit**, choose **Check current preview** to inspect computed text and ancestor background colors. The scan visits up to 3,000 nodes and 400 text elements and displays up to 50 findings. Inspect unresolved backgrounds such as images and translucent colors manually. Run the check again after changing the page.

- In **Dashboard → Token dependencies**, follow a reference in either direction. Switch modes to inspect resolved values and direct and indirect usage sites.
- In **Organize → Brands**, duplicate the draft to create a brand. Each brand keeps its own tokens, modes and rules. Save before exporting the active brand. Download the project to keep all brands together (up to 12 brands, 200 tokens each and 60,000 bytes of compact project JSON).
- In **Component catalog**, download Storybook stories for supported exported JSX/TSX components. Place the generated CSF file beside its component and supply any additional required props. Use Controls to combine variants.

#### Compare brands and check component adoption

- **Organize → Compare brands** appears when there are at least two brands. Pick a pair to compare unsaved tokens, aliases, light and dark values, and governance rules. Filter to missing names or changed definitions. Comparing leaves the active preview unchanged.
- **Component catalog → With replacement candidates** lists components with matching native JSX elements. Adoption is the number of resolved JSX uses divided by those uses plus matching native elements. Inspect each location before replacing it. Matching styles alone cannot establish equivalent behavior or accessibility. Partial scans and empty samples have no percentage.
- **Export → Design system website** generates one offline HTML file for the saved active brand. Filter by token category, switch preview modes, follow alias links and inspect variant styles. Check examples and source paths before sharing.

#### Migrate JSX and check regressions

In **Component catalog → With replacement candidates**, select the locations under **Component adoption**. Review the generated import, variant props and children before applying. Undo restores all edited files together. Migration supports simple JSX wrappers that forward props to a single native element. A matching appearance does not guarantee the same accessibility, behavior or TypeScript compatibility. Run your application checks after migration.

Use the [standalone CI checks](packages/token-discovery/README.md#design-system-ci) to compare exported project versions, enforce a minimum adoption rate or detect a drop from a previous scan. Add `--ci` to combine token, component and contrast checks into one Markdown job summary, or `--ci --json` for aggregate JSON. The package verification command `vp run test:token-package` validates an isolated install without publishing it. Save the base revision’s aggregate report with `pnpm exec tenaoshi-design ci src --json > base-ci.json`. Run `pnpm exec tenaoshi-design ci src --compare-ci base-ci.json` on the proposed revision with the same checks to compare metrics and results.

#### Review draft changes

In **Organize → Refactor tokens**, choose a source and preview the affected light and dark values. Rename updates governance references. Redirect moves draft aliases to another token of the same level and category. Merge also removes the source. **Apply to draft** changes the active draft only.

- For a saved draft, **Review CSS changes** previews edits to global custom properties and static `var()` references. Review every file before applying. The editor rechecks the sources, writes the CSS and stages the updated draft. Save the draft separately. Undo restores the CSS. Discard unsaved draft edits or restore a snapshot separately. Other brands share source files, so check their consumers too. Dynamic references and files outside the scan remain unverified.
- **Organize → Project and import → Sync token projects** compares two copies of `design-system.json` (common base and incoming) with the draft. Resolve conflicts by token name before applying to the draft. Keep the active brand and policy consistent. Other brands remain local. Renames appear as removals and additions.
- **Organize → Versions** stores the latest 50 saved project snapshots, including all brands and policies. Use increasing stable version numbers such as `1.0.0`. Download the changelog through the selected snapshot or a migration guide between two versions. Compare snapshots, download Markdown release notes or a JSON backup, and review a restore before replacing the draft. Back up older versions before the list fills.
- **Organize → Sync Figma variables** reads the local variables REST response and optionally the last successfully synced Tenaoshi export. Resolve conflicting Light and Dark values individually. Download the merged export before applying incoming values to the draft. Review outbound writes with the [Figma CLI](packages/token-discovery/README.md#review-and-sync-figma-variables). The editor makes no Figma API requests.

**Design system diff** compares edits to the saved draft and previews imports against your current draft. It flags removed brands or token names, category changes and lost typography properties. A rename removes the old public name, so check consumers before shipping.

In **Project and import → Figma local variables (JSON)**, select a saved Figma REST local variables response. Review skipped variables and aliases before adding tokens. This reads a local file without connecting to Figma.

#### Import, restore and preview

In **Organize → Project and import**, choose a format and review the changes.

- Add CSS variables, DTCG JSON (light and optional dark), Tailwind v4 `@theme` or a static v3 theme JSON file. JavaScript configuration is never executed. Check warnings for skipped names and unsupported values.
- **Download project** saves the current draft, including unsaved edits, light and dark references and governance rules, to `design-system.json`. Restoring replaces the entire draft after review. Choose **Save draft** to persist it.
- **Preview light** or **Preview dark** temporarily applies draft variables at `:root` on the current page. Subsequent edits update the preview. Stop or leave the view to remove the overrides. Local variable declarations and hardcoded styles still apply.

### Design tokens

Start in **Dashboard → Setup wizard**. Choose a minimum usage count, review primitives and suggested roles, add the selected tokens to the draft, save, then open **Migrate** to inspect replacements.

Use **Organize → Theme builder** to preview light and dark surfaces, text, actions and action labels from a brand color. Edit primitive colors and dimensions with **Custom value → Use value**. **Accessibility audit** checks local contrast pairs and flags text smaller than 12px for review. Check inherited styles and images in the rendered page.

Open **Tools → Design tokens → Organize** to build a project draft. Filter **Scales** and add primitives individually or in bulk. Choose the color to keep before selecting unused similar colors to merge. Add semantic tokens from primitives, then component tokens from semantic tokens. A blank Dark override follows the Light reference using the referenced token’s Dark value.

**Save draft** persists up to 200 tokens in local project state. It leaves sources and the preview unchanged. Agents can use `analyze_design_tokens` to inspect the scales and saved draft, then `propose_design_tokens` to queue one complete replacement. Reopen Organize, review the proposal and save explicitly. To decline after reviewing, discard the changes and reject the proposal.

Open **Tools → Design tokens → Analyze** for variable usage, similar colors, spacing steps, type styles, duplicate values and reference locations. Usage is the share of direct variable references among recognized references and literals. Named Tailwind utilities are excluded. With at least three distinct positive px values, Analyze suggests the best-fitting 4px or 8px step if it covers at least two thirds of the values. Ties favor 8px.

Choose **Highlight** for a color or spacing value to outline matching computed styles for five seconds. This samples the first 500 body descendants and marks up to 50 in the viewport. Inheritance and unrelated rules can produce the same computed value.

Open **Tools → Design tokens → Discover** to filter by existing variable matches, repeated literals or named Tailwind utilities. Expand a candidate to compare definitions and uses by file, line and column. Check scope before reusing a variable. Equal values may belong to different themes or selectors.

Discover reads CSS, SCSS, static JSX/TSX styles, Tailwind class strings and `@apply`. It groups colors (hex, named, RGB, HSL and OKLCH), spacing, corner radii, font size, numeric font weight and line height. Named utilities are grouped by theme key without assuming default values. The read-only scan counts up to 2,000 definitions and occurrences, including inactive rules.

Open **Tools → Design tokens**, search by name, value or file and select a definition. **Apply to** lets you edit the shared definition or replace one authored reference with a literal. A rule or component used in several places changes everywhere that source is used. Check **Review change** before **Apply change**. Undo restores the file. Apply or discard staged edits first.

- CSS supports top-level `:root` variables and direct `var(--name)` values on common color and spacing properties. Scoped definitions and expressions such as `calc()` stay read-only.
- Tailwind v4 supports named `--color-*` and `--spacing-*` declarations in top-level `@theme` blocks and the base `--spacing` value. Tailwind v3 supports literal strings under `theme` or `theme.extend` in a directly exported object in the root `tailwind.config.js` or `.ts` (default export or `module.exports`). The scanner never executes config code. Restart the dev server if it does not reload config changes.
- Use hex colors or non-negative lengths (zero, px, rem, em, %, vh, vw). Literal JSX/TSX `className` utilities such as `bg-brand` and `p-card` can be replaced with arbitrary values. Reference matches are name-based candidates. They omit variants, dynamic classes, indirect references and generated scales. Check the source diff when names overlap. Scans stop at 2,000 findings or 20,000 entries and read up to 8 MiB total, 512 KiB per file.

#### Design System Dashboard

Open **Tools → Design tokens → Dashboard** for variable usage, discovery candidates, similar colors, duplicate values and spacing. Save a draft in **Organize** to see registered token coverage, category breakdowns, migration opportunities and component candidates. Pending proposals do not affect coverage.

Select a rule or one of the five files with the most findings to open a filtered **Audit**. Returning to **Dashboard** or choosing **Refresh** rescans the project. Incomplete scans disable migration.

#### Design System History

Expand **Dashboard → Design System History** to chart token coverage, component adoption, health, findings, saved tokens or variable usage. Component adoption counts static JSX, Vue and Svelte component uses divided by uses plus eligible native replacements. Vue and Svelte candidates match a single native root with the same tag and static class and style in the same framework. These candidates are read-only. Changes between JSX-only and template-inclusive measurements break the trend line and require a fresh CI baseline. No eligible sites or an older record without measurements appears as a gap. Compare the latest snapshot with an earlier one or open **All records** for exact counts.

Opening or refreshing the dashboard saves changed counts locally, retaining up to 100 snapshots per project. Open it before and after a migration to capture both states. Partial scans and invalid drafts are skipped. These metrics contain no source code and are independent of Undo.

#### Export tokens

Save the draft in **Tools → Design tokens → Organize**, then choose **Export**. Preview, copy or download one file at a time. Only saved tokens are included. Reopen Organize if the project or draft changed.

| Format                      | File                                    | Usage                                                                                                     |
| --------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| CSS Variables               | `tokens.css`                            | Load the stylesheet and set `data-theme="dark"` on an element to switch themes.                           |
| Design system website       | `design-system.html`                    | Search tokens and components offline. Review source locations and code examples before sharing.           |
| shadcn/ui · Tailwind CSS v4 | `shadcn.css`                            | Load after Tailwind and the existing theme. Unmapped slots keep host defaults.                            |
| Tailwind CSS v3             | `tailwind.preset.json`, `tokens.css`    | Configure the preset and load its variables stylesheet.                                                   |
| Tailwind CSS v4             | `theme.css`                             | Import from your Tailwind stylesheet. Utilities use `@theme inline` mappings.                             |
| DTCG 2025.10                | `light.tokens.json`, `dark.tokens.json` | Select and download each mode separately.                                                                 |
| TypeScript                  | `tokens.ts`                             | Import values from `light` and `dark`, and direct references from `lightReferences` and `darkReferences`. |
| Figma Variables interchange | `figma-variables.json`                  | Map the intermediate data through a custom integration. It is not a direct Figma import or API request.   |
| HTML catalog                | `tokens.html`                           | Open an offline catalog with color, spacing, radius and type samples for both themes.                     |
| Markdown catalog            | `tokens.md`                             | Review names, levels, values and aliases in tables by category.                                           |
| Audit rules JSON            | `token-audit.json`                      | Freeze the current token rules for CI.                                                                    |

Under **Export → Audit rules JSON → Governance rules**, select a naming convention and same-category replacements for deprecated tokens. Scope temporary exceptions by file and property with a reason and expiry date. Choose **Use policy in draft → Save draft** to persist the rules for the in-editor audit and future exports.

Run `tenaoshi-token-audit src --rules token-audit.json --json`. Naming violations, direct references to deprecated tokens and expired exceptions return exit code 1 even at full coverage.

Typography expands into size, weight and line height where specified. Merged colors export the chosen representative. No project files are replaced.

#### Audit token coverage

Open **Organize → Audit** to inspect coverage by category or file. Filter findings by file and rule. Each supported static declaration counts once. A reference counts toward coverage when its name and category match the saved draft. Definitions, dynamic expressions and named Tailwind utilities are excluded. This checks authored references without evaluating the runtime cascade.

**Component candidates** groups repeated intrinsic JSX elements with the same static styles and classes. Groups with 3–12 fields may differ by one value. Review the listed locations for differences in content and behavior before extracting components.

#### Trace dependencies and measure adoption

After saving a draft, open **Dashboard → Token dependencies**. Choose a token and switch between light and dark to trace aliases. Click a dependent token to follow it. The locations include direct references to the selected token and its dependents across themes. They are static candidates, independent of the runtime cascade.

**Health score** gives each audited use 1 point for a registered reference in the correct category, ½ for a matching literal and 0 otherwise. It shows the rounded percentage of possible points only for complete scans with measurable usage. Select **Health score** in the history trend to compare snapshots.

#### Extract a React component

After saving a draft, open **Dashboard → Component candidates**. Select two or more occurrences in one JSX or TSX file and enter a PascalCase name. **Review extraction** shows the generated function and selected replacements. **Apply changes** saves a single undoable change.

Supported intrinsic elements must have matching static `className` and `style` source. By default the function stays in the same file. Children, handlers and other instance props stay at the call sites. TSX output uses React's `ComponentPropsWithoutRef`. Spreads, refs and cross-file extraction are excluded. Check parents that inspect child types before applying.

#### Extract named variants

Open a component group marked with a varying field such as `color=…`. Select at least two distinct values in one file. Choose `variant`, `tone` or `size` and name each value, for example `danger` and `primary`. Review the generated mapping and call sites before applying. Repeated values share a label. TSX constrains the prop to a union of those labels.

A variant can switch a static style property or the entire class string. With 3–8 fields, groups showing two varying fields include every combination observed for the two axes (for example, two colors × two sizes). Choose distinct prop names and label at least two values per axis. Other style fields must match in order and source spelling. Existing props cannot be overwritten. Dynamic lookups are excluded from static audits, so migrate values used by a draft to tokens first.

#### Reuse a component

Select **Export to a separate file** to create a named export beside the caller and insert a relative import. This assumes extensionless imports. Review both files together. Existing nonempty modules are protected. Undo restores both texts and leaves a new module empty. The component library recognizes the generated signature and uses the first mapped value per axis for insertion. Review the props and add any children at the new call site.

#### Migrate existing styles

Save the draft in **Organize** and open **Migrate**. Select files, then adjust the token or skip individual declarations. Choose a shared stylesheet loaded by the affected pages for new definitions.

**Review changes** shows the diff. Use **Compare CSS** at different widths when the current page loads the affected stylesheets and the rules can be identified uniquely. **Apply changes** writes the batch in one history entry. Undo restores all files together. Restart the review if sources or the draft change.

The diff includes projected coverage. Visual comparison requires a CSS-only batch. Single values matching Light or merged colors in top-level CSS and SCSS rules can become references such as `padding: var(--inset, 8px)`. Static inline styles on intrinsic JSX elements and literal Tailwind spacing and radius classes such as `hover:p-[8px]` are also supported. An existing plain CSS destination is required. Matching definitions are reused and missing dependencies are added for both themes. Conflicting definitions, CSS Modules, multi-value shorthands and nested rules are excluded.

Install the standalone package with `pnpm add -D @tenaoshi/design-system`.

The [standalone design CLI](packages/token-discovery/README.md#design-system-cli) can discover, organize and export tokens without the editor. Use `pnpm exec tenaoshi-design init src --out design-system.json` for a draft, then `pnpm exec tenaoshi-design export src --project design-system.json --format site --out public-docs` for a static site. Run `pnpm exec tenaoshi-design migrate src --vars replacements.json --jsx` to review CSS and inline style changes, or `pnpm exec tenaoshi-design migrate src --props props.json` for prop and variant changes.

Use `tenaoshi-token-audit src --component-snapshot > components-api.json` on a known good revision. On later revisions, `tenaoshi-token-audit src --ci --component-baseline components-api.json --min-file-health 70` checks public component contracts and each measured file's token health. To migrate renamed variables, download the mapping from **Organize → Versions → Compatibility CSS** and [generate a reviewable patch](packages/token-discovery/README.md#migrate-css-variable-references).

For CI, save **Export → Audit rules JSON** and run the built package's CLI. For example, `node packages/token-discovery/cli.mjs src --rules token-audit.json --min-coverage 80 --json` exits with 1 below 80% and 2 for incomplete or empty scans.

#### Track drift and explore components

Download the current baseline from **Dashboard → Design system drift** after saving a draft and completing a scan. Place `token-baseline.json` in the project root and refresh to see new and resolved findings, coverage and health changes. The CLI accepts the same baseline for a matching project-wide scan. New findings or lower coverage or health fail the comparison.

**Dashboard → Component catalog** shows template references, matching function bodies, props, examples and a Markdown download. Zero references can mean an indirect or external use. **Playground** previews supported static inline styles with variant, theme and token controls. **Preview on current page** temporarily overlays the selected styles on visible elements with matching source positions for five seconds. It does not remount components or modify source. Vue, Svelte and Astro templates support static style discovery, component documentation and usage inspection only. See the [standalone package guide](packages/token-discovery/README.md) for CLI and API examples.

In **Organize**, select a primitive to see usage-based semantic names and add an alias. Nearby whole-pixel spacing values can merge into an observed multiple of four pixels within 1px. Review substitutions in **Migrate**. Download the standalone HTML adoption report from **Dashboard** to share progress and remaining findings.

**Export → Figma Variables JSON** compares a local variables response offline. The separate `tenaoshi-figma-sync` command can apply a reviewed one-way update to Figma. See the [sync guide](packages/token-discovery/README.md#review-and-sync-figma-variables) for access requirements and review steps.

## Choose where styles are saved

**Edit styles in** shows available destinations for the selection. Tenaoshi can update supported Tailwind utilities, StyleX declarations, CSS Modules, Sass (SCSS), and plain CSS rules. Indented `.sass` is read-only. Depending on the destination, an edit can target a breakpoint such as a CSS `@media` rule, a state such as `:hover`, or both.

In **Instant** mode, select a single, unshared grid container and click **Grid** on the canvas. The diagram shows rendered track proportions and gaps for up to 24 tracks per axis with pixel measurements. Choose a property and check the selector and media condition before **Save grid**. This edits one existing static CSS declaration for all matching elements. Supported values include `120px 1fr`, `repeat(3, minmax(0, 1fr))` and `gap: 8px 12px`. Dynamic values and implicit tracks are read-only. Containers with inline grid settings are excluded.

For React components with Tailwind, **Scope** shows where a class edit will land. **Usage** edits one JSX call that forwards `className`, including every render of that call in a loop. **Definition** changes the shared component source. **Variant** changes every use of a verified active CVA option. Choosing a scope switches **Edit styles in** to Tailwind. If a usage cannot forward classes or a chosen target disappears, review the reason and explicitly choose an available scope before saving.

![The Edit styles in menu showing CSS Module rules for the selected Common Ground Market header](.github/assets/screenshots/style-destination.png)

When an eligible element needs a new rule, Tenaoshi can add a class and write the rule to an existing writable stylesheet. With a supported CSS Module binding it adds a key such as `styles.x`. Generated and read-only stylesheets are excluded from writes.

The editor saves style changes through classes or rules. When an editable value already lives in a `style` attribute, it moves the relevant declaration into a rule or another supported destination as part of the edit. The server rejects inline style writes with `INLINE_STYLE_DISABLED`. **Move inline styles…** in Properties lets you review eligible declarations on the selected layer and apply a migration. **Find inline styles…** in Annotations scans JSX source files for findings you can queue for an agent.

Open **Diagnostics** in **Find inline styles…** to review common literal colors, nonzero spacing, repeated properties on an element and identical declarations in the same file. The scan reads static JSX style objects and strings without running expressions or changing files. Check the file, element and declaration, select up to 100 issues and use **Copy agent prompt**. Only selected issues become requests. Switching views clears the selection. If a file changes, rescan before sending.

The server checks file digests before writing and can refuse a stale selection with `STALE_DIGEST`. It replaces each changed file atomically and attempts to roll back earlier replacements if a later write fails. Editor requests are protected by session credentials and origin checks.

## Request a change from a coding agent

Add a pin to the canvas or annotate a selected layer. **Copy agent prompt** queues the selected notes and copies the request for an MCP-enabled coding agent. The agent can return results and proposed source changes. Review the diff in Tenaoshi and apply it when ready.

In **Review changes**, choose **Compare CSS** for a checked group to see that change alone at 390, 768 or 1280 px. Both views scroll to the annotation when you change width. Use **Page up** and **Page down** to move both views, or **Show annotation** to return. Overlapping declarations such as `padding` with `padding-left` stay in source review. Each side loads the app separately and can repeat startup requests. **Close comparison** discards the preview and leaves the proposal available. Only applying the selected changes writes files. If the source has changed, request a fresh proposal.

Choose **Compare JSX** to preview static text edits or reorder existing sibling elements in one JSX or TSX file, optionally alongside one CSS value change. For example, you can swap a heading and a paragraph and update the heading color. The comparison reuses matching elements in the running app and never runs proposed JavaScript. If the elements are ambiguous or the proposal changes expressions, imports or other code, review the source diff.

**Compare CSS** supports a single literal value change such as a color, size or CSS variable in a unique top-level rule in one plain CSS file. The preview must find the same rule and original value in a linked or Vite-loaded stylesheet. Use the source diff for other changes.

![The Annotations panel showing a note attached to a canvas layer](.github/assets/screenshots/canvas-annotation.png)

[Set up the MCP connection and install the bundled skills](docs/INSTALL.md#coding-agents)

## Review Git changes

Start the local editor at a trusted Git repository root with an initial commit. Open **Tools → Git changes** to see the branch, short commit ID and changed files. Save or discard pending canvas drafts first.

1. For a PR, start on the intended base branch at the same commit as `origin`, then choose **Create branch**. This checks out the new branch and keeps your working changes.
2. Select whole files and choose **Review diff**. Inspect every line, including changes made outside the editor. Files with staged changes stay unselected. Select both paths of a rename. Use the terminal for partial files, binary data or large diffs.
3. Enter a message and choose **Commit selected**. This creates a local commit on the displayed branch. If the files changed, refresh and review again.
4. Confirm **Push branch** to send the branch to `origin`. Separately, enter a title and confirm **Create PR** to open a GitHub pull request into the starting branch.

Push and PR creation require a branch created during this editor server session. Restarting the server or committing outside the editor can require finishing in the terminal. Git controls are unavailable with `remoteAccess`. See [local verification and recovery](docs/GIT.md).

## Current limits

- Browser verification uses Chromium.
- Rule creation requires an existing eligible stylesheet. Tenaoshi does not create a stylesheet file when none is loaded.
- Choosing a CSS rule that loses to a more specific, later or `!important` rule shows a warning below the field. The edit is still saved but stays hidden on the canvas. Choose the winning rule or **Auto** in **Edit styles in**. The warning covers the default state and omits cases it cannot rank, such as two rules in cascade layers. Moving inline styles into a rule that would lose is refused.
- Removing auto layout leaves the CSS rule created for it.
- Source proposals from agents can still contain style attributes.
- Delete, duplicate, ungroup, copy and paste require a single eligible selection.

[Documentation](docs/README.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## Credits

Tenaoshi started as a fork of [Glide](https://github.com/SrivarsanK/Glide) by Srivarsan Kannan, under the Apache License 2.0. See [NOTICE](NOTICE) and [LICENSE](LICENSE).
