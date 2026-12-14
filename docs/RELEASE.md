# Preparing an npm release

The candidate is the unscoped public package `tenaoshi@0.1.1` on
[registry.npmjs.org](https://registry.npmjs.org/tenaoshi). The registry returned
404 on 2026-12-13. That response does not reserve the name or establish publishing
rights. Keep the local archive instructions until the registry checks below pass.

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
  tag and the release notes agree. The initial stable tag would be `v0.1.1`.
- Review [LICENSE](../LICENSE) (Apache-2.0) and [NOTICE](../NOTICE), including
  the Glide attribution. Check the CLI, root API, Vite and Babel plugins, Next
  loader, editor JS and CSS. Both `skills/` and `dist/skills/` ship the skill
  instructions, references and scripts. Evaluation fixtures stay in the repository.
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

## Switch both guides together

From the released checkout, check the exact version, repository, provenance,
published archive and default tag. Inspect the public tarball against the reviewed
file list and contents. Investigate any unexpected difference before recommending it.

```sh
version=$(node -p "require('./package.json').version")
pnpm view "tenaoshi@$version" version repository dist --json --registry=https://registry.npmjs.org/
pnpm view tenaoshi dist-tags --json --registry=https://registry.npmjs.org/
sample=$(mktemp -d)
cp -R examples/first-edit/. "$sample/"
cd "$sample"
pnpm add -D -E "tenaoshi@$version" --registry=https://registry.npmjs.org/
pnpm run dev
```

Use a fresh sample without a lockfile or node_modules. Follow the
[first edit](INSTALL.md#try-a-first-edit) through reload and stop the server.
Confirm the installed version and registry integrity in the new lockfile.

Once that works and `latest` points to the verified version, change
[README](../README.md), [日本語 README](../README.ja.md), [Install](INSTALL.md),
[日本語の導入手順](INSTALL.ja.md) and the [setup skill](../skills/tenaoshi-setup/SKILL.md)
in one PR. Lead with `pnpm add -D tenaoshi` for both the sample and existing
apps, including Next.js. Keep the local build as a fallback. Remove dated 404
claims and test the unpinned command in a second fresh sample. The first archive
retains the guides it shipped with. Include the revised guides in the next
approved package version.
