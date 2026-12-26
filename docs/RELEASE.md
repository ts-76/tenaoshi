# Preparing an npm release

[Tenaoshi](https://www.npmjs.com/package/tenaoshi) is published as the unscoped public package `tenaoshi`. Use this checklist for subsequent releases.

## Verify without publishing

Use a clean checkout of the proposed commit, Node.js 24.11 or newer, the
repository's pnpm 12 version and Vite+. Run from the repository root.

```sh
git status --short
vp install --frozen-lockfile
vp exec playwright install chromium
vp run verify:release
vp pm pack --json -- --ignore-scripts
```

Record the commit, version, file list and integrity from the pack output.
Inspect unexpected additions before proceeding. The first-edit test installs
a freshly packed archive into a temporary React app outside the workspace.
It checks the public registry settings, license, both READMEs, entry points,
editor assets and skills. Chromium changes the width from 180px to 240px,
checks that only the CSS changed and reloads the page. The test does not
publish. Remove the local archive after inspection or move it outside the checkout.

- Confirm the intended version in [package.json](../package.json), the proposed
  tag and the release notes agree.
- Review [LICENSE](../LICENSE) (Apache-2.0) and [NOTICE](../NOTICE), including
  the Glide attribution. Check the CLI, root API, Vite and Babel plugins, Next
  loader, editor JS and CSS. The package ships the skill
  instructions, references and scripts under `dist/skills/`. Evaluation fixtures stay
  in the repository.
- Check the public registry again. If the package exists, confirm the maintainers
  control it and the proposed version is unused. Stop on another owner's package,
  unexpected responses or authentication errors. Revisit the name before proceeding
  if ownership is uncertain.

## Publish only after a separate release decision

Publishing a GitHub Release **or** manually dispatching
[Publish Package](../.github/workflows/publish.yml) can publish to npm.
Neither is a dry run. Confirm the repo's npm publishing credentials, package
permissions and provenance setup before approving either path. Local verification
does not establish those permissions.

1. After approval, tag the reviewed commit and publish its GitHub Release.
   Use a single trigger. The workflow verifies the release, rebuilds from the
   same ref in a separate job and publishes publicly with provenance.
2. Check both jobs and the actual registry record. A successful job can mean
   the version already existed. If a job fails, inspect the registry before
   retrying. Never overwrite a released version. Use a new patch version for a fix.

## Verify the public package

From the released checkout, check the exact version, repository, provenance,
published archive and default tag. Inspect the public tarball against the reviewed
file list and contents. Investigate any unexpected difference before recommending it.

```sh
version=$(node -p "require('./package.json').version")
pnpm view "tenaoshi@$version" --json --registry=https://registry.npmjs.org/
pnpm view tenaoshi dist-tags --json --registry=https://registry.npmjs.org/
sample=$(mktemp -d)
cp -R examples/first-edit/. "$sample/"
cd "$sample"
pnpm add -D -E "tenaoshi@$version" --registry=https://registry.npmjs.org/
pnpm exec tenaoshi doctor
pnpm run dev
```

Use a fresh sample without a lockfile or node_modules. Follow the
[first edit](INSTALL.md#try-a-first-edit) to change the button width to `240px`.
Reload the separate **Live Preview** tab and verify the width persists. In the
original editor tab, click **Undo**. Check that both previews and `card.css`
return to `180px` and that `App.jsx` is unchanged. Stop the server.
Confirm the installed version and registry integrity in the new lockfile.

Repeat the edit, reload and Undo checks in another fresh sample with
`pnpm add -D tenaoshi`. Confirm that `latest` installs the intended version.

When setup changes, update the [README](../README.md), [日本語 README](../README.ja.md),
[Install](INSTALL.md), [日本語の導入手順](INSTALL.ja.md) and [setup skill](../skills/tenaoshi-setup/SKILL.md)
in one PR. Keep local builds as a fallback. Changes to bundled documentation
reach npm with the next approved release.
