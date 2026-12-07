# Tenaoshi tests

`vp test` runs the Vitest suites under this directory. Workspace aliases in the root [vite.config.ts](../../vite.config.ts) point to source.

| Area               | Representative tests                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Style routing      | [Style destinations](style-destinations.test.ts), [StyleX](stylex.test.ts), [style sources](style-sources.test.ts)                                                   |
| Writes and history | [Mutation service](mutation-service.test.ts), [source layout](layout-source.test.ts), [structural edits](transaction-structures.test.ts), [history](history.test.ts) |
| Template writes    | [Vue](vue-transactions.test.ts), [Svelte](svelte-transactions.test.ts), [Astro](astro-transactions.test.ts), [plain HTML](html-transactions.test.ts)                 |
| Editor and server  | [Staged edits](staged-edits.test.ts), [source mapping](source-mapping.test.ts), [plugin](plugin.test.ts), [server security](server-security.test.ts)                 |

After `vp run build`, `vp run test:artifact` checks the bundled editor. The [consumer](../../scripts/consumer-acceptance.mjs) and [hosted](../../scripts/hosted-acceptance.mjs) acceptance scripts exercise the editor in Chromium. The [annotation acceptance script](../../scripts/annotation-acceptance.mjs) exercises the notes and MCP workflow.
