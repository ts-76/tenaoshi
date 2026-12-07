# Contributing to Tenaoshi

Use Node.js 24.11 or newer and npm 11 or newer. The repository pins the major version in `.node-version`.

```sh
git clone https://github.com/ts-76/tenaoshi.git
cd tenaoshi
npm ci
npm run build
```

## Package map

| Package                                | Responsibility                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------ |
| `packages/cli`                         | Starts the separate editor and installs agent skills.                                |
| `packages/vite-plugin`                 | Dev-server integration, source stamps and preview bridge injection.                  |
| `packages/babel-plugin`                | JSX source stamping.                                                                 |
| `packages/overlay`                     | Browser editor, canvas, inspector and mutation requests.                             |
| `packages/server`                      | Editor hosting, WebSocket requests, file writes, history and annotation MCP.         |
| `packages/ast-writer`                  | JSX mutations, structural edits and StyleX source writes.                            |
| `packages/adapters/{vue,svelte,astro}` | Template parsing and source edits. The Astro scanner also handles plain HTML.        |
| `packages/core`                        | Configuration, shared types, style utilities, component registry and preview bridge. |

`npm run build` produces the root `dist/` package, including the CLI, editor assets and declarations.

## Verify a change

```sh
npm run typecheck
npm test
npm run test:artifact
```

Run the artifact check after building. The [test guide](src/__tests__/README.md) points to the suites for source mutation, framework templates and browser integration. `npm run verify:release` also runs the packed consumer and hosted browser checks. Those checks use Playwright Chromium.

Open issues and pull requests at [ts-76/tenaoshi](https://github.com/ts-76/tenaoshi). Include the app framework, styles involved, editor entry point, expected behavior, and checks you ran. See the [security policy](SECURITY.md) for private reports.
