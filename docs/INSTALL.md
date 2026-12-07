# Install Tenaoshi

Use Node.js 24.11 or newer, npm 11 or newer, and a Vite or Astro development project.

Build a package from the repository.

```sh
git clone https://github.com/ts-76/tenaoshi.git
cd tenaoshi
npm ci
npm run build
npm pack
```

Then run `npm install -D /path/to/tenaoshi-0.1.0.tgz` in your app, using the actual path to the file printed by `npm pack`.

Add Tenaoshi to the existing plugin list. Keep the framework plugins in place.

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  plugins: [/* existing plugins */ tenaoshiSourceStamping()],
});
```

In Astro, add it to `vite.plugins` in `astro.config.mjs`.

```js
import { defineConfig } from 'astro/config';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  vite: { plugins: [tenaoshiSourceStamping()] },
});
```

Start the development server and open the URL printed after `[Tenaoshi] Editor:`. The usual Vite address is `http://127.0.0.1:5173/__tenaoshi/`. In the default local setup, the editor uses a loopback IP and the preview uses `localhost` so they have separate browser origins. The plugin runs during development. Add the generated `tenaoshi-components.json` index to `.gitignore` if you want to keep it local.

## Separate editor process

With the dev server running, run `npx tenaoshi` from the app directory. This starts the editor on `http://127.0.0.1:7777` by default and proxies the app. It tries the configured app port and then common local ports. Use `npx tenaoshi 4321` to select an app port explicitly. Set `PORT` to change the editor port. Use `tenaoshiSourceStamping({ editor: false })` to keep source stamping and disable the editor on the Vite server.

Both entry points read project settings from `tenaoshi.config.json` or a default export in `tenaoshi.config.ts`, `tenaoshi.config.js` or `tenaoshi.config.mjs`. The CLI uses `port` and `targetPort`. The editor uses settings such as `defaultViewport`.

If the preview is blank, check that the app URL works directly. If you can select elements but the editor cannot locate their source, check that the dev server loaded the plugin and restart it after changing the config. If a source change makes a selection stale, select the element again.

## Coding agents

Run `npx tenaoshi install-skills` to install the bundled [editing](../skills/tenaoshi/SKILL.md), [setup](../skills/tenaoshi-setup/SKILL.md) and [component registry](../skills/tenaoshi-component-segregator/SKILL.md) skills. The installer uses `.agents/skills/` by default and also copies to `.claude/skills/` when it detects Claude Code. Use `--agent agents`, `--agent claude` or `--agent all` to choose.

To connect an MCP client, supply a value for `TENAOSHI_MCP_TOKEN` in the environment of the editor process. Configure the client for HTTP at the editor origin plus `/__tenaoshi/mcp`, with that value as its bearer token. Use **Copy agent prompt** in **Annotations** to queue the selected notes and copy their request.

1. `list_annotation_batches` lists queued batches when the request does not include a batch ID.
2. `get_annotation_batch` reads the notes and their anchors. `begin_annotation_batch` marks them in progress.
3. `read_annotation_source` returns a project source file and its digest.
4. `report_annotation_results` records per-note results and can propose replacement contents for existing source files.
5. Use **Review changes** in Tenaoshi to inspect and apply a proposal.

**Find inline styles…** in **Annotations** scans JSX source files and can queue selected findings for a coding agent. **Move inline styles…** in the properties panel handles eligible declarations on the selected layer in the editor itself.
