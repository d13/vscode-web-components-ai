# Integrating with the MCP Server

> Using version 1.2.1 of the extension? Read [its guide](https://github.com/d13/vscode-web-components-ai/blob/v1.2.1/docs/configure-mcp.md) instead.

Web Component AI Tools gives AI agents the web components your project uses, through an MCP server that reads the project's Custom Elements Manifests. The server is the `wcai` command from [`@wc-ai/cli`](https://www.npmjs.com/package/@wc-ai/cli). It runs over stdio, so each agent starts its own server in the project it's working in. There's nothing to start, stop or keep running.

## MCP tools

| Tool              | Returns                                                                                               |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `find_components` | Components matching a need, such as "modal dialog", best matches first                                |
| `get_component`   | A component's attributes, properties, methods, events, slots and CSS API, only the sections asked for |
| `get_setup`       | The import that loads the component, checked against the installed package, and its version           |
| `get_usage`       | The library's own examples, the components it uses, its docs link, and where the project uses it      |
| `find_usages`     | Every place the project uses a component, by file and line                                            |
| `list_libraries`  | The libraries the project can use, with their component counts                                        |

## VS Code (including Copilot)

No setup needed. The extension registers the server for each project folder, running on VS Code's own Node.js. VS Code starts it when a chat first needs it. Run `MCP: List Servers` from the command palette to see it, named `wcai`, and choose it, then _Show Output_, for its log.

With Copilot's permissions set to manual, it asks before each tool call. The tools change nothing. **Chat: Manage Tool Approval** can [allow them all](#allow-the-tools-without-asking).

### When the project also has `.mcp.json`

Recent versions of VS Code read `.mcp.json` too, so a project set up for Claude Code has two servers named `wcai`. VS Code uses one of them, so chat gets each tool once. Copilot's newer chat uses the extension's. VS Code's own chat uses the one in `.mcp.json`, which needs Node.js 22 or later, and `npx`. Without `npx`, VS Code says `The command "npx" needed to run wcai was not found.`

That server doesn't read your user settings, so _Exclude for Me Only_ and offline mode in your user settings don't apply to it. To keep it off jsDelivr, [turn on offline mode in the project's settings](#dependencies-that-arent-installed).

To use the extension's server in VS Code's own chat too, for example if `npx` isn't installed or you rely on those settings:

1. Run `MCP: List Servers`. If the list ends with _Show locally configured servers..._, choose that.
2. Choose the `wcai` under _Web Component AI Tools_, then _Enable Server (Workspace)_. That turns the other one off.

To switch back, do the same with the `wcai` under `.mcp.json`. If `chat.mcp.collisionBehavior` is set to `suffix`, both run.

In a window with several folders, the extension's servers are named after them, such as `wcai (app)`, and run beside the one from `.mcp.json`.

## Upgrading from 1.2.1

Version 1.2.1 ran an HTTP server inside the extension, and its _Copy Config_ added entries named `mcp-wcai-http` and `mcp-wcai-sse` that point at `http://127.0.0.1:<port>`. That server is gone, so those entries no longer work.

Run **Clean Up Old Setup…** from the Agents view's `···` menu, or **Web Component AI Tools: Clean Up Old Setup…** from the command palette. The Agents view also flags old entries in the project configs of the agents it lists, and in your home and VS Code user folders, with a trash icon that cleans up that one file. It doesn't show the ones in a project's `.vscode/mcp.json`, Trae or Void configs, or in Amp's and Augment's settings, but the command finds those too. The command looks in your project folders, your home folder and VS Code's settings for entries with those names, or that point at the port and host 1.2.1 saved in your settings, and for the old settings themselves, such as `wcai.mcp.port`. It checks only the projects you have open, so run it in each project you use with agents. The extension remembers the old port and host for `sse-server`, the name the old Claude Code instructions used, so it still finds that one in your other projects after the settings are gone. It lists everything it finds and removes only what you leave ticked. The originals are copied to the extension's storage folder first, and **Show Backup** in the message afterwards opens it. In a remote window, the message says where it is instead, and **Copy Backup Path** copies that.

- Files with comments, and Claude Code's `~/.claude.json`, aren't edited. The command lists the entries in them for you to remove by hand. So are entries in the Amp and Augment settings when those extensions aren't installed, because VS Code can't edit them then.
- An entry with a name you chose is found only while `wcai.mcp.port` is still in your settings and matches it. If you have several projects with those, leave that setting unticked until the last one.
- If `wcai.mcp.port` was gone before this computer upgraded, look for `sse-server`, and any names you chose, yourself. They point at `http://127.0.0.1:<port>/mcp` or `/sse`. That's the case if you turned off `wcai.mcp.storeHostAndPortOnStart`, or if Settings Sync removed the setting after you cleaned up on another computer.
- In a remote window (SSH, WSL or a dev container), the home folder is the remote machine's. Run the command there, and again in a local window for agents on your own computer.

Then set the agents up again as below. `npx -y @wc-ai/cli init` also removes entries named `mcp-wcai-http` or `mcp-wcai-sse` from the project configs it writes.

Libraries you excluded in 1.2.1 were usually saved in your user settings, which other agents no longer read. To exclude one for every agent, right-click it in the Components view and choose _Include Library_, then _Exclude from Project_.

## Set up other agents

In VS Code, run **Set Up Agents…** from the Agents view, or run `Web Component AI Tools: Set Up Agents…` from the command palette. Pick your agents, and the extension adds the server to their project configs. The **+** on an agent in the view sets up just that one.

From a terminal, in your project folder:

```sh
npx -y @wc-ai/cli init
```

With no agents named, `init` sets up the agents your project already uses, or Claude Code if it finds none. Name them to choose: `npx -y @wc-ai/cli init cursor codex`.

| Agent                                   | Name     | Config written            |
| --------------------------------------- | -------- | ------------------------- |
| Claude Code (also Copilot CLI and Qwen) | `claude` | `.mcp.json`               |
| Grok Build (formerly Cursor)            | `cursor` | `.cursor/mcp.json`        |
| Codex                                   | `codex`  | `.codex/config.toml`      |
| Gemini CLI                              | `gemini` | `.gemini/settings.json`   |
| Kiro                                    | `kiro`   | `.kiro/settings/mcp.json` |

Both ways merge into existing files and never overwrite an existing `wcai` entry. Claude Code asks you to approve a project's MCP servers the first time. Copilot CLI loads the server once you trust the folder. Configs with comments are left alone for you to edit. They also add a short block to `AGENTS.md` telling agents when to use the tools, and point `CLAUDE.md` at it when one exists, unless none of the agents could be set up. Commit the files so everyone on the project gets the server.

### Grok Build

Grok Build starts a project's servers switched off, so turn `wcai` on:

- **In the app**: open **Customize** in the sidebar, then **MCPs**, and turn on _wcai_.
- **In the older `cursor-agent` command**: run `cursor-agent mcp enable wcai`.

`cursor-agent` reads `.cursor/mcp.json` only at the root of the git repository. In a monorepo, run `npx -y @wc-ai/cli init cursor` there, not only inside a package. The server finds the libraries your packages use from the root. If the nearest repository is your home folder, make the project its own repository with `git init` instead. Grok Build's terminal UI, `grok`, reads `.cursor/mcp.json` too.

## Allow the tools without asking

Agents can ask before each tool call. The tools are marked read-only, but that doesn't stop Claude Code, Copilot CLI, Grok Build or VS Code's newer Copilot chat from asking. To allow them all:

- **VS Code**: run **Chat: Manage Tool Approval**, expand _wcai_, tick _Run any tool without approval_ and choose _OK_.
- **Claude Code**: start it with `--allowedTools "mcp__wcai__*"`.
- **Copilot CLI**: start it with `--allow-tool=wcai`.
- **Grok Build**, in the app: open its settings, then **Agents**. Under _Execution and Approvals_, add `wcai:*` to _MCP Allowlist_. If _Run Mode_ is _Auto-Review_, expand _Allowlist Options_ to see it. In _Ask Every Time_, Grok Build asks anyway.

## Manual configuration

Most agents take this configuration in their MCP settings:

```json
{
  "mcpServers": {
    "wcai": {
      "command": "npx",
      "args": ["-y", "@wc-ai/cli", "mcp"]
    }
  }
}
```

`Web Component AI Tools: MCP Server Help` → **Copy Config** copies it. The message that follows offers **Copy with --root**, for an agent's settings for all projects.

The server finds the project from `--root`, then the `CLAUDE_PROJECT_DIR` variable, then the folder the agent starts it in. Project-level configs need nothing more. A config that applies to all your projects, such as a user-level settings file, starts the server outside any project, so add `--root` with the project's path: `"args": ["-y", "@wc-ai/cli", "mcp", "--root", "/path/to/project"]`.

Set agents up in your project, not in your home folder. `init --root ~`, or _Set Up Agents…_ with your home folder open, writes configs without `--root`. When an agent starts the server in your home folder from one of them, every tool only answers that it needs a project folder.

The server needs Node.js 22 or later.

### Claude Code

`init` writes `.mcp.json`. To add the server with Claude Code's own command instead:

```sh
claude mcp add --scope project wcai -- npx -y @wc-ai/cli mcp
```

### Codex

`init` writes `.codex/config.toml`. Codex can also add it:

```sh
codex mcp add wcai -- npx -y @wc-ai/cli mcp
```

### Gemini CLI

`init` writes `.gemini/settings.json`.

### Devin Desktop (formerly Windsurf)

Add the configuration above, with `--root`, to `~/.config/devin/mcp_config.json`, or `%APPDATA%\devin\mcp_config.json` on Windows. In versions still named Windsurf, use `~/.codeium/windsurf/mcp_config.json`.

### Cline

Click the _MCP Servers_ icon in Cline's top bar, open _Installed_, click _Configure MCP Servers_, and add the configuration above, with `--root`, to `cline_mcp_settings.json`.

### Claude Desktop

Add the configuration above, with `--root`, to Claude Desktop's MCP server settings.

### Void

Add the configuration above to `.void-editor/mcp.json`.

### Trae

In the side chat, click the _Settings_ icon and choose _MCP_. Click _+ Add_, choose _Add Manually_, and paste the configuration above.

### Augment

Add the server under `augment.advanced` in VS Code's `settings.json`:

```json
"augment.advanced": {
  "mcpServers": {
    "wcai": {
      "command": "npx",
      "args": ["-y", "@wc-ai/cli", "mcp", "--root", "/path/to/project"]
    }
  }
}
```

### Amp

Add the server to `amp.mcpServers` in `.amp/settings.json` in your project, or in `settings.json`:

```json
"amp.mcpServers": {
  "wcai": {
    "command": "npx",
    "args": ["-y", "@wc-ai/cli", "mcp"]
  }
}
```

## Describe your own components

The extension and the server read components from [Custom Elements Manifests](https://github.com/webcomponents/custom-elements-manifest), files usually named `custom-elements.json`. Many component libraries publish one. For your own components, generate it from your source with one of these projects:

- **[Custom Elements Manifest analyzer](https://custom-elements-manifest.open-wc.org/analyzer/getting-started/)**, by Open Web Components, reads plain custom elements, and Lit, FAST, Stencil and Catalyst with an option. In your project folder, run `npx @custom-elements-manifest/analyzer analyze`, and add `--litelement` if you use Lit.
- **[CEM Generator](https://www.npmjs.com/package/@wc-toolkit/cem-generator)**, by Web Components Toolkit, uses your TypeScript setup and has plugins for Lit, FAST, Stencil and more. Run `npx @wc-toolkit/cem-generator-cli init` to set it up.
- **[Stencil](https://stenciljs.com/docs/docs-custom-elements-manifest)** can write one as part of its build.

The Components view shows your components once the file is in the project. Descriptions in your code comments become the ones agents read. Generate the file again when your components change, for example in your build.

A library that says _can't be read_ has a manifest that isn't valid. Hover over it for the reason, or click it to open the file.

## Excluding libraries

Exclude a library in the Components view, and the tools stop returning its components:

- **Exclude from Project**, in the right-click menu or by clicking the eye, saves to the project's `.vscode/settings.json`. Every agent sees it, and so does everyone on the project if you commit the file.
- **Exclude for Me Only**, in the right-click menu or by Alt-clicking the eye, saves to your user settings. It applies to VS Code only, because agents started outside VS Code don't read them.

**Include Library** removes it from both. VS Code's server restarts with the new list each time.

Both save in `wcai.manifests.exclude`, and the two lists add up. You can also edit the project's yourself:

```json
{ "wcai.manifests.exclude": ["@shoelace-style/shoelace", "docs/custom-elements.json"] }
```

Each entry is a package name, a manifest's path relative to the project folder, or a manifest's URI. A URI from another machine matches by the package it's in. For the project's own manifests, use a relative path in shared settings.

Only the settings in the folder you open count. Excludes at a monorepo's root don't apply when you open one of its packages, so add them to that package's settings too.

For a server started by hand, `--exclude <library>` does the same. Repeat it for more.

## Components that extend another one

`get_component` includes the public API a component inherits from its superclasses and mixins, such as your own button extending Web Awesome's. It follows the ones each manifest names, in the same manifest or in another package's. This needs `@wc-ai/cli` 0.3.3 or later.

- **When a superclass from another package can't be found**, a note says that the list may be incomplete and names it.
- **A library you exclude** still completes the components that extend its own, so you can hide a library and offer only your wrappers.
- **A component whose manifest entry already lists inherited members** keeps that list for parents in the same manifest. Some analyzers leave inherited slots and CSS parts out of it.
- **With pnpm**, a library's own superclass in another package may not be found.
- **A component that renders another one inside it** doesn't inherit its API, so its manifest has to list the attributes and slots it passes on.

## Dependencies that aren't installed

When a dependency isn't in `node_modules`, as in a fresh clone, the server reads its manifest from [jsDelivr](https://www.jsdelivr.com/) at the version in `package-lock.json`, or the range in `package.json`. jsDelivr sees the names of those dependencies.

When the project folder is one package of a monorepo, dependencies and the `package-lock.json` are also found in the folders above it. The search goes up to the top of the git repository. Outside git, or when the package is a git repository itself, such as a submodule, it goes up to the npm, Yarn or pnpm workspace that lists the package. It never looks in your home folder or at the top of a disk. This needs `@wc-ai/cli` 0.3.4 or later. With an older version, or a Lerna monorepo that's outside git and has no `workspaces`, open or start in the monorepo's root.

The names of private packages stay private in most npm projects:

- **With a `package-lock.json`, in the project folder or above it in a monorepo:** jsDelivr is asked only for packages which that file shows come from npm's public registry. Others, such as those from a private registry or a git repository, or not in the file yet, appear once they're installed. This needs `@wc-ai/cli` 0.3.3 or later, or 0.3.4 when the file is above the project folder.
- **Excluded libraries:** jsDelivr isn't asked for them. This needs 0.3.3 or later too.
- **Private packages hosted on npmjs.org:** the server can't tell that they're private, so exclude them or turn on offline mode.
- **Without a `package-lock.json`, as with pnpm or Yarn:** jsDelivr is asked for every package, so exclude the private ones or turn on offline mode.

To turn off these lookups for everyone on the project, and every agent, turn on `wcai.mcp.offline` in the project's `.vscode/settings.json`. This needs `@wc-ai/cli` 0.3.1 or later. In a monorepo, the one at the root is enough, from 0.3.4:

```json
{ "wcai.mcp.offline": true }
```

The value nearest the folder you open counts, so a package can set its own. If a file can't be read before a value is found, nothing is looked up.

In your user settings, it applies only to the server the extension runs. For one agent, add `--offline` to the server's arguments, or set `WCAI_OFFLINE=1` in its environment.
