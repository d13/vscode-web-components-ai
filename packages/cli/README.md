<img src="https://raw.githubusercontent.com/d13/vscode-web-components-ai/main/images/wcai-icon.png" alt="" width="96" height="96">

# @wc-ai/cli

Gives AI agents the web components your project actually uses. `wcai` reads the Custom Elements Manifests (`custom-elements.json`) in your project and its dependencies, at the versions you have installed, and answers over MCP and on the command line: which components exist, each one's API, examples, and the import that loads it.

Agents then write markup with your real tags, attributes, events and slots, instead of guessing.

## Set up your agent

In your project folder:

```sh
npx -y @wc-ai/cli init
```

This adds the `wcai` MCP server to the configs of the agents your project already uses, or Claude Code if it finds none, and an instructions block to `AGENTS.md` once at least one agent is set up. It merges into existing files and never overwrites an existing entry, except that it removes `mcp-wcai-http` and `mcp-wcai-sse`, which version 1.2.1 of the VS Code extension had people add, because the server they point at is gone. Name agents to choose them yourself:

```sh
npx -y @wc-ai/cli init claude cursor codex gemini kiro
```

`cursor` is Grok Build, formerly Cursor.

| Agent                                   | Config written            |
| --------------------------------------- | ------------------------- |
| Claude Code (also Copilot CLI and Qwen) | `.mcp.json`               |
| Grok Build (formerly Cursor)            | `.cursor/mcp.json`        |
| Codex                                   | `.codex/config.toml`      |
| Gemini CLI                              | `.gemini/settings.json`   |
| Kiro                                    | `.kiro/settings/mcp.json` |

Any other MCP client can run the server directly:

```json
{ "mcpServers": { "wcai": { "command": "npx", "args": ["-y", "@wc-ai/cli", "mcp"] } } }
```

In VS Code, the [Web Component AI Tools](https://marketplace.visualstudio.com/items?itemName=d13.vscode-web-components-ai) extension runs this server for you.

## Approving the server and its tools

After `init`, your agent asks you to approve the `wcai` server, or to trust the project folder, before it loads. Grok Build starts it switched off: turn it on in the app, under _Customize > MCPs_, or run `cursor-agent mcp enable wcai`. `cursor-agent` reads `.cursor/mcp.json` only at the root of the git repository, so in a monorepo run `init` there.

Agents can also ask before each tool call. The tools are marked read-only, but that doesn't stop Claude Code, Copilot CLI, Grok Build or VS Code's newer Copilot chat from asking. To allow them all:

| Agent       | How                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------ |
| Claude Code | Start it with `--allowedTools "mcp__wcai__*"`                                                                            |
| Copilot CLI | Start it with `--allow-tool=wcai`                                                                                        |
| Grok Build  | In the app's settings, under _Agents_, add `wcai:*` to _MCP Allowlist_. In _Auto-Review_, it's under _Allowlist Options_ |
| VS Code     | Run _Chat: Manage Tool Approval_, expand _wcai_, tick _Run any tool without approval_ and choose _OK_                    |

## MCP tools

| Tool              | Returns                                                                                               |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `find_components` | Components matching a need, such as "modal dialog", best matches first                                |
| `get_component`   | A component's attributes, properties, methods, events, slots and CSS API, only the sections asked for |
| `get_setup`       | The import that loads the component, checked against the installed package, and its version           |
| `get_usage`       | The library's own examples, the components it uses, its docs link, and where the project uses it      |
| `find_usages`     | Every place the project uses a component, by file and line                                            |
| `list_libraries`  | The libraries the project can use, with their component counts                                        |

The server speaks MCP 2026-07-28 and the 2025 revisions over stdio, and reads the project fresh on every call.

`get_component` and `wcai get` include the public API a component inherits from the superclasses and mixins its manifest names, in the same manifest or in another package's, and say when a superclass from another package can't be found.

## Commands

```sh
wcai list                          # libraries and their manifests
wcai search modal dialog           # find components
wcai get wa-dialog                 # a component's API
wcai get wa-dialog --sections attributes,slots
wcai setup wa-dialog               # the import that loads it
wcai usage wa-dialog               # examples and where it's used
wcai init [agents...]              # set agents up
wcai mcp                           # run the MCP server on stdio
```

Add `--json` for machine-readable output. Run without installing with `npx -y @wc-ai/cli <command>`.

The project folder is `--root`, then `$CLAUDE_PROJECT_DIR`, then the working directory. To use your home folder or the top of a disk, name it with `--root`.

## Excluding libraries

To keep agents away from a library, pass `--exclude` to any command, `mcp` included, once for each library:

```sh
wcai list --exclude @shoelace-style/shoelace --exclude docs/custom-elements.json
```

`wcai` also leaves out the libraries listed in the project's `.vscode/settings.json`:

```json
{ "wcai.manifests.exclude": ["@shoelace-style/shoelace", "docs/custom-elements.json"] }
```

Each entry is a package name, a manifest's path relative to the project folder, or a manifest's URI. The VS Code extension's _Exclude from Project_ writes package names and relative paths here, so everyone on the project shares them. A URI from another machine matches by the package it's in.

## Dependencies that aren't installed

When a dependency isn't in `node_modules`, as in a fresh clone or a CI job before install, `wcai` reads its manifest from [jsDelivr](https://www.jsdelivr.com/) at the version in `package-lock.json`, or the range in `package.json`. jsDelivr sees the names of those dependencies. In a project with a `package-lock.json`, including one at the root of its monorepo, it's asked only for packages which that file shows come from npm's public registry, and it's never asked for excluded libraries. It can't tell that a package hosted on npmjs.org is private, and without a `package-lock.json`, as with pnpm or Yarn, it's asked for every package. In those cases, exclude the private ones or turn this off, with `--offline` or `WCAI_OFFLINE=1`, or for everyone on the project with `"wcai.mcp.offline": true` in its `.vscode/settings.json`, or in the one at the root of its monorepo.

## Requirements

Node.js 22 or later.

## License

MIT
