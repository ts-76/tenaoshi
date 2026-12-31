# Preparing @tenaoshi/token-discovery for npm

The [standalone package](../packages/token-discovery/README.md) has its own version, distribution archive and npm scope. The [editor release workflow](RELEASE.md) publishes only `tenaoshi`. The [token workflow](../.github/workflows/token-package.yml) builds and checks an archive without publishing it.

## Before the first release

1. Confirm that the release operator controls the `@tenaoshi` scope and can create a public package in it. Check the exact name and version against the public registry. A 404 from an anonymous request only indicates the absence of a publicly readable record. It does not establish ownership or permission to publish. Stop on conflicting ownership, an existing version or an unexpected response.
2. Check the package version, [bilingual changelog](../packages/token-discovery/CHANGELOG.md), license, repository directory, Node.js support and public access setting. Record the reviewed revision. Use a clean checkout and the project's Node.js and pnpm versions.
3. Run the commands below from the repository root. Use a new output directory so an old candidate cannot be mistaken for the new one.

```sh
vp install --frozen-lockfile
name=$(node -p "require('./packages/token-discovery/package.json').name")
version=$(node -p "require('./packages/token-discovery/package.json').version")
npm view "$name" dist-tags maintainers --registry=https://registry.npmjs.org/
npm view "$name@$version" version --registry=https://registry.npmjs.org/
```

After reviewing both registry responses, create the candidate.

```sh
out=$(mktemp -d)
archive="$out/token-discovery.tgz"
node scripts/check-token-package.mjs "$archive" &&
  tar -tzf "$archive" &&
  (cd "$out" && shasum -a 512 token-discovery.tgz > token-discovery.tgz.sha512)
```

The check validates the full file list, builds from source, installs the package in isolation and checks ESM, declarations, the three CLIs and generated React output. It compares the offline npm publish dry run with the installed archive. Check the archive in a separate app using the [quick start](../packages/token-discovery/README.md#quick-start). Record the filename, version, SHA-512 and reviewed revision together.

Alternatively, use the manual **Verify token discovery package** workflow on the reviewed revision. Download its artifact within seven days and compare the checksum with the workflow summary. Verify the extracted archive with `shasum -a 512 -c token-discovery.tgz.sha512`. If rebuilding, repeat all checks and record the new digest.

## Release decision and follow-up

Keep publication separate from validation. Before authorizing a release, confirm the package-specific publishing identity, approval process, provenance and intended dist-tag. The current verification workflow has no publish step. The editor's npm configuration does not establish publishing authority for this package. Hand off only the reviewed archive and digest.

After an authorized public release, set `archive` to the reviewed file and run the following from the same shell with `name` and `version` set as above. Use the approved tag in place of `latest` if different.

```sh
(
  set -eu
  registry=https://registry.npmjs.org/
  expected="sha512-$(openssl dgst -sha512 -binary "$archive" | openssl base64 -A)"
  test "$(npm view "$name@$version" dist.integrity --registry="$registry")" = "$expected"
  test "$(npm view "$name@latest" version --registry="$registry")" = "$version"
  cd "$(mktemp -d)"
  pnpm init
  pnpm add -D "$name@$version" --registry="$registry"
  pnpm exec tenaoshi-design --help
  pnpm exec tenaoshi-token-audit --help
  pnpm exec tenaoshi-figma-sync --help
)
```

Confirm provenance against the approved repository and revision, then repeat the CSS quick start with the registry installation. Stop promotion on a mismatch and keep the reviewed archive for investigation.
