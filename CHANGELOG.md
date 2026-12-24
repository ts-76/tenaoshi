# Changelog

## 0.2.0

### Breaking

- Renamed the development-only source attribute from `data-gl-source` to `data-source`, and `data-gl-source-revision` to `data-source-revision`. Update scripts and tests that read the old names. Elements that already have their own `data-source` attribute are not stamped, so they cannot be edited on the canvas. With the Vite plugin, you can set `sourceAttribute` in `tenaoshi.config.json` to another name. The Next.js loader always uses `data-source`.

### Security

- The editor, its WebSocket and the MCP endpoint now accept only connections from the same machine unless `remoteAccess` is configured. Before, a client on the network could reach them when the dev server ran with `--host`. If the dev server runs in a container and you open the editor through a published port, configure `remoteAccess`.

### Styles

- Property details explain which CSS declaration wins. A warning appears below the field when another rule hides the edit.
- The cascade check resolves container queries in the browser.
- Added drag editing of grid tracks and gaps on the canvas.
- Added review of duplicate CSS declarations and of replacing a literal value with a design token.
- Added paired editing of Tailwind motion definitions and `motion-safe` utilities.

### Canvas and components

- Added named viewport sizes for each project, plus height, color preference and position settings for page boards.
- Added comparison of two selected elements on the canvas.
- Added search and insertion of project components, with imports applied in one undo step.
- Added pasting of images, a search of public image files, and polygon and star editing for SVG.
- Extended the Japanese interface to more controls and recovery messages.

### Review and agents

- Review can compare JSX and CSS proposals before and after the change, and accept part of a CSS proposal.
- Agents can propose JSX edits, inspect computed styles, search design tokens and components, and measure overflow at several widths through MCP.
- **Annotations** shows recent MCP activity and submitted batches.

### Setup

- `tenaoshi` can preview and apply the Vite plugin setup to a static config.
- The bundled setup skill now covers installation from npm and the Next.js App Router.
- Source files changed from Glide say so, and `NOTICE` lists the rest.

## 0.1.1

Initial Tenaoshi version, based on [Glide 2.0.4](https://github.com/SrivarsanK/Glide).

- Uses the `tenaoshi` package and command names. The Vite plugin export is `tenaoshiSourceStamping` and the embedded editor is served at `/__tenaoshi/`.
- Added style destination selection for Tailwind, StyleX, CSS Modules, SCSS and CSS rules. Style edits use authored classes or rules, with checks for read-only sources and cascade conflicts.
- Added inline-style migration for a selected layer and a JSX project scan that can queue findings for an agent.
- Expanded the canvas with flex auto layout, Hug and Fill sizing, and ruler guides.
- Added canvas annotations, MCP batch handoff, and review and application of agent source proposals.

See the [Glide changelog](https://github.com/SrivarsanK/Glide/blob/main/CHANGELOG.md) for the upstream release history.
