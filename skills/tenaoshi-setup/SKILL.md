---
name: tenaoshi-setup
description: >
  How to install and configure the Tenaoshi visual editor (tenaoshi) in a Vite or Astro
  project, and how to fix a setup that does not work. Use this skill whenever the user asks to add,
  install, set up, enable, start or open Tenaoshi or "the visual editor"; when they ask how to reach
  the editor (`/__tenaoshi/`, port 7777); and when Tenaoshi is installed but the editor does not load,
  cannot connect, shows an empty preview, or lets them select elements but not edit them.
---

# Tenaoshi setup

In Vite and Astro projects, install the package and register its Vite plugin. The plugin is the part that
matters most. In dev mode it marks each element with its source position, and it serves the editor
from the dev server. Without the plugin the user can see and select elements but cannot edit them,
which looks like a broken install.

## Before you start

- **Node.js 24.11 or later.** Check with `node -v`.
- **A Vite-based project**: a Vite app or an Astro project. Look
  for `vite`, `vite-plus` or `astro` in `package.json`. Check the config that starts the development server.
- **The package manager**: use the one whose lockfile is present (`package-lock.json` → npm,
  `pnpm-lock.yaml` → pnpm, `yarn.lock` → yarn, `bun.lockb` → bun).

## Steps

### 1. Install the package

If Tenaoshi is missing, run `pnpm add -D tenaoshi` from the app directory.
Use the app’s package manager for this and subsequent commands. Default to pnpm 12
when there is no lockfile. If Tenaoshi already resolves, keep the existing version.

For Next.js App Router, follow the [webpack and preview setup](https://github.com/ts-76/tenaoshi/blob/main/docs/INSTALL.md#nextjs-app-router) and skip the Vite steps below.

Only for testing unreleased changes, [install Vite+](https://viteplus.dev/guide/global-cli#install),
check `vp --version`, then run `vp install`, `vp run build` and `vp pm pack -- --ignore-scripts`
in the Tenaoshi checkout. Install the printed archive path in place of the package name
and keep the archive for reinstalls.

### 2. Add the plugin

The export is `tenaoshiSourceStamping`, from `tenaoshi/vite-plugin`. Place it first so it sees the original JSX. Keep the existing framework plugins after it.

```ts
// vite.config.ts — React, Vue, Svelte, or plain HTML
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  plugins: [
    tenaoshiSourceStamping(),
    /* the plugins already here, such as react(), vue() or svelte() */
  ],
});
```

```js
// astro.config.mjs — Astro takes Vite plugins under `vite`
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  vite: { plugins: [tenaoshiSourceStamping()] },
});
```

The plugin does nothing in a production build: no stamps and no editor are in the output.

### 3. Ignore the generated file

Tenaoshi writes a component index in the project root. Add it to `.gitignore`:

```gitignore
tenaoshi-components.json
```

### 4. Start and open the editor

Start the dev server as usual (`pnpm run dev`). The terminal prints a line like:

```
[Tenaoshi] Editor: http://127.0.0.1:5173/__tenaoshi/
```

Tell the user to open that address. Use the address as printed: the editor runs on `127.0.0.1` and
the app stays on `localhost`. The two are different origins for the browser, which keeps scripts in
the app away from the editor. `http://localhost:5173/__tenaoshi/` redirects there.

### 5. Check that it works

Ask the user to click an element in the preview. A working setup shows a selection outline and an
active properties panel, and a change in the panel changes the source file.

## Optional

- **Skills for AI agents.** `pnpm exec tenaoshi install-skills` copies the Tenaoshi skills into
  `.agents/skills/`, and into `.claude/skills/` when the project uses Claude Code. Add
  `--agent claude`, `--agent agents` or `--agent all` to choose. Nothing is installed unless this
  command is run.
- **The separate command.** `pnpm exec tenaoshi` starts the editor on its own port
  (`http://127.0.0.1:7777`) and shows the app through a proxy. With no port argument it looks for
  the dev server on the common ports; `pnpm exec tenaoshi 4321` names one. Use this when the
  editor cannot be served from the dev server. Pass `tenaoshiSourceStamping({ editor: false })` to
  turn off the editor at `/__tenaoshi/` and keep only the stamps.
- **Settings.** `tenaoshi.config.json` in the project root can set `port` (the separate command's
  port), `targetPort`, and `defaultViewport: { "width": 1440, "height": 1024 }`.

## What works after setup

React JSX/TSX supports eligible structural edits. Vue, Svelte, Astro and plain HTML support authored class and literal text editing, including supported Tailwind drag and resize edits. Style edits need an eligible authored destination. The editor can migrate existing static inline declarations to a stylesheet rule.

## When it does not work

| The user sees                                                      | Cause                                                    | Fix                                                                                                    |
| :----------------------------------------------------------------- | :------------------------------------------------------- | :----------------------------------------------------------------------------------------------------- |
| No `[Tenaoshi] Editor:` line in the terminal                       | The plugin is not in the config that the dev server uses | Check the import and the plugin list; restart the dev server                                           |
| Elements select, but the properties panel is inactive              | No source stamps                                         | Same as above. A dev server that was already running must be restarted                                 |
| "Could not reach dev server" at port 7777                          | The separate command points at the wrong port            | Type the app's address in the editor's URL field and press Enter, or restart with the port as argument |
| The editor says "Disconnected"                                     | It was opened from a host that is not allowed            | Open the printed address. Other hosts need `remoteAccess` in `tenaoshi.config.json`                    |
| A Svelte or Astro page fails to compile after the plugin was added | An old Tenaoshi version stamped tags that it must not    | Update `tenaoshi`                                                                                      |
| A save gives `UNSUPPORTED_OPERATION`                               | Tenaoshi cannot make that edit exactly                   | Not a setup problem. See the `tenaoshi` skill                                                          |

A script checks the basic setup and prints what is missing:

```bash
node <tenaoshi skill folder>/scripts/verify-setup.mjs
```
