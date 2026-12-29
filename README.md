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

### Design tokens

Open **Tools → Design tokens**, search by name, value or file and select a definition. **Apply to** lets you edit the shared definition or replace one authored reference with a literal. A rule or component used in several places changes everywhere that source is used. Check **Review change** before **Apply change**. Undo restores the file. Apply or discard staged edits first.

- CSS supports top-level `:root` variables and direct `var(--name)` values on common color and spacing properties. Scoped definitions and expressions such as `calc()` stay read-only.
- Tailwind v4 supports named `--color-*` and `--spacing-*` declarations in top-level `@theme` blocks and the base `--spacing` value. Tailwind v3 supports literal strings under `theme` or `theme.extend` in a directly exported object in the root `tailwind.config.js` or `.ts` (default export or `module.exports`). The scanner never executes config code. Restart the dev server if it does not reload config changes.
- Use hex colors or non-negative lengths (zero, px, rem, em, %, vh, vw). Literal JSX/TSX `className` utilities such as `bg-brand` and `p-card` can be replaced with arbitrary values. Reference matches are name-based candidates. They omit variants, dynamic classes, indirect references and generated scales. Check the source diff when names overlap. Scans stop at 2,000 findings or 20,000 entries and read up to 8 MiB total, 512 KiB per file.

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
