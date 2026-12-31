# Contributing to Tenaoshi

Development runs through [Vite+](https://viteplus.dev) (`vp`). Install the global `vp`, which also selects Node.js 24 from `.node-version` and pnpm 12 from `packageManager` in `package.json`. The workspace is defined in `pnpm-workspace.yaml`, which also lists the only dependencies allowed to run install scripts.

```sh
git clone https://github.com/ts-76/tenaoshi.git
cd tenaoshi
vp install
vp run build
```

`vp install` also enables the Git hooks (`vp config` in `prepare`). Before each commit, `vp staged` formats and lints the staged files with the rules in `vite.config.ts`. Use `vp hooks disable` to turn the hooks off in one clone. Add dependencies with `vp add` (`vp add -D` for development; add `-w` at the workspace root), and run package scripts with `vp run <name>`. Note that `vp build` is Vite's own build: Tenaoshi's build is `vp run build`. To keep `git blame` on the authored lines, run `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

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

`vp run build` produces the root `dist/` package, including the CLI, editor assets and declarations.

## Verify a change

```sh
vp fmt --check
vp lint
vp run typecheck
vp test
vp run test:artifact
```

Run the artifact check after building. The [test guide](src/__tests__/README.md) points to the suites for source mutation, framework templates and browser integration. `vp run verify:release` also runs the packed consumer and hosted browser checks. Install Chromium with `vp exec playwright install chromium` first. The consumer checks require pnpm 12 on PATH. They install the tarball in a fresh copy of the [React sample](examples/first-edit), edit the button width in Chromium and verify the saved CSS after reload. Include the relevant regression test and verification results in your PR.

### Browser acceptance

After building, install both browsers with `vp exec playwright install chromium firefox` and run `vp run test:acceptance` for the full CI suite. To reproduce one CI job, use e.g. `TENAOSHI_ACCEPTANCE_SHARD=editing vp run test:acceptance`. List the available jobs with `node scripts/run-acceptance.mjs --matrix`. Each entry in that script belongs to one CI shard. Keep port-sensitive checks marked `serial` so they run alone after the parallel checks on their runner.

For the optional [nine-setup dashboard comparison](docs/DASHBOARD.md), run `vp run test:dashboard` after building and installing Chromium. Pass a setup name to run just one, e.g. `vp run test:dashboard vue`.

## Release notes

Add the release version, UTC publication date, and English and Japanese notes to
[`release-notes.json`](packages/overlay/src/react-editor/release-notes.json). Keep releases newest
first, and use related pull request numbers in `prs`. The editor bundles this file. A note may use
the `annotations` feature ID to offer a shortcut to that panel when it is available.
Use `targets` (`vite`, `astro`, `next`, `tailwind`, or `mcp`) for notes about specific setups.
Set `migration: true` on any note that calls for action when upgrading. The editor always shows
these notes and the breaking changes for the update range.
Keep this data in the same path on each release tag. Earlier editors read it from the
`v<version>` tags of versions listed on npm, so they can display migration instructions
before the user updates. Both the release check and the editor server validate this format.

```sh
node scripts/release-notes.mjs --write
node scripts/release-notes.mjs --release v0.2.0
```

Commit the regenerated `CHANGELOG.md`. The second command prints the bilingual GitHub Releases
body for the requested tag. The release checks require notes for the package version and compare
the changelog with the generated Markdown. Run `vp run verify:release` before tagging or publishing.
Publishing the workspace package to npm also runs this release-note check via `prepublishOnly`.

## Conventions

- Formatting belongs to Oxfmt through `vp fmt` (100 columns, single quotes; settings in `vite.config.ts`). Do not hand-format around it.
- `vp lint` runs Oxlint and fails on any finding. Start a binding with `_` when it is unused on purpose. An `oxlint-disable` comment needs a line that says why.
- Write commit messages as `type(scope): summary`, with the types listed in [.agents/AGENTS.md](.agents/AGENTS.md). Keep formatting-only changes in their own commit, and add a bulk formatting commit to `.git-blame-ignore-revs`.
- Merge pull requests with a merge commit. Squash and rebase merges rewrite commit IDs, which breaks the entries in `.git-blame-ignore-revs`.
- Dependabot opens weekly updates. Major upgrades are handled as planned migrations rather than merged one package at a time.

Open issues and pull requests at [ts-76/tenaoshi](https://github.com/ts-76/tenaoshi). Include the app framework, styles involved, editor entry point, expected behavior, and checks you ran. See the [security policy](SECURITY.md) for private reports.
