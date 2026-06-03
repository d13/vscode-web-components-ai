# Change Log

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](http://keepachangelog.com/) and this project adheres to [Semantic Versioning](http://semver.org/).

## [Unreleased]

### Added

- Adds an MCP server status bar item with a `wcai.mcp.statusBar.enabled` setting and `Show MCP Status Bar` / `Hide MCP Status Bar` commands to toggle it.
- Adds inline _Start_ and _Stop_ actions on the MCP server item in the Manifests view.
- Adds a welcome view to the Manifests panel when no Custom Elements Manifests are discovered, with a `Locate Manifests` action and a link to documentation.
- Adds a _Dependencies Not Installed_ section to the Manifests view, plus a single aggregated warning, when a workspace folder declares dependencies but has no `node_modules`, surfacing missing installs without per-dependency toast spam.

### Changed

- Parallelizes dependency manifest discovery with bounded concurrency (up to 24 simultaneous reads), reducing startup time in large workspaces with many declared packages.
- Defers manifest item tooltip construction to hover time rather than building every tooltip on each tree refresh.
- Caches the `manifest://components` MCP resource payload and invalidates it only when manifests or configuration change, avoiding redundant JSON serialization on every request.
- Quiets manifest discovery: missing or unreadable `package.json` files are now logged instead of raised as warning notifications, removing toast spam in monorepos and partial installs.
- Removes the success notification after running `Locate Manifests`; progress appears in the status bar and the command is cancellable.
- Removes include/exclude toast notifications; the action is reflected in the tree and logged at info level.
- Simplifies the MCP server tree node tooltip and replaces the copy-action narration with a `Start server` link when stopped.
- Truncates long dependency lists in manifest descriptions to two names plus `(+N more)`; the full list is still shown in the tooltip.
- Polishes view labels and the `List Custom Elements Manifests` quick pick placeholder.
- Shows the package name (e.g., `@shoelace-style/shoelace`) as the label for dependency manifests instead of the full file path, making the list much easier to scan.
- Shows the workspace-relative path to the manifest file as the description for each dependency manifest.
- Sorts manifests alphabetically within the _Local Manifests_ and _Dependency Manifests_ groups.
- Hover tooltips for manifest items now display workspace-relative paths and render with proper formatting.
- Updates the manifest item icon to the JSON file icon.
- Updates the MCP Server item icon to the MCP icon.

### Fixed

- Debounces `workspace.onDidChangeWorkspaceFolders` and cancels in-flight locate runs so rapid workspace changes no longer produce stale or interleaved results.
- Detects `EADDRINUSE` when the MCP HTTP server cannot bind to the configured host/port and surfaces a warning notification with _Auto-Assign Port_ and _Open Settings_ actions instead of failing silently.
- Adds actionable buttons to all error notifications: _Start Server_ on MCP-not-running errors, _Retry_ and _Open Settings_ on manifest include/exclude failures, and _Retry_ on tree view refresh failures.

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

[unreleased]: https://github.com/d13/vscode-web-components-ai/compare/v1.2.1...HEAD
[1.2.1]: https://github.com/d13/vscode-web-components-ai/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/d13/vscode-web-components-ai/compare/v1.0.0...v1.2.0
[1.0.0]: https://github.com/d13/vscode-web-components-ai/compare/v0.0.3...v1.0.0
[0.0.3]: https://github.com/d13/vscode-web-components-ai/compare/v0.0.2...v0.0.3
[0.0.2]: https://github.com/d13/vscode-web-components-ai/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/d13/vscode-web-components-ai/tree/v0.0.1
