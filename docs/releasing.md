# Releasing

GitHub Actions publishes releases with **trusted publishing**. Each registry trusts this repository's release workflow and gives it a short-lived token for that publish, so no long-lived token is stored anywhere.

| Workflow                            | Publishes                                              | Tag          |
| ----------------------------------- | ------------------------------------------------------ | ------------ |
| `.github/workflows/release.yml`     | The extension, to the VS Code Marketplace and Open VSX | `v*.*.*`     |
| `.github/workflows/release-cli.yml` | `@wc-ai/cli`, to npm                                   | `cli-v*.*.*` |

An extension version with an odd minor (1.3.x, 2.1.x) is a pre-release. One with an even minor (2.0.x, 2.2.x) is stable.

Both workflows publish from the `release` environment. The registries check the workflow's file name and the environment, so renaming either one stops releases until the setup below is changed to match.

## One-time setup

### 1. GitHub: the `release` environment

1. In the repository, go to **Settings → Environments → New environment** and name it `release`.
2. Recommended: under **Deployment branches and tags**, choose **Selected branches and tags** and add the tag rules `v*` and `cli-v*`, so only release tags can publish.
3. Optional: add a **Required reviewer**, so every release waits for approval.

There are no secrets to add. The GitHub release uses the built-in `GITHUB_TOKEN`.

### 2. VS Code Marketplace

1. At <https://marketplace.visualstudio.com/manage>, select the **d13** publisher, then **Trusted Publishing**.
2. Expand **Create** and enter:
   - Policy name: `Release workflow`
   - Repository owner: `d13`
   - Repository: `vscode-web-components-ai`
   - Workflow: `release.yml`
   - Environment: `release`
3. Select **Create**. The first successful publish activates the policy permanently.

### 3. Open VSX

1. Sign in at <https://open-vsx.org> and open <https://open-vsx.org/user-settings/trusted-publishers>. You need to own the `d13` namespace.
2. Add a trusted publisher for the repository `d13/vscode-web-components-ai`, workflow `release.yml` and environment `release`.

### 4. npm

1. On npmjs.com, open **@wc-ai/cli → Settings → Trusted Publisher** and choose **GitHub Actions**.
2. Enter the organization or user `d13`, repository `vscode-web-components-ai`, workflow filename `release-cli.yml` and environment `release`, and allow `npm publish`.

Do this just before pushing the first `cli-v*` tag. The configuration expires if nothing is published within 2 days of saving it, and npm doesn't check it until then.

## Before you release

- **Do a dry run first**, as in [Trying it without publishing](#trying-it-without-publishing), and try the package it makes. Both workflows' dry runs come after the merge to `main`, and before the tag.
- **A published version can't be replaced** on the Marketplace, Open VSX or npm. If 1.3.0 is bad, fix it and release 1.3.1. The same goes for the CLI, where a bad release reaches every agent at once: it publishes to `latest`, which `npx -y @wc-ai/cli` runs.

### Release order

When both have changes to release, publish the CLI first. _Set Up Agents…_ points agents at whatever `@wc-ai/cli` is on npm, not at the copy in the extension.

1. [Release the CLI](#releasing-the-cli).
2. Wait until a new, empty npm cache can install it, before tagging the extension. This has to print the new version:

   ```bash
   npm_config_cache=$(mktemp -d) npx -y @wc-ai/cli@latest --version
   ```

   npm can list a version minutes before its file can be downloaded, about 5 minutes for 0.2.1. Until then it fails with `E404`. Wait and try again; don't publish again.

3. [Tag the extension](#releasing-the-extension).

## Releasing the extension

1. In `package.json`, set `version`. Use an odd minor for a pre-release and an even one for stable.
2. In `CHANGELOG.md`, rename `## [Unreleased]` to `## [<version>] - <date>`, add an empty `## [Unreleased]` above it, and update the links at the end of the file. The section becomes the GitHub release's notes, and the release stops if it's missing.
3. Commit, and merge to `main`.
4. Tag that commit and push the tag:

   ```bash
   git tag v1.3.0
   git push origin v1.3.0
   ```

The workflow then:

1. Runs the CI checks: lint, formatting, types, bundle and tests. Nothing is published if one fails.
2. Checks that the tag matches `package.json`, and packages the extension once.
3. Publishes that file to the Marketplace, retrying up to five times, then to Open VSX.
4. Creates a GitHub release with the file and the notes, marked as a pre-release when it is one.

If it reaches only one registry, choose **Re-run failed jobs** on the run. A registry that already has the version is skipped.

## Releasing the CLI

1. In `packages/cli/package.json`, set `version`.
2. In `packages/cli/CHANGELOG.md`, rename `## [Unreleased]` to `## [<version>] - <date>`.
3. Commit, and merge to `main`.
4. Tag that commit `cli-v<version>`, such as `cli-v0.2.0`, and push the tag.

The workflow runs the same checks, checks the tag, packs the package with pnpm, checks that npm will get its README, and publishes it.

## Trying it without publishing

In the repository's **Actions** tab, choose **Release extension** or **Release CLI**, then **Run workflow**, and leave **dry run** ticked. It runs the checks and packages, and attaches the package to the run to download. It doesn't use the `release` environment or contact a registry, so it works before the setup above. The button appears once the workflow is on `main`.

With the box cleared, it publishes, but only when it's run from the matching tag.

## Checking the result

- VS Code Marketplace: the [version history](https://marketplace.visualstudio.com/items?itemName=d13.vscode-web-components-ai&ssr=false#version-history), or `pnpm exec vsce show d13.vscode-web-components-ai`. New versions can take a few minutes to be verified.
- Open VSX: the [extension's page](https://open-vsx.org/extension/d13/vscode-web-components-ai), or `pnpm exec ovsx get d13.vscode-web-components-ai --metadata`.
- npm: `npm view @wc-ai/cli version`, and check that [the package's page](https://www.npmjs.com/package/@wc-ai/cli) shows the README.

## Publishing by hand

The `pub*` scripts in `package.json` are a fallback for the extension. `pnpm run pub` packages it once and publishes that file to both registries, and `pnpm run pub-pre` does the same for a pre-release. If one registry fails, publish the packaged file to that one alone with `pnpm run pub:marketplace` (add `--pre-release` for a pre-release) or `pnpm run pub:ovsx`.

They read tokens from your shell. Never put one in a file in this repository.

- `OVSX_PAT`, for Open VSX: from your avatar, **Settings → Access Tokens → Generate New Token**. Copy it right away, because it's shown only once.
- `VSCE_PAT`, for the VS Code Marketplace: an Azure DevOps personal access token for **All accessible organizations** with the scope **Marketplace → Manage**. These global tokens stop working on **January 27, 2027**, so prefer the workflow.

For the CLI, run `pnpm --filter @wc-ai/cli publish` while signed in to npm. Use pnpm, not npm, so the README and the workspace versions are right.

## References

- [Publishing Extensions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension), VS Code
- [ovsx](https://github.com/eclipse/openvsx/blob/master/cli/README.md), Open VSX
- [Trusted publishing](https://docs.npmjs.com/trusted-publishers/), npm
