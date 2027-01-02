# Change Log

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](http://keepachangelog.com/) and this project adheres to [Semantic Versioning](http://semver.org/).

## [Unreleased]

## [1.3.6] - 2027-01-02

This pre-release makes the extension easier to use: you can search for components, set up an agent in one click, and see what's wrong when something can't be read. It also works properly when you open one package of a monorepo, and sends fewer private package names to jsDelivr.

### Added

- **Find Component…**, in the command palette and on the Components view, finds components by name or by need, so "modal" finds dialogs. Choosing one shows it in the view, and each result can copy its import or insert it at the cursor.
- After inserting a component, the extension offers to copy its import, once for each component and only when the file doesn't have it.
- With several folders open, the Components view groups libraries by folder, and shows a library that only one folder excludes as excluded only there.
- When no components are found, the view links to [how to describe your own](https://github.com/d13/vscode-web-components-ai/blob/main/docs/configure-mcp.md#describe-your-own-components), and with no folder open it offers to open one.

### Changed

- The pop-up about missing dependencies is gone. The Components view has one row for them instead, which opens a terminal with your package manager's install command typed in, for you to run.
- The **+** on an agent sets up that agent straight away, in its row's folder. The row's hover says which files that writes. _Set Up Agents…_ says beforehand which instruction files it writes, and afterwards which files it created and which it updated.
- After _Clean Up Old Setup…_, the steps left are still offered once you've done one, and the message no longer has full paths. **Show Backup** opens the copies. In a remote window, the message says where they are, and **Copy Backup Path** copies that.
- Under Properties, the Components view leaves out those that only mirror an attribute, and keeps undocumented ones in a group of their own. The attribute shows anything only its property said, such as the description. What agents get is unchanged.
- The Components and Agents views use shorter text, so less is cut off in a narrow side bar. A library's version is in its hover. GitHub Copilot says "registered", because VS Code starts the server only when a chat needs it.
- _Locate Custom Elements Manifests_ is now _Look for Component Libraries Again_, which really looks again and says what it found. _MCP Server Information_ and _MCP Integration Help_ are now one command, _MCP Server Help_.
- When a folder isn't trusted, VS Code says why the extension needs it to be.

### Removed

- _List Custom Elements Manifests_. The Components view lists the same libraries, and _Find Component…_ searches them.

### Fixed

- When you open one package of a monorepo, the Components view and the MCP server find the dependencies installed at the monorepo's root, including its other packages. Before, they said that the dependencies weren't installed. They still say so when some are missing.
- In that case, the MCP server also follows the root's `package-lock.json`, so it no longer sends the names of private packages that the file shows to jsDelivr, or those of the monorepo's other packages. [The guide](https://github.com/d13/vscode-web-components-ai/blob/main/docs/configure-mcp.md#dependencies-that-arent-installed) has the details. Agents that start the server with `npx` need `@wc-ai/cli` 0.3.4 or later.
- `wcai.mcp.offline` in the settings at a monorepo's root also applies when you open one of its packages. A package's own settings can still turn it on or off. Agents that start the server with `npx` need `@wc-ai/cli` 0.3.4 or later.
- For dependencies that aren't installed, the MCP server looks up the version that the `package-lock.json` has for each package of a monorepo, when they use different ones. Agents that start the server with `npx` need `@wc-ai/cli` 0.3.4 or later.
- A `custom-elements.json` that can't be read says so in the Components view, with the reason, instead of looking like a library with no components. When that leaves nothing to find, _Find Component…_ and _Look for Component Libraries Again_ name the file.
- An agent's config that isn't valid JSON says so in the Agents view, which can open it. Setting up agents no longer adds instructions to `AGENTS.md` or `CLAUDE.md` when no agent could be set up.
- _Set Up Agents…_ recognises a `wcai` server in Codex's config when all its servers are in one inline table, instead of saying to add it by hand.
- _Copy Import_ is offered only for components that have an import to copy.
- The clean-up and the Agents view say _Devin Desktop (formerly Windsurf)_, like the docs.

## [1.3.5] - 2026-12-29

This pre-release shows what components inherit, so your own wrappers around a library's components come with their full API. It also sends fewer private package names to jsDelivr.

### Added

- The Components view and `get_component` include what a component inherits from its superclasses and mixins, in the same manifest or in another package's, such as your own button extending a library's. Material Web's components now have most of their attributes, properties, methods and events; what its mixins add, such as `disabled`, isn't in its manifest. When a superclass from another package can't be found, `get_component` says that the list may be incomplete. The guide has [the details](https://github.com/d13/vscode-web-components-ai/blob/main/docs/configure-mcp.md#components-that-extend-another-one). Agents that start the server with `npx` need `@wc-ai/cli` 0.3.3 or later.

### Fixed

- In Positron, the extension no longer registers its MCP server or says that the editor's chat can use it, because Positron 2026.12 removed that chat. Use _Set Up Agents…_ for Claude Code or Codex.
- The MCP server sends fewer private package names to jsDelivr. In a project with a `package-lock.json`, dependencies that aren't installed are looked up there only when that file shows they come from npm's public registry. Excluded libraries aren't looked up either. Without a `package-lock.json`, or for private packages hosted on npmjs.org itself, exclude them or turn on `wcai.mcp.offline` to keep their names private. Agents that start the server with `npx` need `@wc-ai/cli` 0.3.3 or later.

## [1.3.4] - 2026-12-29

This pre-release reminds agents to check whether a library needs a stylesheet or theme, so components are less likely to end up unstyled. It also corrects the steps for Grok Build and fixes a problem with cleaning up an old setup.

### Changed

- `get_setup`, and the block _Set Up Agents…_ adds to AGENTS.md, remind agents to check whether a library also needs a stylesheet or theme. The `web-components` skill says the same. Run _Set Up Agents…_ again to update your block. Agents that start the server with `npx` get the `get_setup` reminder from `@wc-ai/cli` 0.3.2.
- After setting up Grok Build, _Set Up Agents…_ says to turn the server on under _Customize > MCPs_ in the app, because Grok Build starts it switched off. The guide covers [turning it on](https://github.com/d13/vscode-web-components-ai/blob/main/docs/configure-mcp.md#grok-build), [allowing the tools without asking](https://github.com/d13/vscode-web-components-ai/blob/main/docs/configure-mcp.md#allow-the-tools-without-asking), and where `cursor-agent` looks for the config in a monorepo.
- _Set Up Agents…_ says when a project's configs still have 1.2.1 entries that it left alone, and offers to clean them up.

### Fixed

- _Clean Up Old Setup…_ remembers the address 1.2.1 used, so cleaning up one project no longer hides the `sse-server` entry from the old Claude Code instructions in the next.
- The log names the editor instead of saying "undefined".
- _What's New_, in the message after an upgrade, opens the changelog on Linux too.
- The Components view no longer shows stray backticks when it finds no components, or in the tooltip of a folder whose dependencies aren't installed.

## [1.3.3] - 2026-12-28

This pre-release stops VS Code listing the MCP server twice in projects set up for Claude Code, and lets a project turn off jsDelivr lookups for every agent.

### Changed

- The MCP server is named `wcai` in VS Code, the name _Set Up Agents…_ gives it. In a project with a `wcai` server in `.mcp.json`, VS Code now uses one of the two, so chat doesn't get every tool twice. The guide says [which one, and how to switch](https://github.com/d13/vscode-web-components-ai/blob/main/docs/configure-mcp.md#when-the-project-also-has-mcpjson). VS Code's own chat uses the one in `.mcp.json`, which doesn't read your user settings, so if you turned on `wcai.mcp.offline` there, turn it on in the project's settings too, or switch to the extension's server. If you had allowed or turned off the tools, you may need to do that again.
- `wcai.mcp.offline` in a project's `.vscode/settings.json` applies to every agent. This needs `@wc-ai/cli` 0.3.1 or later.

## [1.3.2] - 2026-12-28

This pre-release is a preview of 2.0. It improves component search, makes setting up agents safer for your existing files, and shows the agents your project uses first.

### Added

- Adds screenshots to the README, and keywords to find the extension by in the Marketplace.
- _Set Up Agents…_ says that agents will ask you to approve the server before it loads, and can open files that aren't saved as UTF-8.
- Documents how to allow the MCP tools without being asked each time.

### Changed

- The Agents view lists the agents your project uses, and puts the rest in a collapsed _Other supported agents_ row.
- Chat finds components by other common names, such as "modal" for a dialog and "alert" for a callout, and ranks a component first when it matches every word, with at least one in its tag name.
- Chat is told when libraries may be missing because the project has no `node_modules` folder, and that an import may not work if a library isn't installed.
- Clearer messages, tooltips and settings, and the view menu's commands are named in full in the command palette.
- `get_setup` says that the import needs a bundler or an import map, and where to look for a library's stylesheet.
- Cursor is now called Grok Build (formerly Cursor). Its config files are the same.

### Fixed

- Grok Build is no longer said to run the MCP server itself, because it doesn't use servers registered through VS Code's API. Use _Set Up Agents…_ for it.
- The manifest picker's _Locate manifests_ and _Update located manifests_ labels were the wrong way round.
- _Set Up Agents…_ no longer deletes text from an `AGENTS.md` where the `wcai` block's end marker is missing, or that quotes the markers in its text or a code block.
- _Set Up Agents…_ and _Clean Up Old Setup…_ leave files that aren't saved as UTF-8 alone, such as ones Windows PowerShell writes, instead of corrupting them. The Agents view shows the old entries in them.
- _Set Up Agents…_ and _Clean Up Old Setup…_ leave JSON configs with repeated keys, or numbers that editing would change, for you to edit, and keep mixed line endings in `AGENTS.md` and Codex's config.
- The _Agents_ view shows an agent whose config can't be read, instead of failing to refresh.
- _Set Up Agents…_ carries on when it can't write one of the files, and says which.
- _Set Up Agents…_ recognises a `wcai` server in a config with comments, keeps a config's indentation, and says what it set up when it couldn't update everything.
- Devin Desktop, formerly Windsurf, is no longer said to run the MCP server itself, because it doesn't use servers registered through VS Code's API. _Clean Up Old Setup…_ now checks its new config file too.

## [1.3.1] - 2026-12-28

This pre-release is a preview of 2.0. It makes old 1.2.1 setup easier to find and clean up, and fixes problems found in 1.3.0.

### Added

- Adds the `wcai.mcp.offline` setting, which stops VS Code's MCP server from reading the manifests of dependencies that aren't installed from jsDelivr.
- Shows old 1.2.1 entries from configs outside the project, such as Cursor's and Windsurf's in the home folder, in the _Agents_ view.
- Adds _Clean Up Old Setup…_ to the _Agents_ view's `···` menu.
- Offers _Copy with --root_ after _Copy Config_, for agents' settings that apply to all projects.

### Changed

- Lists the extension's commands under _Web Component AI Tools_ in the command palette, matching the extension's name.

### Fixed

- Lists a workspace package once when another package in the workspace links to it, with the import that loads it. One linked from its build folder can still be listed twice. An exclude that named only the linked copy's path now excludes the whole library.
- The MCP server no longer asks jsDelivr for the project's own packages when they have a manifest or are private.
- Refreshes the views again when something changes while they're loading, so excluding a library no longer sometimes goes unnoticed.

## [1.3.0] - 2026-12-28

This pre-release is a preview of 2.0. It replaces the in-process HTTP and SSE MCP server with a stdio server, and renames the MCP tools. Configurations that point at the old `http://127.0.0.1:<port>/mcp` or `/sse` URLs stop working: run **Clean Up Old Setup…** to remove them, then **Set Up Agents…** or `npx -y @wc-ai/cli init` to set agents up again.

### Added

- Registers the bundled `wcai` CLI as a stdio MCP server for each local workspace folder, run on VS Code's own Node.js. It speaks MCP 2026-07-28 and the 2025 revisions, and reads the project fresh on every call.
- Adds the MCP tools `find_components`, `get_component`, `get_setup`, `get_usage`, `find_usages` and `list_libraries`. They return bounded, structured results: ranked matches, only the component sections asked for, imports checked against the installed package, and the library's own examples.
- Adds _Set Up Agents…_, which replaces _Install MCP Server_. It adds the server to the project configs of Claude Code, Cursor, Codex, Gemini CLI and Kiro, picking the agents the project already uses, and adds a block to `AGENTS.md` telling agents when to use the tools.
- Adds a `web-components` skill for Copilot, contributed through `chatSkills`.
- The MCP server reads the manifests of dependencies that aren't installed from jsDelivr, at the version in `package-lock.json` or the declared range. `--offline` or `WCAI_OFFLINE=1` turns this off.
- Adds an _Agents_ view showing which agents each folder has set up to use the server, flagging old 1.2.1 entries left in their configs, with _Set Up_ for the rest.
- Adds _Clean Up Old Setup…_, which finds the entries 1.2.1 had people add to their agents' configs, in the project and in the home folder, and the old `wcai.mcp.*` settings. It lists them, removes the ones left ticked, and keeps a copy of each file it edits. After an upgrade from 1.2.1, a message offers it once, if there are entries to remove.
- _Set Up Agents…_ removes entries named `mcp-wcai-http` or `mcp-wcai-sse`, which 1.2.1 had people add, from the project configs it writes, and says so.
- Adds a welcome view to the Components view when no Custom Elements Manifests are discovered, with a `Locate Manifests` action and a link to documentation.
- Adds a _Dependencies Not Installed_ section to the Components view, plus a single aggregated warning, when a workspace folder declares dependencies but has no `node_modules`, surfacing missing installs without per-dependency toast spam.

### Changed

- Excluding a library in the Components view now saves to the project's `.vscode/settings.json`, so it applies to every agent and to everyone on the project. _Exclude for Me Only_, or Alt-clicking the eye, saves to user settings instead. The two lists add up, and _Include Library_ removes the library from both.
- Renames the MCP tools: `search-web-components` is now `find_components`, `get-web-component-details-by-tag-name` is now `get_component`, and `list-all-web-components` is now `list_libraries` together with `find_components`. `get-web-component-details-by-class-name` is removed; use the tag name.
- _MCP Server Information_ explains how the server runs and offers _Set Up Agents…_, _Copy Config_ (the `npx -y @wc-ai/cli mcp` configuration) and _Help_.
- Parallelizes dependency manifest discovery with bounded concurrency (up to 24 simultaneous reads), reducing startup time in large workspaces with many declared packages.
- Quiets manifest discovery: missing or unreadable `package.json` files are now logged instead of raised as warning notifications, removing toast spam in monorepos and partial installs.
- Removes the success notification after running `Locate Manifests`; progress appears in the status bar and the command is cancellable.
- Removes include/exclude toast notifications; the action is reflected in the tree and logged at info level.
- The _Manifests_ view is now the _Components_ view. It lists each library by package name with its version and component count, the project's own components first, and flags libraries whose manifests name files the package doesn't have. Each component shows its import, its attributes, properties, methods, events, slots and CSS API, and where the project uses it, with _Copy Import_, _Open Documentation_, _Insert at Cursor_, _Find Usages_ and _Ask in Chat_.
- Polishes the `List Custom Elements Manifests` quick pick placeholder.

### Removed

- Removes the HTTP and SSE MCP server, its `manifest://components` resources, the _Start MCP Server_ and _Stop MCP Server_ commands, and the MCP server item in the view.
- Removes the `wcai.mcp.port`, `wcai.mcp.host` and `wcai.mcp.storeHostAndPortOnStart` settings.

### Fixed

- Leaves libraries excluded in the Components view out of the MCP server's tools, and restarts the server when `wcai.manifests.exclude` changes. The setting now also takes package names and paths relative to the project folder, and excludes in `.vscode/settings.json` work on other machines and for agents outside VS Code.
- Finds dependency manifests hoisted to a parent `node_modules`, as in npm, Yarn and pnpm workspaces.
- Lists an installed dependency's manifest once, however many packages depend on it or however many paths pnpm links it to. A workspace package that another package depends on can still be listed twice.
- Keeps local `custom-elements.json` files that no `package.json` points to when dependencies have manifests too.
- Finds a package's manifest at `custom-elements.json` or `dist/custom-elements.json` when its `customElements` field is missing or names a file that doesn't exist.
- Rediscovers manifests after dependencies are installed or removed, and when `package.json` or `custom-elements.json` files change.
- Debounces `workspace.onDidChangeWorkspaceFolders` and cancels in-flight locate runs so rapid workspace changes no longer produce stale or interleaved results.
- Adds actionable buttons to error notifications: _Retry_ and _Open Settings_ on manifest include/exclude failures, and _Retry_ on tree view refresh failures.

## [1.2.1] - 2025-09-21

### Fixed

- Prevents from registering the MCP Definition Provider in Kiro as it doesn't properly support it.

## [1.2.0] - 2025-09-18

### Added

- Added _Install MCP Server_ command for easy install where supported or to provide guidance for manually configuring the MCP server.

### Changed

- Improved _MCP Server Information_ messaging and added links for help and installation.
- Ensure _MCP Server Information_ only displays automatically on the first start-up.

## [1.0.0] - 2025-09-15

### Added

- Added automatic registration of the MCP server for VS Code 1.101.0 and later ([#8](https://github.com/d13/vscode-web-components-ai/issues/8))
- Display MCP server information in the Manifests view with an action to copy the server configuration.
- Added help and informational links to the _Web Component AI Tools_ sidebar.

### Changed

- Improved error handling when locating manifests in dependencies.
- Updated MCP server SDK

## [0.0.3] - 2025-06-18

### Added

- Added documentation for configuring the MCP server with VS Code, Cursor, Claude Code, and other AI assistants ([#7](https://github.com/d13/vscode-web-components-ai/issues/7))

### Changed

- Updated the JSON format when using the _Copy Config JSON_ in the _MCP Server Information_ command to match the standard MCP format.
- Updated manifest readers to better cache and invalidate CEM files, improving performance, accuracy and reliability.

## [0.0.2] - 2025-06-18

### Added

- Added _Manifests_ view and _Web Component AI Tools_ sidebar ([#2](https://github.com/d13/vscode-web-components-ai/issues/2), [#6](https://github.com/d13/vscode-web-components-ai/issues/6))
  - See all discovered CEM files, organized by local and dependencies.
  - Control whether CEM files are excluded from the MCP server.
  - Open CEM files in the editor.
  - Refresh discovered CEM files.
- Added _Start MCP Server_ and _Stop MCP Server_ commands to the command palette.

### Changed

- Updated _List Custom Elements Manifests_ command to open CEM files in the editor when selected.

### Fixed

- Fixed sending private member data from CEM files to MCP clients. ([#5](https://github.com/d13/vscode-web-components-ai/issues/5))

## [0.0.1] - 2025-06-11

### Added

- Initial development of the project, super basic functionality.

[unreleased]: https://github.com/d13/vscode-web-components-ai/compare/v1.3.6...HEAD
[1.3.6]: https://github.com/d13/vscode-web-components-ai/compare/v1.3.5...v1.3.6
[1.3.5]: https://github.com/d13/vscode-web-components-ai/compare/v1.3.4...v1.3.5
[1.3.4]: https://github.com/d13/vscode-web-components-ai/compare/v1.3.3...v1.3.4
[1.3.3]: https://github.com/d13/vscode-web-components-ai/compare/v1.3.2...v1.3.3
[1.3.2]: https://github.com/d13/vscode-web-components-ai/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/d13/vscode-web-components-ai/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/d13/vscode-web-components-ai/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/d13/vscode-web-components-ai/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/d13/vscode-web-components-ai/compare/v1.0.0...v1.2.0
[1.0.0]: https://github.com/d13/vscode-web-components-ai/compare/v0.0.3...v1.0.0
[0.0.3]: https://github.com/d13/vscode-web-components-ai/compare/v0.0.2...v0.0.3
[0.0.2]: https://github.com/d13/vscode-web-components-ai/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/d13/vscode-web-components-ai/tree/v0.0.1
