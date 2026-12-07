# Contributing to Tenaoshi

Use Node.js 24.11 or newer and npm 11 or newer. The repository pins the major version in `.node-version`.

```sh
git clone https://github.com/ts-76/tenaoshi.git
cd tenaoshi
npm ci
npm run build
```

Any Node.js manager that reads `.node-version` works, for example `vp env` from Vite+. `npm ci` also enables the Vite+ Git hooks (`vp config` in `prepare`). Before each commit, `vp staged` formats and lints the staged files with the rules in `vite.config.ts`. Use `npx vp hooks disable` to turn the hooks off in one clone. To keep `git blame` on the authored lines, run `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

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
npm run fmt:check
npm run lint
npm run typecheck
npm test
npm run test:artifact
```

Run the artifact check after building. The [test guide](src/__tests__/README.md) points to the suites for source mutation, framework templates and browser integration. `npm run verify:release` also runs the packed consumer and hosted browser checks. Those checks use Playwright Chromium.

## Conventions

- Formatting belongs to Oxfmt through `npm run fmt` (100 columns, single quotes; settings in `vite.config.ts`). Do not hand-format around it.
- `npm run lint` runs Oxlint through Vite+ and fails on any warning. Start a binding with `_` when it is unused on purpose. An `oxlint-disable` comment needs a line that says why.
- Write commit messages as `type(scope): summary`, with the types listed in [.agents/AGENTS.md](.agents/AGENTS.md). Keep formatting-only changes in their own commit, and add a bulk formatting commit to `.git-blame-ignore-revs`.
- Dependabot opens weekly updates. Major upgrades are handled as planned migrations rather than merged one package at a time.

Open issues and pull requests at [ts-76/tenaoshi](https://github.com/ts-76/tenaoshi). Include the app framework, styles involved, editor entry point, expected behavior, and checks you ran. See the [security policy](SECURITY.md) for private reports.
