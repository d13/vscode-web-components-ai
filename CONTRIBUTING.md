# Contributing

Thank you for your interest in contributing to this project!

## Following extension guidelines

Please note the [Code of Conduct](CODE_OF_CONDUCT.md) document, please follow it in all your interactions with this project.

Ensure that you've read through the extensions guidelines and follow the best practices for creating your extension.

- [Extension Guidelines](https://code.visualstudio.com/api/references/extension-guidelines)

## Getting Started

### Prerequisites

- [NodeJS](https://nodejs.org/), `>= 22.15.1`
- [Corepack](https://nodejs.org/docs/latest-v22.x/api/corepack.html), `>= 0.31.0`
- [pnpm](https://pnpm.io/), `>= 11.5.1` (installs using corepack)

For those using [nvm](https://github.com/nvm-sh/nvm), simply run the following command to install the required version of NodeJS:

```
nvm use
```

> 👉 **NOTE!** Corepack version
>
> Check your version of corepack by running `corepack -v` and ensure it is at least `0.31.0`. To update corepack, run `npm install corepack@latest`. You can enable corepack by running `corepack enable`.

### Dependencies

To install the dependencies for this project, run the following command in the root directory:

```bash
pnpm install
```

### Build

From a terminal, where you have cloned the repository, execute the following command to build the project:

```bash
pnpm run build
```

### Watch

During development you can use a watcher to make builds on changes quick and easy. From a terminal, where you have cloned the repository, execute the following command:

```bash
pnpm run watch
```

### Running locally

To run the extension locally, you can use the `Watch & Run` launch configuration Run and Debug sidebar in Visual Studio Code. This will open a new instance of VS Code with your extension loaded.

### Project layout

- `src/` — the VS Code extension.
- `packages/core/` — `@wc-ai/core`, which finds and reads Custom Elements Manifests. It's bundled into the extension and the CLI, and not published on its own.
- `packages/cli/` — `@wc-ai/cli`, the `wcai` command and its MCP server, published on npm. The extension bundles it as `dist/wcai.mjs` and runs it as its MCP server.
- `packages/plugin/` — the `web-components` agent skill and the agent plugin manifests.

### Test

```bash
pnpm test
```

Runs the tests for the extension's pure logic (`tests/unit`), `packages/core` and `packages/cli` on Node's built-in test runner. Before opening a pull request, also run `pnpm run lint`, `pnpm run format:check` and `pnpm run bundle`.

### Trying the CLI

```bash
pnpm --filter @wc-ai/cli build
node packages/cli/dist/wcai.mjs search dialog --root /path/to/a/project
```

### Checking the extension in a running VS Code

`scripts/mcp-vscode-server.mjs` is an MCP server, copied unchanged from GitLens (MIT), that launches VS Code with the extension loaded and lets an agent drive it. Claude Code started in this repo picks it up from `.mcp.json`. See `.claude/skills/live-inspect/SKILL.md` for how to use it.

## Releasing

Pushing a version tag publishes a release from GitHub Actions. See [Releasing](docs/releasing.md) for the steps, the one-time setup and publishing by hand.
