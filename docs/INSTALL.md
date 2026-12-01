# Tenaoshi — Installation & Integration Guide

Add **Tenaoshi** (`tenaoshi`) — a local code-native visual editor — to any React, Vue, Svelte, Astro, or HTML Vite project.

> **For AI Agents**: See the comprehensive setup skill at `skills/tenaoshi-setup/SKILL.md` for autonomous 1-prompt installation with prerequisite checks, troubleshooting, and verification.

---

## Quick Start (3 Steps)

### 1. Install

```bash
npm install -D tenaoshi
```

### 2. Add Vite Plugin

> ⚠️ The export name is **`tenaoshiSourceStamping`** — not `tenaoshi`.

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';              // ← your framework plugin
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  plugins: [
    react(),              // your existing framework plugin
    tenaoshiSourceStamping() // ← add this
  ],
});
```

<details>
<summary><strong>Vue / Svelte / Astro / HTML examples</strong></summary>

**Vue**:
```ts
import vue from '@vitejs/plugin-vue';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';
export default defineConfig({ plugins: [vue(), tenaoshiSourceStamping()] });
```

**Svelte**:
```ts
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';
export default defineConfig({ plugins: [svelte(), tenaoshiSourceStamping()] });
```

**Astro** (`astro.config.mjs`):
```ts
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';
export default defineConfig({ vite: { plugins: [tenaoshiSourceStamping()] } });
```

**Plain HTML** (no framework plugin needed):
```ts
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';
export default defineConfig({ plugins: [tenaoshiSourceStamping()] });
```

</details>

### 3. Launch

```bash
# Terminal 1 — Start your app
npm run dev

# Terminal 2 — Start Tenaoshi editor
npx tenaoshi
```

Open **http://127.0.0.1:7777** → visually edit your app and write changes directly to source code.

---

## Configuration (Optional)

Create `tenaoshi.config.json` in your project root:

```json
{
  "port": 7777,
  "targetPort": 5173,
  "historyLimit": 100,
  "snapThresholdPx": 4
}
```

Also supports `tenaoshi.config.ts`, `tenaoshi.config.js`, and `tenaoshi.config.mjs`.

If your dev server runs on a non-standard port:
```bash
npx tenaoshi 3000
```

---

## Auto-Generated Files

| File | Purpose | Commit to Git? |
|---|---|---|
| `tenaoshi-positions.json` | Zero-flicker drag positions (CSS injected via HMR) | Optional — commit to share, `.gitignore` if temporary |
| `tenaoshi-components.json` | Component registry for layer panel | Usually `.gitignore` |

---

## Package Exports

| Import Path | Export | Purpose |
|---|---|---|
| `tenaoshi` | `TenaoshiServer`, adapters, AST writers | Programmatic API |
| `tenaoshi/vite-plugin` | `tenaoshiSourceStamping()` | Vite plugin (source stamping + bridge injection) |
| `tenaoshi/babel-plugin` | default export | Babel plugin for JSX `data-gl-source` stamping |

---

## Troubleshooting

| Problem | Solution |
|---|---|
| `{ tenaoshi } is not exported` | Use `{ tenaoshiSourceStamping }` — that's the actual export name |
| Blank canvas | Start `npm run dev` first, then `npx tenaoshi` |
| Elements not selectable | Ensure `tenaoshiSourceStamping()` is in your Vite plugins |
| Port conflict on 7777 | Set `PORT=8888 npx tenaoshi` or use `tenaoshi.config.json` |
| Edits not writing back | Check target port matches your dev server: `npx tenaoshi 3000` |
| 502 Bad Gateway / Infinite Loading | Handled automatically in v1.0.30 via dual-stack (`localhost` / `127.0.0.1`) proxy fallback |
