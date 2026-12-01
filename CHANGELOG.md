# Changelog

## 0.1.0

Initial Tenaoshi version, based on [Glide 2.0.4](https://github.com/SrivarsanK/Glide).

- Uses the `tenaoshi` package and command names. The Vite plugin export is `tenaoshiSourceStamping` and the embedded editor is served at `/__tenaoshi/`.
- Added style destination selection for Tailwind, StyleX, CSS Modules, SCSS and CSS rules. Style edits use authored classes or rules, with checks for read-only sources and cascade conflicts.
- Added inline-style migration for a selected layer and a JSX project scan that can queue findings for an agent.
- Expanded the canvas with flex auto layout, Hug and Fill sizing, and ruler guides.
- Added canvas annotations, MCP batch handoff, and review and application of agent source proposals.

See the [Glide changelog](https://github.com/SrivarsanK/Glide/blob/main/CHANGELOG.md) for the upstream release history.
